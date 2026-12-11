// Verifies the Sandbox rule language (src/ruleLang.ts). Run with: node scripts/test-rulelang.mjs
// 1. tables of accepted and rejected rules, with the expected error positions
// 2. equivalence with the engine: sma(f) > sma(s) against the SMA presets and ret(k) > 0 against
//    MOM k, over every level of the real series, plus random pairs
// 3. limits: length, number of calls, range of n
// 4. indicators against naive implementations
// 5. an independent oracle: random typed expressions rendered to text and evaluated by a separate,
//    deliberately simple interpreter in this file
// 6. fuzzing: random token soup and random characters never throw, tokens cover the input
import { readFileSync } from 'node:fs'
import * as q from '../src/quant.ts'
import * as R from '../src/ruleLang.ts'

const series = JSON.parse(readFileSync(new URL('../public/data/nifty50.json', import.meta.url), 'utf8'))
let passed = 0
const failures = []

function check(name, ok, detail = '') {
  if (ok) passed++
  else failures.push(`${name} ${detail}`)
}
const sameBools = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
const firstDiff = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return `first difference at ${i}: ${a[i]} vs ${b[i]}`
  return ''
}

let seed = 20261212
const rnd = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
const pick = (xs) => xs[Math.floor(rnd() * xs.length)]

function compile(src) {
  const r = R.parseRule(src)
  if (!r.ok) throw new Error(`expected ${JSON.stringify(src)} to parse: ${r.error.message} at ${r.error.pos}`)
  return r.rule
}

// ---------- 1. accepted and rejected inputs ----------

const ACCEPT = [
  // [source, warmup, calls, describe (optional)]
  ['sma(20) > sma(100)', 99, 2, 'Hold the index while its 20-day average is above its 100-day average.'],
  ['ret(120) > 0', 120, 1, 'Hold the index while its 120-day return is positive.'],
  ['price > high(250) * 0.9 and sma(50) > sma(200)', 249, 3, 'Hold the index while the price is above 90% of its 250-day high and its 50-day average is above its 200-day average.'],
  ['price > 0', 0, 0, 'Hold the index while the price is positive.'],
  ['price > sma(200)', 199, 1, 'Hold the index while the price is above its 200-day average.'],
  ['not price < low(20)', 19, 1, 'Hold the index while the price is not below its 20-day low.'],
  ['ret(20) > 5%', 20, 1, 'Hold the index while its 20-day return is above 5%.'],
  ['SMA(20) > Sma(100) AND Not ret(5) < -2.5%', 99, 3],
  ['ema(12) > ema(26)', 25, 2, 'Hold the index while its 12-day exponential average is above its 26-day exponential average.'],
  ['(price - sma(50)) / sma(50) > 5%', 49, 2],
  ['price >= high(2) or price <= low(500)', 499, 2],
  ['((price > 1))', 0, 0],
  ['-price < -1', 0, 0],
  ['- -price > 1', 0, 0],
  ['price * 2 - 1 > price + .5', 0, 0],
  ['  price\t>\n1  ', 0, 0],
  ['ret(2) > 0 or ret(3) > 0 and ret(4) > 0', 4, 3],
  ['not not price > 1', 0, 0],
  ['sma(007) > 1', 6, 1],
  ['high(10) >= price and low(10) <= price', 9, 2],
  ['price > 95% * high(20)', 19, 1, 'Hold the index while the price is above 95% of its 20-day high.'],
]
for (const [src, warmup, calls, describe] of ACCEPT) {
  const r = R.parseRule(src)
  check(`accepts ${JSON.stringify(src)}`, r.ok, r.ok ? '' : `${r.error.message} at ${r.error.pos}`)
  if (!r.ok) continue
  check(`warmup of ${src}`, r.rule.warmup === warmup, `got ${r.rule.warmup}, want ${warmup}`)
  check(`calls of ${src}`, r.rule.calls === calls, `got ${r.rule.calls}, want ${calls}`)
  check(`source kept for ${src}`, r.rule.source === src)
  if (describe) check(`describe ${src}`, r.rule.describe === describe, `got ${JSON.stringify(r.rule.describe)}`)
  else check(`describe ${src} is a sentence`, /^Hold the index while .+\.$/.test(r.rule.describe), r.rule.describe)
}

