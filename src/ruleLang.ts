// The Sandbox rule language. A rule is one expression over the daily price series that is true
// (be invested) or false (be in cash), for example `price > high(250) * 0.9 and sma(50) > sma(200)`.
// Pure module: a hand-written tokenizer, a recursive-descent parser to an AST, a type check, and a
// compiler from the AST to boolean[] for the engine's `run`. No eval, no new Function.
//
// Indicators are computed exactly like `signals()` in quant.ts, so `sma(20) > sma(100)` gives the
// same booleans as the SMA 20/100 preset and `ret(120) > 0` the same as MOM 120.

export type TokenType = 'num' | 'fn' | 'ident' | 'kw' | 'op' | 'paren' | 'comma' | 'ws' | 'error'
export type Token = { type: TokenType; text: string; pos: number }
export type RuleErr = { message: string; pos: number; length: number }
export type CompiledRule = {
  source: string
  describe: string
  warmup: number
  calls: number
  signals(prices: number[]): boolean[]
}

export const RULE_LIMITS = { maxLength: 200, maxCalls: 12, minN: 2, maxN: 500 }

export const RULE_FUNCTIONS: { name: string; sig: string; help: string }[] = [
  { name: 'price', sig: 'price', help: 'The closing price of the day' },
  { name: 'sma', sig: 'sma(n)', help: 'Average close of the last n days' },
  { name: 'ema', sig: 'ema(n)', help: 'Exponential average of the last n days, recent days weigh more' },
  { name: 'high', sig: 'high(n)', help: 'Highest close of the last n days, today included' },
  { name: 'low', sig: 'low(n)', help: 'Lowest close of the last n days, today included' },
  { name: 'ret', sig: 'ret(n)', help: 'Return over the last n days, as a fraction (5% is 0.05)' },
]

type IndFn = 'sma' | 'ema' | 'high' | 'low' | 'ret'
const IND_FNS: IndFn[] = ['sma', 'ema', 'high', 'low', 'ret']
const EXAMPLE_N: Record<IndFn, number> = { sma: 50, ema: 20, high: 250, low: 250, ret: 120 }
const KEYWORDS = ['and', 'or', 'not']
const FN_NAMES = RULE_FUNCTIONS.map((f) => f.name)
const ALIASES: Record<string, string> = {
  close: 'price', px: 'price', p: 'price', ma: 'sma', avg: 'sma', mean: 'sma', average: 'sma',
  max: 'high', highest: 'high', min: 'low', lowest: 'low', return: 'ret', returns: 'ret', roc: 'ret', mom: 'ret',
  momentum: 'ret', xor: 'or',
}

// ---------- tokenizer ----------

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9'
const isIdentStart = (c: string | undefined) => c !== undefined && /[A-Za-z_]/.test(c)
const isIdentPart = (c: string | undefined) => c !== undefined && /[A-Za-z0-9_]/.test(c)
const isSpace = (c: string | undefined) => c !== undefined && /\s/.test(c)

// Never throws. The tokens cover the whole string in order, so joining their texts gives it back.
export function tokenize(src: string): Token[] {
  const s = typeof src === 'string' ? src : ''
  const out: Token[] = []
  let i = 0
  while (i < s.length) {
    const start = i
    const c = s[i]
    let type: TokenType
    if (isSpace(c)) {
      while (i < s.length && isSpace(s[i])) i++
      type = 'ws'
    } else if (isDigit(c) || (c === '.' && isDigit(s[i + 1]))) {
      while (isDigit(s[i])) i++
      if (s[i] === '.' && isDigit(s[i + 1])) {
        i++
        while (isDigit(s[i])) i++
      }
      if (s[i] === '%') i++
      type = 'num'
    } else if (isIdentStart(c)) {
      while (isIdentPart(s[i])) i++
      const word = s.slice(start, i).toLowerCase()
      type = FN_NAMES.includes(word) ? 'fn' : KEYWORDS.includes(word) ? 'kw' : 'ident'
    } else if (c === '>' || c === '<') {
      i++
      if (s[i] === '=') i++
      type = 'op'
    } else if (c === '+' || c === '-' || c === '*' || c === '/') {
      i++
      type = 'op'
    } else if (c === '(' || c === ')') {
      i++
      type = 'paren'
    } else if (c === ',') {
      i++
      type = 'comma'
    } else {
      const two = s.slice(i, i + 2)
      if (two === '==' || two === '!=' || two === '&&' || two === '||' || two === '=>' || two === '=<') i += 2
      else {
        const cp = s.codePointAt(i) ?? 0
        i += cp > 0xffff ? 2 : 1
      }
      type = 'error'
    }
    out.push({ type, text: s.slice(start, i), pos: start })
  }
  return out
}

