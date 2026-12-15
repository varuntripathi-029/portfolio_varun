// Pure helpers for "Would you hold?", built on the tested engine in ../quant.ts. Every rupee figure
// still comes from quant.run, with charges and tax on.
import { run, signals, type Options, type RunResult, type Series, type Trade } from '../quant.ts'

export const MONTH = 21 // trading days moved by one click
export const MONTHS = 24 // clicks in a round
export const CONTEXT = 252 // trading days of history shown before the round starts
export const SPAN = 1 + MONTHS * MONTH // index of a round's last day (its slice has SPAN + 1 days)
export const ALL: Options = { charges: true, tax: true }

// Index 0 of a round is day one: both players buy at its close. Decision k is made at the close of
// boundary(k) and, like every signal in the engine, is filled at the next close.
export const boundary = (k: number) => 1 + k * MONTH

export type Round = {
  start: number // index of day one in the series
  dates: string[]
  prices: number[]
  context: number[] // the CONTEXT closes before day one
}

export function validStarts(series: Series): number[] {
  const out: number[] = []
  for (let s = CONTEXT; s + SPAN <= series.nav.length - 1; s += MONTH) out.push(s)
  return out
}

// A random start, avoiding the start dates in `recent` while any other window is left.
export function pickStart(series: Series, recent: string[], rand: () => number = Math.random): number {
  const all = validStarts(series)
  const fresh = all.filter((s) => !recent.includes(series.dates[s]))
  const pool = fresh.length ? fresh : all
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]
}

export function makeRound(series: Series, start: number): Round {
  return {
    start,
    dates: series.dates.slice(start, start + SPAN + 1),
    prices: series.nav.slice(start, start + SPAN + 1),
    context: series.nav.slice(start - CONTEXT, start),
  }
}

// decisions[k] is true to be invested for month k. Months not decided yet keep the last position.
export function buildSignal(decisions: boolean[]): boolean[] {
  const sig = new Array<boolean>(SPAN + 1).fill(true)
  let pos = true
  for (let k = 0; k < MONTHS; k++) {
    if (k < decisions.length) pos = decisions[k]
    const b = boundary(k)
    for (let t = b; t < b + MONTH && t <= SPAN; t++) sig[t] = pos
  }
  sig[SPAN] = pos
  return sig
}

export const playRun = (round: Round, decisions: boolean[]): RunResult => run(round.dates, round.prices, buildSignal(decisions), ALL)
export const potatoRun = (round: Round): RunResult => run(round.dates, round.prices, signals(round.prices, 'hold'), ALL)

// The month (as shown on the counter) at which the decision behind a fill on day i was made.
export const monthOfFill = (i: number) => Math.max(0, Math.floor((i - 2) / MONTH))

const pct0 = (v: number) => `${Math.round(Math.abs(v) * 100)}%`

// Up to three plain notes about the player's own trades: the three costliest, told in date order. Only real data is used: the
// "six months later" figure may look past the round, and falls back to the round's end.
export function notes(series: Series, round: Round, trades: Trade[]): string[] {
  const out: { w: number; i: number; text: string }[] = []
  let lastSell: number | null = null
  for (const t of trades) {
    const i = round.dates.indexOf(t.date)
    if (i <= 0 || i >= SPAN) continue // the opening buy and the final liquidation are not choices
    const m = monthOfFill(i)
    if (t.side === 'SELL') {
      lastSell = t.price
      let high = Math.max(...round.context)
      for (let j = 0; j <= i; j++) high = Math.max(high, round.prices[j])
      const dd = t.price / high - 1
      const gi = round.start + i
      const six = gi + 126 <= series.nav.length - 1
      const later = six ? series.nav[gi + 126] / series.nav[gi] - 1 : round.prices[SPAN] / round.prices[i] - 1
      const where = dd < -0.01 ? `${pct0(dd)} below its recent high` : 'near its recent high'
      const when = six ? 'Six months later' : 'By the end of the round'
      out.push({
        w: later,
        i,
        text: `You sold at month ${m}, with the index ${where}. ${when} it was ${pct0(later)} ${later >= 0 ? 'higher' : 'lower'}.`,
      })
    } else if (lastSell !== null) {
      const diff = t.price / lastSell - 1
      out.push({
        w: diff,
        i,
        text: `You bought back at month ${m}, ${pct0(diff)} ${diff >= 0 ? 'above' : 'below'} the price you sold at.`,
      })
    }
  }
  return out
    .sort((a, b) => b.w - a.w)
    .slice(0, 3)
    .sort((a, b) => a.i - b.i)
    .map((n) => n.text)
}

// The only event labels allowed. Each is checked against news coverage and against the data file
// (the index moves on that day). Add one only with a source.
export const EVENTS: { date: string; label: string }[] = [
  { date: '2016-11-09', label: 'The first trading day after the demonetisation announcement of 8 Nov 2016' },
  { date: '2020-03-23', label: 'The COVID-19 lockdown sell-off, the index’s worst day since at least 2000' },
  { date: '2024-06-04', label: 'General election results day' },
]

export function eventsIn(round: Round) {
  return EVENTS.map((e) => ({ ...e, i: round.dates.indexOf(e.date) })).filter((e) => e.i >= 0)
}