const REJECT = [
  // [source, pos, length, message fragment]
  ['', 0, 0, 'Type a rule'],
  ['   ', 0, 0, 'Type a rule'],
  ['price', 0, 5, 'A rule must compare something'],
  ['sma(20)', 0, 7, 'A rule must compare something'],
  ['sma(20) + 1', 0, 11, 'A rule must compare something'],
  ['smaa(20) > 1', 0, 4, "Unknown name 'smaa'. Did you mean sma?"],
  ['close > sma(20)', 0, 5, 'Did you mean price?'],
  ['price > sma(20) adn price > 1', 16, 3, 'Did you mean and?'],
  ['price > foo', 8, 3, "Unknown name 'foo'. Use price"],
  ['sma > 1', 0, 3, 'sma needs a number of days, like sma(50)'],
  ['price > sma()', 11, 2, 'sma needs a number of days'],
  ['price > sma(price)', 12, 5, 'sma needs a number of days'],
  ['price > ret(x)', 12, 1, 'ret needs a number of days, like ret(120)'],
  ['price > sma(1)', 12, 1, 'between 2 and 500'],
  ['price > sma(501)', 12, 3, 'between 2 and 500'],
  ['price > sma(-5)', 12, 2, 'between 2 and 500'],
  ['price > sma(20.5)', 12, 4, 'whole number'],
  ['price > sma(5%)', 12, 2, 'whole number'],
  ['price > sma(20, 50)', 14, 1, 'sma takes one number of days'],
  ['price > sma(20', 11, 1, 'Missing ) to close this ('],
  ['price > sma(20 > 1', 11, 1, 'Missing ) to close this ('],
  ['(price > 1', 0, 1, 'Missing ) to close this ('],
  ['((price > 1)', 0, 1, 'Missing ) to close this ('],
  ['price > 1)', 9, 1, 'This ) has no matching ('],
  ['()', 1, 1, 'Something is missing before this )'],
  ['price >', 7, 0, 'Something is missing after >'],
  ['price > 1 and', 13, 0, 'Something is missing after and'],
  ['> 1', 0, 1, 'Something is missing before >'],
  ['and price > 1', 0, 3, 'Something is missing before and'],
  ['price > > 1', 8, 1, 'Something is missing before >'],
  ['price sma(20)', 6, 3, 'Expected an operator'],
  ['price > 1 2', 10, 1, 'Expected an operator'],
  ['price > sma(20) > 3', 16, 1, 'Compare two things at a time'],
  ['price > 1 && price < 2', 10, 2, 'Write and instead of &&'],
  ['price > 1 || price < 2', 10, 2, 'Write or instead of ||'],
  ['!price > 1', 0, 1, 'Write not instead of !'],
  ['price = 1', 6, 1, 'There is no ='],
  ['price == 1', 6, 2, 'There is no ='],
  ['price => 1', 6, 2, 'Write >= instead of =>'],
  ['price > 5 %', 10, 1, '% goes right after a number'],
  ['price > 1 # comment', 10, 1, "'#' can't be used"],
  ['price > 1, 2', 9, 1, 'Unexpected comma'],
  ['price() > 1', 5, 1, 'price is a value on its own'],
  ['price > not 1', 8, 3, 'not goes in front of a whole comparison'],
  ['not price', 4, 5, 'not needs a condition'],
  ['price and price > 1', 0, 5, 'and joins two conditions'],
  ['price > 1 or 2', 13, 1, 'or joins two conditions'],
  ['(price > 1) + 1 > 0', 0, 11, '+ works on numbers'],
  ['-(price > 1) < 0', 1, 11, '- works on numbers'],
  ['(price > 1) > 0', 0, 11, '> compares two numbers'],
  ['price > 1 💥', 10, 2, "can't be used"],
  ['price > 1.', 9, 1, 'digits after the point'],
]
for (const [src, pos, length, fragment] of REJECT) {
  const r = R.parseRule(src)
  check(`rejects ${JSON.stringify(src)}`, !r.ok)
  if (r.ok) continue
  check(`error position for ${JSON.stringify(src)}`, r.error.pos === pos && r.error.length === length, `got ${r.error.pos}+${r.error.length}, want ${pos}+${length} (${r.error.message})`)
  check(`error message for ${JSON.stringify(src)}`, r.error.message.includes(fragment), `got ${JSON.stringify(r.error.message)}`)
}