// ---------- AST ----------

type CmpOp = '>' | '<' | '>=' | '<='
type ArithOp = '+' | '-' | '*' | '/'
type Span = { pos: number; end: number }
type Node = Span &
  (
    | { k: 'num'; value: number; text: string; pct: boolean }
    | { k: 'price' }
    | { k: 'ind'; fn: IndFn; n: number }
    | { k: 'neg'; x: Node }
    | { k: 'arith'; op: ArithOp; l: Node; r: Node }
    | { k: 'cmp'; op: CmpOp; l: Node; r: Node }
    | { k: 'and'; l: Node; r: Node }
    | { k: 'or'; l: Node; r: Node }
    | { k: 'not'; x: Node }
  )

class Fail {
  err: RuleErr
  constructor(err: RuleErr) {
    this.err = err
  }
}

const fail = (message: string, pos: number, length: number): never => {
  throw new Fail({ message, pos, length })
}

// Optimal string alignment distance: insertions, deletions, substitutions and adjacent swaps.
function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

function suggest(word: string): string | null {
  const w = word.toLowerCase()
  if (ALIASES[w]) return ALIASES[w]
  let best: string | null = null
  let bestD = Infinity
  for (const name of [...FN_NAMES, ...KEYWORDS]) {
    const dist = editDistance(w, name)
    if (dist < bestD) {
      bestD = dist
      best = name
    }
  }
  const limit = w.length <= 3 ? 1 : 2
  return bestD <= limit ? best : null
}

function unknownName(t: Token): never {
  const s = suggest(t.text)
  const tail = s ? `Did you mean ${s}?` : 'Use price, sma, ema, high, low or ret.'
  return fail(`Unknown name '${t.text}'. ${tail}`, t.pos, t.text.length)
}

function badToken(t: Token): never {
  const len = t.text.length
  switch (t.text) {
    case '&&':
      return fail('Write and instead of &&', t.pos, len)
    case '||':
      return fail('Write or instead of ||', t.pos, len)
    case '!':
      return fail('Write not instead of !', t.pos, len)
    case '=':
    case '==':
    case '!=':
      return fail('There is no =; compare with >, <, >= or <=', t.pos, len)
    case '=>':
      return fail('Write >= instead of =>', t.pos, len)
    case '=<':
      return fail('Write <= instead of =<', t.pos, len)
    case '%':
      return fail('% goes right after a number, like 5%', t.pos, len)
    case '.':
      return fail('A number needs digits after the point, like 0.5', t.pos, len)
  }
  return fail(`'${t.text}' can't be used in a rule`, t.pos, len)
}

const isCmpOp = (t: Token | undefined) => t !== undefined && t.type === 'op' && (t.text === '>' || t.text === '<' || t.text === '>=' || t.text === '<=')
const isKw = (t: Token | undefined, kw: string) => t !== undefined && t.type === 'kw' && t.text.toLowerCase() === kw

