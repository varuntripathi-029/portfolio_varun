// Verifies the "Would you hold?" helpers in src/lab/engine.ts against the tested engine.
// Run with: npm run test:lab
import { readFileSync } from 'node:fs'
import * as q from '../src/quant.ts'
import * as e from '../src/lab/engine.ts'

const series = JSON.parse(readFileSync(new URL('../public/data/nifty50.json', import.meta.url), 'utf8'))
let passed = 0
const failures = []
const check = (name, ok, detail = '') => (ok ? passed++ : failures.push(`${name} ${detail}`))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// a small deterministic random source
let seed = 42
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)

// ---------- windows ----------
const starts = e.validStarts(series)
check('enough windows', starts.length >= 100, String(starts.length))
for (const s of starts) {
  if (s - e.CONTEXT < 0 || s + e.SPAN > series.nav.length - 1) check(`window ${s} fits`, false)
}
check('all windows fit', true)
check('windows a month apart', starts.every((s, i) => i === 0 || s - starts[i - 1] === e.MONTH))

{
  const recent = starts.slice(0, starts.length - 1).map((s) => series.dates[s])
  check('pick avoids recent', e.pickStart(series, recent, rand) === starts[starts.length - 1])
  const everything = starts.map((s) => series.dates[s])
  check('pick falls back when all are recent', starts.includes(e.pickStart(series, everything, rand)))
  check('pick with rand near 1 stays in range', starts.includes(e.pickStart(series, [], () => 0.9999999)))
}

// ---------- rounds and signals ----------
const round0 = e.makeRound(series, starts[10])
check('round length', round0.dates.length === e.SPAN + 1 && round0.prices.length === e.SPAN + 1)
check('context length', round0.context.length === e.CONTEXT)
check('context ends the day before day one', round0.context[e.CONTEXT - 1] === series.nav[starts[10] - 1])
check('last boundary is the last day', e.boundary(e.MONTHS) === e.SPAN)

for (const s of [starts[0], starts[40], starts[starts.length - 1]]) {
  const r = e.makeRound(series, s)
  const holdAll = e.playRun(r, new Array(e.MONTHS).fill(true))
  const potato = e.potatoRun(r)
  check(`hold every month = Couch Potato ${s}`, same(holdAll, potato))
  check(`no decisions yet = Couch Potato ${s}`, same(e.playRun(r, []), potato))
}

for (let trial = 0; trial < 300; trial++) {
  const s = starts[Math.floor(rand() * starts.length)]
  const r = e.makeRound(series, s)
  const dec = Array.from({ length: e.MONTHS }, () => rand() < 0.7)
  const res = e.playRun(r, dec)
  const t = res.trades
  check(`first trade is the opening buy ${trial}`, t[0].side === 'BUY' && t[0].date === r.dates[0])
  check(`buys and sells alternate ${trial}`, t.every((x, i) => i === 0 || x.side !== t[i - 1].side))
  // every fill lands the day after the boundary where the position changed
  let pos = true
  const want = []
  for (let k = 0; k < e.MONTHS; k++) {
    if (dec[k] !== pos) want.push({ i: e.boundary(k) + 1, side: dec[k] ? 'BUY' : 'SELL' })
    pos = dec[k]
  }
  const got = t.slice(1).map((x) => ({ i: r.dates.indexOf(x.date), side: x.side })).filter((x) => x.i < e.SPAN)
  check(`fills follow decisions ${trial}`, same(got, want), JSON.stringify({ got, want }))
  if (pos) check(`still invested at the end is liquidated ${trial}`, t[t.length - 1].side === 'SELL' && t[t.length - 1].date === r.dates[e.SPAN])
  // what is shown at month m never depends on later decisions
  const m = Math.floor(rand() * e.MONTHS)
  const other = dec.slice(0, m).concat(Array.from({ length: e.MONTHS - m }, () => rand() < 0.5))
  const a = res.equity.slice(0, e.boundary(m) + 1)
  const b = e.playRun(r, other).equity.slice(0, e.boundary(m) + 1)
  check(`no look-ahead in the live value ${trial}`, same(a, b))
  check(`decided-so-far equals full prefix ${trial}`, same(e.playRun(r, dec.slice(0, m)).equity.slice(0, e.boundary(m) + 1), a))
  // fill months
  for (const x of t.slice(1)) {
    const i = r.dates.indexOf(x.date)
    if (i < e.SPAN) check(`month of fill ${trial}`, e.boundary(e.monthOfFill(i)) + 1 === i)
  }
  // notes
  const ns = e.notes(series, r, t)
  check(`at most three notes ${trial}`, ns.length <= 3)
  check(`notes are clean ${trial}`, ns.every((n) => n.length > 20 && !/NaN|undefined|Infinity/.test(n)), JSON.stringify(ns))
  const sells = t.filter((x) => x.side === 'SELL' && r.dates.indexOf(x.date) < e.SPAN).length
  check(`a note per sale up to three ${trial}`, ns.length >= Math.min(3, sells))
}

// selling at once and never coming back: one round trip, sold the day after day one
{
  const r = e.makeRound(series, starts[5])
  const res = e.playRun(r, new Array(e.MONTHS).fill(false))
  check('sell at once', res.trades.length === 2 && res.trades[1].date === r.dates[2])
  check('sell at once keeps no equity exposure', res.equity.slice(2).every((v) => v === res.equity[2]))
}

// ---------- events ----------
for (const ev of e.EVENTS) {
  const i = series.dates.indexOf(ev.date)
  check(`event date is a trading day ${ev.date}`, i > 0)
  if (i > 0) check(`index moved on ${ev.date}`, Math.abs(series.nav[i] / series.nav[i - 1] - 1) > 0.01)
}
{
  const covid = starts.find((s) => series.dates[s] <= '2020-03-23' && series.dates[s + e.SPAN] >= '2020-03-23')
  const r = e.makeRound(series, covid)
  check('COVID event found in its window', e.eventsIn(r).some((x) => x.date === '2020-03-23' && r.dates[x.i] === '2020-03-23'))
  check('events stay inside the window', starts.every((s) => e.eventsIn(e.makeRound(series, s)).every((x) => x.i >= 0 && x.i <= e.SPAN)))
}

console.log(`${passed} passed, ${failures.length} failed`)
if (failures.length) {
  for (const f of failures.slice(0, 40)) console.log('FAIL', f)
  process.exit(1)
}