// ---------- 2. equivalence with the engine ----------

const slices = q.LEVELS.map((l) => ({ id: l.id, ...q.sliceSeries(series, l.from, l.to) }))
slices.push({ id: 'whole file', dates: series.dates, prices: series.nav })
let equivCases = 0
for (const s of slices) {
  for (const preset of q.PRESETS) {
    const r = preset.rule
    const src = r.kind === 'sma' ? `sma(${r.fast}) > sma(${r.slow})` : `ret(${r.lookback}) > 0`
    const got = compile(src).signals(s.prices)
    const want = q.signals(s.prices, r)
    check(`${s.id}: ${src} equals ${preset.label}`, sameBools(got, want), firstDiff(got, want))
    // and the same run through the engine gives the same money
    const a = q.run(s.dates, s.prices, got, { charges: true, tax: true }).finalValue
    const b = q.run(s.dates, s.prices, want, { charges: true, tax: true }).finalValue
    check(`${s.id}: ${src} final value equals ${preset.label}`, a === b, `${a} vs ${b}`)
    equivCases++
  }
  for (let k = 0; k < 15; k++) {
    const fast = int(2, 250)
    const slow = int(fast + 1, 500)
    const got = compile(`sma(${fast}) > sma(${slow})`).signals(s.prices)
    const want = q.signals(s.prices, { kind: 'sma', fast, slow, lookback: 0 })
    check(`${s.id}: random sma(${fast}) > sma(${slow})`, sameBools(got, want), firstDiff(got, want))
    const lb = int(2, 500)
    const g2 = compile(`ret(${lb}) > 0`).signals(s.prices)
    const w2 = q.signals(s.prices, { kind: 'mom', fast: 0, slow: 0, lookback: lb })
    check(`${s.id}: random ret(${lb}) > 0`, sameBools(g2, w2), firstDiff(g2, w2))
    equivCases += 2
  }
}
// short series where nothing warms up
for (const len of [0, 1, 5, 99, 100]) {
  const p = series.nav.slice(0, len)
  const got = compile('sma(20) > sma(100)').signals(p)
  check(`length ${len}: SMA 20/100 equivalence`, sameBools(got, q.signals(p, { kind: 'sma', fast: 20, slow: 100, lookback: 0 })))
}

// ---------- 3. limits ----------