function parse(src: string): Node {
  const toks = tokenize(src).filter((t) => t.type !== 'ws')
  if (toks.length === 0) fail('Type a rule, like price > sma(200)', 0, 0)
  let i = 0
  const peek = (): Token | undefined => toks[i]
  const endOf = (t: Token) => t.pos + t.text.length

  const missingAfter = (): never => {
    const prev = toks[i - 1]
    return fail(`Something is missing after ${prev.text}`, endOf(prev), 0)
  }

  // A token left over where an operator or the end was expected.
  const leftover = (t: Token): never => {
    if (t.type === 'error') return badToken(t)
    if (t.type === 'ident') return unknownName(t)
    if (t.type === 'paren' && t.text === ')') return fail('This ) has no matching (', t.pos, 1)
    if (t.type === 'comma') return fail('Unexpected comma; each function takes one number, like sma(50)', t.pos, 1)
    return fail('Expected an operator like >, + or and before this', t.pos, t.text.length)
  }

  function parseOr(): Node {
    let l = parseAnd()
    while (isKw(peek(), 'or')) {
      i++
      const r = parseAnd()
      l = { k: 'or', l, r, pos: l.pos, end: r.end }
    }
    return l
  }

  function parseAnd(): Node {
    let l = parseNot()
    while (isKw(peek(), 'and')) {
      i++
      const r = parseNot()
      l = { k: 'and', l, r, pos: l.pos, end: r.end }
    }
    return l
  }

  function parseNot(): Node {
    const t = peek()
    if (isKw(t, 'not') && t) {
      i++
      const x = parseNot()
      return { k: 'not', x, pos: t.pos, end: x.end }
    }
    return parseCmp()
  }

  function parseCmp(): Node {
    const l = parseAdd()
    const t = peek()
    if (!isCmpOp(t) || !t) return l
    i++
    const r = parseAdd()
    const next = peek()
    if (isCmpOp(next) && next) {
      fail('Compare two things at a time; join comparisons with and, like a > b and b > c', next.pos, next.text.length)
    }
    return { k: 'cmp', op: t.text as CmpOp, l, r, pos: l.pos, end: r.end }
  }

  function parseAdd(): Node {
    let l = parseMul()
    for (let t = peek(); t && t.type === 'op' && (t.text === '+' || t.text === '-'); t = peek()) {
      i++
      const r = parseMul()
      l = { k: 'arith', op: t.text as ArithOp, l, r, pos: l.pos, end: r.end }
    }
    return l
  }

  function parseMul(): Node {
    let l = parseUnary()
    for (let t = peek(); t && t.type === 'op' && (t.text === '*' || t.text === '/'); t = peek()) {
      i++
      const r = parseUnary()
      l = { k: 'arith', op: t.text as ArithOp, l, r, pos: l.pos, end: r.end }
    }
    return l
  }

  function parseUnary(): Node {
    const t = peek()
    if (t && t.type === 'op' && t.text === '-') {
      i++
      const x = parseUnary()
      return { k: 'neg', x, pos: t.pos, end: x.end }
    }
    return parsePrimary()
  }

  function parseCall(t: Token, fn: IndFn): Node {
    const needs = `${fn} needs a number of days, like ${fn}(${EXAMPLE_N[fn]})`
    i++
    const open = peek()
    if (!open || open.text !== '(') return fail(needs, t.pos, t.text.length)
    i++
    const a = peek()
    if (!a) return fail('Missing ) to close this (', open.pos, 1)
    if (a.text === ')') return fail(needs, open.pos, 2)
    if (a.type === 'op' && a.text === '-') {
      const b = toks[i + 1]
      const end = b && b.type === 'num' ? endOf(b) : endOf(a)
      return fail(`Days must be between ${RULE_LIMITS.minN} and ${RULE_LIMITS.maxN}`, a.pos, end - a.pos)
    }
    if (a.type !== 'num') return fail(needs, a.pos, a.text.length)
    if (a.text.endsWith('%')) return fail(`Days are a plain whole number, like ${fn}(${EXAMPLE_N[fn]})`, a.pos, a.text.length)
    if (a.text.includes('.')) return fail(`Days must be a whole number, like ${fn}(${EXAMPLE_N[fn]})`, a.pos, a.text.length)
    const n = Number(a.text)
    if (!(n >= RULE_LIMITS.minN && n <= RULE_LIMITS.maxN)) {
      return fail(`Days must be between ${RULE_LIMITS.minN} and ${RULE_LIMITS.maxN}`, a.pos, a.text.length)
    }
    i++
    const close = peek()
    if (close && close.type === 'comma') return fail(`${fn} takes one number of days, like ${fn}(${EXAMPLE_N[fn]})`, close.pos, 1)
    if (!close || close.text !== ')') return fail('Missing ) to close this (', open.pos, 1)
    i++
    return { k: 'ind', fn, n, pos: t.pos, end: close.pos + 1 }
  }

  function parsePrimary(): Node {
    const t = peek()
    if (!t) return missingAfter()
    switch (t.type) {
      case 'num': {
        i++
        const pct = t.text.endsWith('%')
        const raw = Number(pct ? t.text.slice(0, -1) : t.text)
        return { k: 'num', value: pct ? raw / 100 : raw, text: t.text, pct, pos: t.pos, end: endOf(t) }
      }
      case 'fn': {
        const name = t.text.toLowerCase()
        if (name === 'price') {
          i++
          const next = peek()
          if (next && next.text === '(') fail('price is a value on its own; write price without brackets', next.pos, 1)
          return { k: 'price', pos: t.pos, end: endOf(t) }
        }
        const fn = IND_FNS.find((f) => f === name)
        return fn ? parseCall(t, fn) : unknownName(t)
      }
      case 'ident':
        return unknownName(t)
      case 'kw': {
        const kw = t.text.toLowerCase()
        if (kw === 'not') return fail('not goes in front of a whole comparison, like not price > sma(200)', t.pos, t.text.length)
        return fail(`Something is missing before ${kw}`, t.pos, t.text.length)
      }
      case 'paren': {
        if (t.text === ')') return fail('Something is missing before this )', t.pos, 1)
        i++
        const e = parseOr()
        const close = peek()
        if (!close) return fail('Missing ) to close this (', t.pos, 1)
        if (close.text !== ')') return leftover(close)
        i++
        return { ...e, pos: t.pos, end: close.pos + 1 }
      }
      case 'op':
        return fail(`Something is missing before ${t.text}`, t.pos, t.text.length)
      case 'comma':
        return fail('Unexpected comma; each function takes one number, like sma(50)', t.pos, 1)
      default:
        return badToken(t)
    }
  }

  const root = parseOr()
  const rest = peek()
  if (rest) leftover(rest)
  return root
}

