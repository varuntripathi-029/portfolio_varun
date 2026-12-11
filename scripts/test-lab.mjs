// Verifies the lab's helpers in src/lab/engine.ts against the tested engine. Run with: npm run test:lab
import { readFileSync } from 'node:fs'
import * as q from '../src/quant.ts'
import * as e from '../src/lab/engine.ts'
import { parseRule } from '../src/ruleLang.ts'

const series = JSON.parse(readFileSync(new URL('../public/data/nifty50.json', import.meta.url), 'utf8'))
let passed = 0
const failures = []
const check = (name, ok, detail = '') => (ok ? passed++ : failures.push(`${name} ${detail}`))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

for (const level of q.LEVELS) {
  for (const p of q.PRESETS) {
    const sig = e.presetSig(p.rule)
    for (const opts of [e.NONE, e.CHARGES, e.ALL, { charges: false, tax: true }]) {
      check(`compareSig = compare ${level.id} ${p.label}`, same(e.compareSig(series, level, sig, opts), q.compare(series, level, p.rule, opts)))
    }
    const w = e.waterfall(series, level, sig)
    check(`waterfall order ${level.id} ${p.label}`, w.before >= w.afterCharges - 1e-6 && w.afterCharges >= w.afterAll - 1e-6, JSON.stringify(w))
    check(`waterfall ends at compare ${level.id} ${p.label}`, w.afterAll === q.compare(series, level, p.rule, e.ALL).strategy.finalValue)
    check(`potato is B&H ${level.id} ${p.label}`, w.potato === q.compare(series, level, p.rule, e.ALL).hold.finalValue)
    const st = e.starsFor(series, level, sig)
    check(`star 1 ${level.id} ${p.label}`, st[0] === q.compare(series, level, p.rule, e.NONE).beat)
    check(`star 2 ${level.id} ${p.label}`, st[1] === q.compare(series, level, p.rule, e.ALL).beat)
    check(`star 3 implies 2 ${level.id} ${p.label}`, !st[2] || st[1])
  }
}
for (const p of q.PRESETS) check(`windowsSig = windows ${p.label}`, same(e.windowsSig(series, e.presetSig(p.rule)), q.windows(series, p.rule)))

// a Sandbox rule equal to a preset gives the same stars and windows
{
  const r = parseRule('sma(20) > sma(100)')
  check('parse', r.ok)
  if (r.ok) {
    check('code windows = preset windows', same(e.windowsSig(series, r.rule.signals), q.windows(series, q.PRESETS[1].rule)))
    for (const level of q.LEVELS) check(`code stars = preset stars ${level.id}`, same(e.starsFor(series, level, r.rule.signals), e.starsFor(series, level, e.presetSig(q.PRESETS[1].rule))))
  }
}

// the intro question
{
  const c = e.crashQuestion(series)
  check('crash question exists', !!c)
  if (c) {
    check('fall is a fall', c.fall < -0.2 && c.fall > -0.6, String(c.fall))
    check('peak before low', c.peakIdx < c.lowIdx)
    check('peak in Jan-Feb 2020', c.dates[c.peakIdx] >= '2020-01-01' && c.dates[c.peakIdx] < '2020-03-01')
    check('low in Mar 2020', c.dates[c.lowIdx] >= '2020-03-01' && c.dates[c.lowIdx] < '2020-04-01')
    const level = q.LEVELS.find((l) => l.id === 'crash')
    check('hold path is the Couch Potato', c.holdFinal === q.compare(series, level, q.PRESETS[0].rule, e.ALL).hold.finalValue)
    // the sell path really sells at the low: its last trade is a SELL on the low's date
    const sell = c.prices.map((_, t) => t < c.lowIdx - 1)
    const r = q.run(c.dates, c.prices, sell, e.ALL)
    check('sells on the low', r.trades.length === 2 && r.trades[1].side === 'SELL' && r.trades[1].date === c.dates[c.lowIdx])
    check('sell final', r.finalValue === c.sellFinal)
  }
}

console.log(`${passed} passed, ${failures.length} failed`)
if (failures.length) {
  for (const f of failures.slice(0, 40)) console.log('FAIL', f)
  process.exit(1)
}