{
  const base = 'price > 1'
  const pad = (n) => base + ' '.repeat(n - base.length)
  const ok = R.parseRule(pad(R.RULE_LIMITS.maxLength))
  check('200 characters is accepted', ok.ok)
  const bad = R.parseRule(pad(R.RULE_LIMITS.maxLength + 1))
  check('201 characters is rejected', !bad.ok && bad.error.pos === 200 && bad.error.length === 1 && bad.error.message.includes('200 characters'), JSON.stringify(bad))
  const twelve = Array.from({ length: 12 }, (_, i) => `sma(${i + 2})`).join(' + ') + ' > 0'
  const r12 = R.parseRule(twelve)
  check('12 calls are accepted', r12.ok && r12.rule.calls === 12 && r12.rule.warmup === 12)
  const thirteen = Array.from({ length: 13 }, (_, i) => `ret(${i + 2})`).join('+') + '>0'
  const r13 = R.parseRule(thirteen)
  const at = thirteen.indexOf('ret(14)')
  check('13 calls are rejected at the 13th', !r13.ok && r13.error.pos === at && r13.error.length === 7 && r13.error.message.includes('12'), JSON.stringify(r13))
  check('price does not count as a call', R.parseRule('price + price + price > price').ok && R.parseRule('price > 1').rule.calls === 0)
  for (const fn of ['sma', 'ema', 'high', 'low', 'ret']) {
    check(`${fn}(2) accepted`, R.parseRule(`${fn}(2) > 0`).ok)
    check(`${fn}(500) accepted`, R.parseRule(`${fn}(500) > 0`).ok)
    check(`${fn}(1) rejected`, !R.parseRule(`${fn}(1) > 0`).ok)
    check(`${fn}(501) rejected`, !R.parseRule(`${fn}(501) > 0`).ok)
    check(`${fn}(0) rejected`, !R.parseRule(`${fn}(0) > 0`).ok)
  }
  check('RULE_LIMITS values', R.RULE_LIMITS.maxLength === 200 && R.RULE_LIMITS.maxCalls === 12 && R.RULE_LIMITS.minN === 2 && R.RULE_LIMITS.maxN === 500)
  check('RULE_FUNCTIONS lists the six functions', R.RULE_FUNCTIONS.map((f) => f.name).join() === 'price,sma,ema,high,low,ret')
}

// ---------- 4. indicators against naive implementations ----------

// Hand-worked: prices 1, 2, 3, 4 and ema(2): alpha 2/3, seed 1.5 at index 1, then 2.5, 3.5.
check('ema(2) hand-worked above 2.4', sameBools(compile('ema(2) > 2.4').signals([1, 2, 3, 4]), [false, false, true, true]))
check('ema(2) hand-worked below 2.6', sameBools(compile('ema(2) < 2.6').signals([1, 2, 3, 4]), [false, true, true, false]))
check('high(3) hand-worked', sameBools(compile('price >= high(3)').signals([10, 11, 12, 9, 13]), [false, false, true, false, true]))
check('low(2) hand-worked', sameBools(compile('price <= low(2)').signals([10, 11, 12, 9, 13]), [false, false, false, true, false]))
check('ret(2) hand-worked', sameBools(compile('ret(2) > 10%').signals([100, 111, 112, 90, 130]), [false, false, true, false, true]))
check('percent literal is a fraction', sameBools(compile('ret(2) >= 5%').signals([100, 100, 105]), [false, false, true]) && sameBools(compile('ret(2) >= 5%').signals([100, 100, 105]), compile('ret(2) >= 0.05').signals([100, 100, 105])))