// ---------- checks ----------

function collectCalls(node: Node, out: Node[]) {
  switch (node.k) {
    case 'ind':
      out.push(node)
      return
    case 'neg':
    case 'not':
      collectCalls(node.x, out)
      return
    case 'arith':
    case 'cmp':
    case 'and':
    case 'or':
      collectCalls(node.l, out)
      collectCalls(node.r, out)
      return
  }
}

type Ty = 'num' | 'bool'

function typeOf(node: Node): Ty {
  const len = (x: Node) => x.end - x.pos
  switch (node.k) {
    case 'num':
    case 'price':
    case 'ind':
      return 'num'
    case 'neg':
      if (typeOf(node.x) !== 'num') fail('- works on numbers, but this is a condition (true or false)', node.x.pos, len(node.x))
      return 'num'
    case 'arith':
      for (const side of [node.l, node.r]) {
        if (typeOf(side) !== 'num') fail(`${node.op} works on numbers, but this side is a condition (true or false)`, side.pos, len(side))
      }
      return 'num'
    case 'cmp':
      for (const side of [node.l, node.r]) {
        if (typeOf(side) !== 'num') fail(`${node.op} compares two numbers, but this side is already a condition`, side.pos, len(side))
      }
      return 'bool'
    case 'and':
    case 'or':
      for (const side of [node.l, node.r]) {
        if (typeOf(side) !== 'bool') {
          fail(`${node.k} joins two conditions, but this side is a number. Compare it with something, like price > sma(200)`, side.pos, len(side))
        }
      }
      return 'bool'
    case 'not':
      if (typeOf(node.x) !== 'bool') fail('not needs a condition after it, like not price > sma(200)', node.x.pos, len(node.x))
      return 'bool'
  }
}

