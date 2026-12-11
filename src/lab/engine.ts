// Pure helpers the lab builds on top of the tested engine in ../quant.ts. Nothing here changes how a
// run is billed: every figure still comes from quant.run and quant.metrics.
import {
  LEVELS,
  START_CAPITAL,
  TRADING_DAYS,
  metrics,
  run,
  signals,
  sliceSeries,
  type Comparison,
  type Level,
  type LevelId,
  type Options,
  type Rule,
  type Series,
  type WindowStats,
} from '../quant.ts'

export type SigFn = (prices: number[]) => boolean[]

export const NONE: Options = { charges: false, tax: false }
export const CHARGES: Options = { charges: true, tax: false }
export const ALL: Options = { charges: true, tax: true }

export const presetSig =
  (rule: Rule): SigFn =>
  (p) =>
    signals(p, rule)

// Same as quant.compare, but for any signal function (a preset or a Sandbox rule).
export function compareSig(series: Series, level: Level, sig: SigFn, opts: Options): Comparison {
  const { dates, prices } = sliceSeries(series, level.from, level.to)
  const strategy = run(dates, prices, sig(prices), opts)
  const hold = run(dates, prices, signals(prices, 'hold'), opts)
  const s = metrics(strategy, dates)
  const h = metrics(hold, dates)
  return { dates, prices, strategy, hold, s, h, beat: strategy.finalValue > hold.finalValue, excess: strategy.finalValue - hold.finalValue }
}

// The rule's final value with no costs, with charges only, and with charges and tax, each from its own
// run. Costs compound through later trades, so the drops are not the charges and tax columns.
export type Waterfall = { before: number; afterCharges: number; afterAll: number; potato: number }

export function waterfall(series: Series, level: Level, sig: SigFn): Waterfall {
  const { dates, prices } = sliceSeries(series, level.from, level.to)
  const s = sig(prices)
  return {
    before: run(dates, prices, s, NONE).finalValue,
    afterCharges: run(dates, prices, s, CHARGES).finalValue,
    afterAll: run(dates, prices, s, ALL).finalValue,
    potato: run(dates, prices, signals(prices, 'hold'), ALL).finalValue,
  }
}

// Three stars per period. Each is judged on the options it names, whatever the visible toggles say.
export type Stars = [boolean, boolean, boolean]
export const STAR_TEXT = [
  'beat the Couch Potato before charges and tax',
  'beat the Couch Potato after charges and tax',
  'beat it after charges and tax with a smaller worst fall',
]

export function starsFor(series: Series, level: Level, sig: SigFn): Stars {
  const pre = compareSig(series, level, sig, NONE)
  const net = compareSig(series, level, sig, ALL)
  return [pre.beat, net.beat, net.beat && net.s.maxDrawdown > net.h.maxDrawdown]
}

// quant.windows, generalised to any signal function. For presets it returns the same numbers.
export function windowsSig(series: Series, sig: SigFn, years = 3, step = 21): WindowStats {
  const len = years * TRADING_DAYS
  const excess: number[] = []
  let winPre = 0
  let winNet = 0
  const sg = sig(series.nav)
  const hg = signals(series.nav, 'hold')
  for (let s = 0; s + len <= series.nav.length; s += step) {
    const d = series.dates.slice(s, s + len)
    const p = series.nav.slice(s, s + len)
    const a = sg.slice(s, s + len)
    const b = hg.slice(s, s + len)
    const pre = run(d, p, a, NONE).finalValue
    const preH = run(d, p, b, NONE).finalValue
    const net = run(d, p, a, ALL).finalValue
    const netH = run(d, p, b, ALL).finalValue
    if (pre > preH) winPre++
    if (net > netH) winNet++
    excess.push((net - netH) / START_CAPITAL)
  }
  const count = excess.length
  const sorted = [...excess].sort((a, b) => a - b)
  const lo = count ? Math.min(...excess) : 0
  const hi = count ? Math.max(...excess) : 0
  const nb = 24
  const width = (hi - lo) / nb || 1
  const bins = Array.from({ length: nb }, (_, i) => ({ lo: lo + i * width, hi: lo + (i + 1) * width, count: 0 }))
  for (const e of excess) bins[Math.min(nb - 1, Math.floor((e - lo) / width))].count++
  return {
    count,
    years,
    winPre: count ? winPre / count : 0,
    winNet: count ? winNet / count : 0,
    medianExcess: count ? sorted[Math.floor(count / 2)] : 0,
    bins,
  }
}

// The first-visit question: the 2020 fall, measured from the data file.
export type CrashQuestion = {
  dates: string[]
  prices: number[]
  peakIdx: number
  lowIdx: number
  fall: number // negative fraction
  holdFinal: number
  sellFinal: number
}

export function crashQuestion(series: Series): CrashQuestion | null {
  const level = LEVELS.find((l) => l.id === 'crash')
  if (!level) return null
  const { dates, prices } = sliceSeries(series, level.from, level.to)
  let peakIdx = -1
  let lowIdx = -1
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] >= '2020-01-01' && dates[i] < '2020-03-01' && (peakIdx < 0 || prices[i] > prices[peakIdx])) peakIdx = i
    if (dates[i] >= '2020-03-01' && dates[i] < '2020-04-01' && (lowIdx < 0 || prices[i] < prices[lowIdx])) lowIdx = i
  }
  if (peakIdx < 0 || lowIdx < 1) return null
  // A signal at one close is filled at the next, so turning it off the day before sells at the low.
  const sell = prices.map((_, t) => t < lowIdx - 1)
  return {
    dates,
    prices,
    peakIdx,
    lowIdx,
    fall: prices[lowIdx] / prices[peakIdx] - 1,
    holdFinal: run(dates, prices, signals(prices, 'hold'), ALL).finalValue,
    sellFinal: run(dates, prices, sell, ALL).finalValue,
  }
}

export function describePreset(rule: Rule): string {
  return rule.kind === 'sma'
    ? `Hold the index while its ${rule.fast}-day average is above its ${rule.slow}-day average.`
    : `Hold the index while its price is above where it was ${rule.lookback} trading days ago.`
}

export function levelRange(series: Series, level: Level) {
  const { dates, prices } = sliceSeries(series, level.from, level.to)
  return { from: dates[0], to: dates[dates.length - 1], prices }
}

export type StarBook = Partial<Record<LevelId, Stars>>
export const starCount = (book: StarBook) =>
  Object.values(book).reduce((n, s) => n + (s ? s.filter(Boolean).length : 0), 0)