{
  const p = series.nav.slice(500, 1700)
  const naiveEma = (n) => {
    const out = new Array(p.length).fill(NaN)
    if (p.length < n) return out
    let e = 0
    for (let i = 0; i < n; i++) e += p[i]
    e /= n
    out[n - 1] = e
    const a = 2 / (n + 1)
    for (let t = n; t < p.length; t++) out[t] = e = a * p[t] + (1 - a) * e
    return out
  }
  const win = (t, n) => p.slice(t - n + 1, t + 1)
  const cmp = (x, y) => Number.isFinite(x) && Number.isFinite(y) && x > y
  for (const n of [2, 3, 10, 26, 50, 200, 500]) {
    const ema = naiveEma(n)
    const wantE = p.map((v, t) => (t >= n - 1 ? cmp(ema[t], v) : false))
    const gotE = compile(`ema(${n}) > price`).signals(p)
    check(`ema(${n}) > price matches naive`, sameBools(gotE, wantE), firstDiff(gotE, wantE))
    const wantE2 = p.map((v, t) => (t >= n - 1 ? cmp(ema[t] * 1.01, v) : false))
    check(`ema(${n}) * 1.01 > price matches naive`, sameBools(compile(`ema(${n}) * 1.01 > price`).signals(p), wantE2))
    for (const f of [0.97, 0.99, 1]) {
      const wantH = p.map((v, t) => (t >= n - 1 ? cmp(v, Math.max(...win(t, n)) * f) : false))
      const gotH = compile(`price > high(${n}) * ${f}`).signals(p)
      check(`price > high(${n}) * ${f} matches naive`, sameBools(gotH, wantH), firstDiff(gotH, wantH))
      const wantH2 = p.map((v, t) => (t >= n - 1 ? v * f >= Math.max(...win(t, n)) : false))
      check(`price * ${f} >= high(${n}) matches naive`, sameBools(compile(`price * ${f} >= high(${n})`).signals(p), wantH2))
      const wantL = p.map((v, t) => (t >= n - 1 ? cmp(Math.min(...win(t, n)) / f, v) : false))
      const gotL = compile(`low(${n}) / ${f} > price`).signals(p)
      check(`low(${n}) / ${f} > price matches naive`, sameBools(gotL, wantL), firstDiff(gotL, wantL))
      const wantL2 = p.map((v, t) => (t >= n - 1 ? v <= Math.min(...win(t, n)) : false))
      check(`price <= low(${n}) matches naive`, sameBools(compile(`price <= low(${n})`).signals(p), wantL2))
    }
    for (const thr of [-0.05, 0, 0.03, 0.1]) {
      const wantR = p.map((v, t) => (t >= n ? cmp(v / p[t - n] - 1, thr) : false))
      const gotR = compile(`ret(${n}) > ${thr}`).signals(p)
      check(`ret(${n}) > ${thr} matches naive`, sameBools(gotR, wantR), firstDiff(gotR, wantR))
    }
  }
}

// NaN, Infinity, zeros and junk never throw, and comparisons with them are false.
{
  const r = compile('price / ret(2) > 0')
  check('division by zero return is false', sameBools(r.signals([100, 100, 100, 110]), [false, false, false, true]))
  check('zero prices make ret infinite, so false', sameBools(compile('ret(2) > 0').signals([0, 5, 6, 7]), [false, false, false, true]) && !compile('ret(2) > 0').signals([5, 0, 6, 7])[3])
  check('NaN prices are false', sameBools(compile('price > 0').signals([1, NaN, 2]), [true, false, true]))
  check('Infinity prices are false', sameBools(compile('price > 0').signals([Infinity, 1]), [false, true]))
  check('empty prices give an empty array', compile('sma(5) > 1').signals([]).length === 0)
  check('series shorter than warmup is all false', compile('sma(5) > 0').signals([1, 2, 3]).every((v) => v === false))
}

// ---------- 5. oracle: random typed expressions vs a naive interpreter ----------