// ---------- plain-English description ----------

const fmtNum = (v: number) => String(v)
const litText = (node: Node & { k: 'num' }) => (node.pct ? `${fmtNum(Number(node.text.slice(0, -1)))}%` : fmtNum(node.value))

const asPct = (v: number) => `${Number((v * 100).toPrecision(12))}%`

const PREC: Record<ArithOp, number> = { '+': 1, '-': 1, '*': 2, '/': 2 }
const ARITH_WORD: Record<ArithOp, string> = { '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by' }

function valuePhrase(node: Node): string {
  switch (node.k) {
    case 'num':
      return litText(node)
    case 'price':
      return 'the price'
    case 'ind': {
      const what = { sma: 'average', ema: 'exponential average', high: 'high', low: 'low', ret: 'return' }[node.fn]
      return `its ${node.n}-day ${what}`
    }
    case 'neg':
      if (node.x.k === 'num') return `-${litText(node.x)}`
      return `minus ${wrapArith(node.x, 3, false)}`
    case 'arith': {
      if (node.op === '*' && node.r.k === 'num' && node.r.pct) return `${litText(node.r)} of ${wrapArith(node.l, 2, false)}`
      if (node.op === '*' && node.l.k === 'num' && node.l.pct) return `${litText(node.l)} of ${wrapArith(node.r, 2, true)}`
      if (node.op === '*' && node.r.k === 'num' && node.r.value > 0 && node.r.value < 1) return `${asPct(node.r.value)} of ${wrapArith(node.l, 2, false)}`
      if (node.op === '*' && node.l.k === 'num' && node.l.value > 0 && node.l.value < 1) return `${asPct(node.l.value)} of ${wrapArith(node.r, 2, true)}`
      if (node.op === '*' && node.r.k === 'num') return `${litText(node.r)} times ${wrapArith(node.l, 2, false)}`
      const p = PREC[node.op]
      return `${wrapArith(node.l, p, false)} ${ARITH_WORD[node.op]} ${wrapArith(node.r, p, true)}`
    }
    default:
      return condPhrase(node)
  }
}

function wrapArith(node: Node, parentPrec: number, right: boolean): string {
  const s = valuePhrase(node)
  if (node.k !== 'arith') return s
  const p = PREC[node.op]
  return p < parentPrec || (right && p === parentPrec) ? `(${s})` : s
}

const REL: Record<CmpOp, [string, string]> = {
  '>': ['is above', 'is not above'],
  '<': ['is below', 'is not below'],
  '>=': ['is at or above', 'is below'],
  '<=': ['is at or below', 'is above'],
}
const SIGN: Record<CmpOp, [string, string]> = {
  '>': ['is positive', 'is not positive'],
  '<': ['is negative', 'is not negative'],
  '>=': ['is zero or more', 'is negative'],
  '<=': ['is zero or less', 'is positive'],
}

function cmpPhrase(node: Node & { k: 'cmp' }, negated: boolean): string {
  const idx = negated ? 1 : 0
  if (node.r.k === 'num' && node.r.value === 0) return `${valuePhrase(node.l)} ${SIGN[node.op][idx]}`
  return `${valuePhrase(node.l)} ${REL[node.op][idx]} ${valuePhrase(node.r)}`
}

function flatten(node: Node, k: 'and' | 'or', out: Node[]): Node[] {
  if (node.k === k) {
    flatten(node.l, k, out)
    flatten(node.r, k, out)
  } else out.push(node)
  return out
}