// The generator builds a tree, renders it with the fewest brackets the grammar allows (or with
// extra ones), and evaluates it per day with plain loops. sma uses prefix sums by definition.
const FNS = ['sma', 'ema', 'high', 'low', 'ret']
function genNum(d) {
  const r = rnd()
  if (d <= 0 || r < 0.35) {
    const w = rnd()
    if (w < 0.15) return { k: 'price' }
    if (w < 0.6) return { k: 'ind', fn: pick(FNS), n: int(2, rnd() < 0.8 ? 40 : 500) }
    if (w < 0.8) return { k: 'num', text: String(int(0, 3)) + (rnd() < 0.5 ? '' : `.${int(0, 99)}`) }
    return { k: 'num', text: `${int(0, 20)}%` }
  }
  if (r < 0.45) return { k: 'neg', x: genNum(d - 1) }
  return { k: 'arith', op: pick(['+', '-', '*', '/']), l: genNum(d - 1), r: genNum(d - 1) }
}
function genBool(d) {
  const r = rnd()
  if (d <= 0 || r < 0.4) return { k: 'cmp', op: pick(['>', '<', '>=', '<=']), l: genNum(d - 1), r: genNum(d - 1) }
  if (r < 0.55) return { k: 'not', x: genBool(d - 1) }
  return { k: rnd() < 0.5 ? 'and' : 'or', l: genBool(d - 1), r: genBool(d - 1) }
}
const PREC = { or: 1, and: 2, not: 3, cmp: 4, '+': 5, '-': 5, '*': 6, '/': 6, neg: 7, atom: 8 }
const precOf = (n) => (n.k === 'arith' ? PREC[n.op] : n.k === 'num' || n.k === 'price' || n.k === 'ind' ? 8 : PREC[n.k])
const sp = () => pick(['', ' ', ' ', '  '])
const cased = (w) => (rnd() < 0.15 ? w.toUpperCase() : rnd() < 0.1 ? w[0].toUpperCase() + w.slice(1) : w)
function render(n, extra) {
  const wrap = (c, min) => {
    const s = render(c, extra)
    return precOf(c) < min || (extra && precOf(c) < 8 && rnd() < 0.3) ? `(${sp()}${s}${sp()})` : s
  }
  switch (n.k) {
    case 'price':
      return cased('price')
    case 'ind':
      return `${cased(n.fn)}(${sp()}${n.n}${sp()})`
    case 'num':
      return n.text
    case 'neg':
      return `-${sp()}${wrap(n.x, 7)}`
    case 'arith': {
      const p = PREC[n.op]
      return `${wrap(n.l, p)}${sp()}${n.op}${sp()}${wrap(n.r, p + 1)}`
    }
    case 'cmp':
      return `${wrap(n.l, 5)}${sp()}${n.op}${sp()}${wrap(n.r, 5)}`
    case 'not':
      return `${cased('not')} ${wrap(n.x, 3)}`
    case 'and':
    case 'or':
      return `${wrap(n.l, PREC[n.k])} ${cased(n.k)} ${wrap(n.r, PREC[n.k] + 1)}`
  }
}
function oracle(tree, p) {
  const len = p.length
  const pre = [0]
  for (let i = 0; i < len; i++) pre.push(pre[i] + p[i])
  const ind = (fn, n, t) => {
    if (fn === 'ret') return t >= n ? p[t] / p[t - n] - 1 : NaN
    if (t < n - 1) return NaN
    if (fn === 'sma') return (pre[t + 1] - pre[t + 1 - n]) / n
    if (fn === 'high') return Math.max(...p.slice(t - n + 1, t + 1))
    if (fn === 'low') return Math.min(...p.slice(t - n + 1, t + 1))
    let e = 0
    for (let i = 0; i < n; i++) e += p[i]
    e /= n
    const a = 2 / (n + 1)
    for (let i = n; i <= t; i++) e = a * p[i] + (1 - a) * e
    return e
  }
  let warm = 0
  const calls = []
  const walk = (n) => {
    if (n.k === 'ind') {
      calls.push(n)
      warm = Math.max(warm, n.fn === 'ret' ? n.n : n.n - 1)
    }
    for (const c of [n.x, n.l, n.r]) if (c) walk(c)
  }
  walk(tree)
  const num = (n, t) => {
    switch (n.k) {
      case 'price':
        return p[t]
      case 'ind':
        return ind(n.fn, n.n, t)
      case 'num':
        return n.text.endsWith('%') ? Number(n.text.slice(0, -1)) / 100 : Number(n.text)
      case 'neg':
        return -num(n.x, t)
      case 'arith': {
        const a = num(n.l, t)
        const b = num(n.r, t)
        return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : a / b
      }
    }
  }
  const bool = (n, t) => {
    switch (n.k) {
      case 'cmp': {
        const a = num(n.l, t)
        const b = num(n.r, t)
        if (!Number.isFinite(a) || !Number.isFinite(b)) return false
        return n.op === '>' ? a > b : n.op === '<' ? a < b : n.op === '>=' ? a >= b : a <= b
      }
      case 'not':
        return !bool(n.x, t)
      case 'and':
        return bool(n.l, t) && bool(n.r, t)
      case 'or':
        return bool(n.l, t) || bool(n.r, t)
    }
  }
  const sig = []
  for (let t = 0; t < len; t++) sig.push(t >= warm ? bool(tree, t) : false)
  return { sig, warm, calls: calls.length }
}