function joinList(parts: string[], word: string): string {
  if (parts.length <= 2) return parts.join(` ${word} `)
  return `${parts.slice(0, -1).join(', ')} ${word} ${parts[parts.length - 1]}`
}

function condPhrase(node: Node): string {
  switch (node.k) {
    case 'cmp':
      return cmpPhrase(node, false)
    case 'not':
      if (node.x.k === 'cmp') return cmpPhrase(node.x, true)
      if (node.x.k === 'not') return condPhrase(node.x.x)
      if (node.x.k === 'or') {
        const parts = flatten(node.x, 'or', []).map((p) => (p.k === 'and' ? `both ${condPhrase(p)}` : condPhrase(p)))
        return parts.length === 2 ? `neither ${parts[0]} nor ${parts[1]}` : `none of these hold: ${joinList(parts, 'or')}`
      }
      if (node.x.k === 'and') return `it is not the case that both ${condPhrase(node.x)}`
      return `it is not the case that ${condPhrase(node.x)}`
    case 'and': {
      const parts = flatten(node, 'and', []).map((p) => (p.k === 'or' ? `either ${condPhrase(p)}` : condPhrase(p)))
      return joinList(parts, 'and')
    }
    case 'or': {
      const parts = flatten(node, 'or', []).map((p) => (p.k === 'and' ? `both ${condPhrase(p)}` : condPhrase(p)))
      return joinList(parts, 'or')
    }
    default:
      return valuePhrase(node)
  }
}

function describe(root: Node): string {
  return `Hold the index while ${condPhrase(root)}.`
}

// ---------- compiler ----------

const warmupOf = (node: Node & { k: 'ind' }) => (node.fn === 'ret' ? node.n : node.n - 1)

function prefixSums(p: Float64Array): number[] {
  const pre = [0]
  for (let i = 0; i < p.length; i++) pre.push(pre[i] + p[i])
  return pre
}

function indicator(fn: IndFn, n: number, p: Float64Array, pre: () => number[]): Float64Array {
  const len = p.length
  const out = new Float64Array(len).fill(NaN)
  if (fn === 'sma') {
    if (len < n) return out
    const s = pre()
    for (let t = n - 1; t < len; t++) out[t] = (s[t + 1] - s[t + 1 - n]) / n
  } else if (fn === 'ema') {
    if (len < n) return out
    const alpha = 2 / (n + 1)
    let sum = 0
    for (let i = 0; i < n; i++) sum += p[i]
    let e = sum / n
    out[n - 1] = e
    for (let t = n; t < len; t++) {
      e = alpha * p[t] + (1 - alpha) * e
      out[t] = e
    }
  } else if (fn === 'high' || fn === 'low') {
    // Monotonic deque of indices: the window's extreme is always at the head.
    const hi = fn === 'high'
    const dq = new Int32Array(Math.max(len, 1))
    let head = 0
    let tail = 0
    for (let t = 0; t < len; t++) {
      while (tail > head && !(hi ? p[dq[tail - 1]] > p[t] : p[dq[tail - 1]] < p[t])) tail--
      dq[tail++] = t
      if (dq[head] <= t - n) head++
      if (t >= n - 1) out[t] = p[dq[head]]
    }
  } else {
    for (let t = n; t < len; t++) out[t] = p[t] / p[t - n] - 1
  }
  return out
}