let oracleCases = 0
let oracleRejected = 0
for (let i = 0; i < 1500; i++) {
  const tree = genBool(int(0, 4))
  const src = render(tree, rnd() < 0.5)
  const r = R.parseRule(src)
  const len = int(0, 160)
  const start = int(0, series.nav.length - len)
  let p = series.nav.slice(start, start + len)
  if (rnd() < 0.2) p = p.map((v) => (rnd() < 0.05 ? 0 : v)) // zeros: division by zero must stay false
  const o = oracle(tree, p)
  if (src.length > 200 || o.calls > 12) {
    check(`oracle ${i}: over the limits is rejected`, !r.ok, src)
    oracleRejected++
    continue
  }
  check(`oracle ${i}: valid expression parses`, r.ok, r.ok ? '' : `${src} -> ${r.error.message} at ${r.error.pos}`)
  if (!r.ok) continue
  check(`oracle ${i}: warmup`, r.rule.warmup === o.warm, `${src}: ${r.rule.warmup} vs ${o.warm}`)
  check(`oracle ${i}: calls`, r.rule.calls === o.calls, src)
  let got
  try {
    got = r.rule.signals(p)
  } catch (e) {
    check(`oracle ${i}: signals threw`, false, `${src}: ${e}`)
    continue
  }
  check(`oracle ${i}: signals match`, sameBools(got, o.sig), `${src} (len ${len}) ${firstDiff(got, o.sig)}`)
  check(`oracle ${i}: describe is a sentence`, /^Hold the index while .+\.$/.test(r.rule.describe), r.rule.describe)
  oracleCases++
}

// ---------- 6. fuzzing ----------

const VOCAB = ['price', 'sma', 'ema', 'high', 'low', 'ret', 'SMA', 'and', 'or', 'not', 'AND', '(', ')', '(', ')', ',',
  '20', '2', '500', '501', '1', '0', '5%', '2.5', '.5', '7.', '%', '>', '<', '>=', '<=', '+', '-', '*', '/', '=', '==',
  '!', '!=', '&&', '||', '=>', 'smaa', 'x', 'close', '#', '💥', '\t', ' ', ' ', ' ', '\n', '"', "'", '_', '1e3', '$']