function evaluate(root: Node, warmup: number, prices: number[]): boolean[] {
  const src = Array.isArray(prices) ? prices : []
  const len = src.length
  const p = new Float64Array(len)
  for (let i = 0; i < len; i++) p[i] = Number(src[i])
  let preCache: number[] | null = null
  const pre = () => (preCache ??= prefixSums(p))
  const cache = new Map<string, Float64Array>()

  const num = (node: Node): Float64Array => {
    switch (node.k) {
      case 'num':
        return new Float64Array(len).fill(node.value)
      case 'price':
        return p
      case 'ind': {
        const key = `${node.fn}:${node.n}`
        let v = cache.get(key)
        if (!v) {
          v = indicator(node.fn, node.n, p, pre)
          cache.set(key, v)
        }
        return v
      }
      case 'neg': {
        const x = num(node.x)
        const out = new Float64Array(len)
        for (let t = 0; t < len; t++) out[t] = -x[t]
        return out
      }
      case 'arith': {
        const a = num(node.l)
        const b = num(node.r)
        const out = new Float64Array(len)
        if (node.op === '+') for (let t = 0; t < len; t++) out[t] = a[t] + b[t]
        else if (node.op === '-') for (let t = 0; t < len; t++) out[t] = a[t] - b[t]
        else if (node.op === '*') for (let t = 0; t < len; t++) out[t] = a[t] * b[t]
        else for (let t = 0; t < len; t++) out[t] = a[t] / b[t]
        return out
      }
      default:
        return new Float64Array(len).fill(NaN)
    }
  }

  const bool = (node: Node): Uint8Array => {
    const out = new Uint8Array(len)
    switch (node.k) {
      case 'cmp': {
        const a = num(node.l)
        const b = num(node.r)
        for (let t = 0; t < len; t++) {
          const x = a[t]
          const y = b[t]
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue
          const r = node.op === '>' ? x > y : node.op === '<' ? x < y : node.op === '>=' ? x >= y : x <= y
          out[t] = r ? 1 : 0
        }
        return out
      }
      case 'and': {
        const a = bool(node.l)
        const b = bool(node.r)
        for (let t = 0; t < len; t++) out[t] = a[t] & b[t]
        return out
      }
      case 'or': {
        const a = bool(node.l)
        const b = bool(node.r)
        for (let t = 0; t < len; t++) out[t] = a[t] | b[t]
        return out
      }
      case 'not': {
        const a = bool(node.x)
        for (let t = 0; t < len; t++) out[t] = a[t] ? 0 : 1
        return out
      }
      default:
        return out
    }
  }

  const b = bool(root)
  const sig = new Array<boolean>(len).fill(false)
  for (let t = warmup; t < len; t++) sig[t] = b[t] === 1
  return sig
}

// ---------- entry point ----------

// Never throws: every problem comes back as { ok: false, error } with the character to point at.
export function parseRule(src: string): { ok: true; rule: CompiledRule } | { ok: false; error: RuleErr } {
  try {
    if (typeof src !== 'string') return { ok: false, error: { message: 'Type a rule, like price > sma(200)', pos: 0, length: 0 } }
    if (src.length > RULE_LIMITS.maxLength) {
      fail(`Rules are limited to ${RULE_LIMITS.maxLength} characters`, RULE_LIMITS.maxLength, src.length - RULE_LIMITS.maxLength)
    }
    const root = parse(src)
    const calls: Node[] = []
    collectCalls(root, calls)
    if (calls.length > RULE_LIMITS.maxCalls) {
      const c = calls[RULE_LIMITS.maxCalls]
      fail(`A rule can use at most ${RULE_LIMITS.maxCalls} indicator calls`, c.pos, c.end - c.pos)
    }
    if (typeOf(root) !== 'bool') fail('A rule must compare something, like price > sma(200)', root.pos, root.end - root.pos)
    let warmup = 0
    for (const c of calls) if (c.k === 'ind') warmup = Math.max(warmup, warmupOf(c))
    const text = describe(root)
    return {
      ok: true,
      rule: {
        source: src,
        describe: text,
        warmup,
        calls: calls.length,
        signals: (prices: number[]) => evaluate(root, warmup, prices),
      },
    }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, error: e.err }
    const len = typeof src === 'string' ? src.length : 0
    return { ok: false, error: { message: 'Could not read this rule', pos: 0, length: len } }
  }
}