const CHARS = 'smaehiglowrtpcnd()0123456789.%+-*/<>=!&|, \t_xX#'
const PRICE_SETS = [
  [],
  [100],
  [0, 0, 0, 0],
  [NaN, 1, 2, NaN, 3],
  [Infinity, -Infinity, 5, 6],
  [-5, -4, -3, -2, -1, 0, 1, 2],
  series.nav.slice(0, 30),
  series.nav.slice(1000, 1600),
]
let fuzzCases = 0
let fuzzOk = 0
let fuzzThrew = 0
let tokenMismatch = 0
let badErr = 0
let badSignals = 0
for (let i = 0; i < 6000; i++) {
  let src = ''
  if (i % 3 === 2) {
    const n = int(0, 40)
    for (let k = 0; k < n; k++) src += CHARS[int(0, CHARS.length - 1)]
  } else {
    const n = int(0, 14)
    for (let k = 0; k < n; k++) src += pick(VOCAB) + (rnd() < 0.5 ? ' ' : '')
  }
  if (i % 97 === 0) src = src.repeat(int(5, 20)) // occasionally over the length limit
  fuzzCases++
  const toks = R.tokenize(src)
  let pos = 0
  let contiguous = true
  for (const t of toks) {
    if (t.pos !== pos || t.text.length === 0) contiguous = false
    pos += t.text.length
  }
  if (toks.map((t) => t.text).join('') !== src || !contiguous) tokenMismatch++
  let r
  try {
    r = R.parseRule(src)
  } catch {
    fuzzThrew++
    continue
  }
  if (!r.ok) {
    const e = r.error
    if (typeof e.message !== 'string' || !e.message || e.message === 'Could not read this rule' || !(e.pos >= 0 && e.length >= 0 && e.pos + e.length <= src.length)) {
      badErr++
      if (badErr < 5) failures.push(`fuzz bad error for ${JSON.stringify(src)}: ${JSON.stringify(e)}`)
    }
    continue
  }
  fuzzOk++
  for (const prices of PRICE_SETS) {
    try {
      const s = r.rule.signals(prices)
      if (s.length !== prices.length || !s.every((v, t) => typeof v === 'boolean' && (t >= r.rule.warmup || v === false))) badSignals++
    } catch {
      badSignals++
    }
  }
}
check('fuzz: parseRule never throws', fuzzThrew === 0, `${fuzzThrew} throws`)
check('fuzz: tokens cover the input exactly', tokenMismatch === 0, `${tokenMismatch} mismatches`)
check('fuzz: errors are well-formed and in range', badErr === 0, `${badErr} bad errors`)
check('fuzz: signals never throw and have the right length', badSignals === 0, `${badSignals} bad signal arrays`)
check('fuzz: some random inputs were valid rules', fuzzOk > 0, `${fuzzOk} valid`)
// random valid expressions from the oracle's generator, run on the awkward price arrays
let genCases = 0
let genBad = 0
for (let i = 0; i < 2500; i++) {
  const src = render(genBool(int(0, 5)), rnd() < 0.5)
  const r = R.parseRule(src)
  if (!r.ok) continue
  genCases++
  for (const prices of PRICE_SETS) {
    try {
      const s = r.rule.signals(prices)
      if (s.length !== prices.length || !s.every((v, t) => typeof v === 'boolean' && (t >= r.rule.warmup || v === false))) genBad++
    } catch {
      genBad++
    }
  }
}
check('generated rules: signals never throw on odd price arrays', genBad === 0 && genCases > 1000, `${genBad} bad of ${genCases}`)
// tokenize coverage on the tables too, and junk types
for (const [src] of [...ACCEPT, ...REJECT]) check(`tokens cover ${JSON.stringify(src)}`, R.tokenize(src).map((t) => t.text).join('') === src)
check('tokenize types', R.tokenize('SMA(20)>=5% and x,#').map((t) => t.type).join() === 'fn,paren,num,paren,op,num,ws,kw,ws,ident,comma,error')
for (const junk of [undefined, null, 42, {}, []]) {
  let ok = true
  try {
    const r = R.parseRule(junk)
    ok = r.ok === false
    R.tokenize(junk)
  } catch {
    ok = false
  }
  check(`non-string input ${JSON.stringify(junk)} is an error, not a throw`, ok)
}
{
  const r = compile('price > 1')
  let ok = true
  for (const junk of [undefined, null, 'abc', [1, 'x', null]]) {
    try {
      const s = r.signals(junk)
      if (!Array.isArray(s)) ok = false
    } catch {
      ok = false
    }
  }
  check('signals on junk input never throws', ok)
}

console.log(`${passed} checks passed (${ACCEPT.length} accepted, ${REJECT.length} rejected, ${equivCases} equivalence cases, ${oracleCases} oracle cases + ${oracleRejected} over limits, ${fuzzCases} fuzz inputs of which ${fuzzOk} valid, ${genCases} generated rules on odd prices)`)
if (failures.length) {
  console.log(`\n${failures.length} FAILED:`)
  for (const f of failures.slice(0, 25)) console.log(' -', f)
  process.exit(1)
}
