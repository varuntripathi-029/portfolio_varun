import { useState } from 'react'
import type { RunResult } from '../quant'
import { CONTEXT, MONTH, SPAN, type Round } from './engine'
import { fmtDay, lakh } from './format'

const W = 900
const H = 300
const L = 48
const R = 14
const T = 18
const B = 28

// During play: the index, rebased to 100 on day one, with the year hidden. The 12 months before day one
// are drawn quieter. The x axis is fixed to the whole round so nothing rescales sideways.
export function PlayChart({ round, upto, sig, fills }: { round: Round; upto: number; sig: boolean[]; fills: { i: number; side: 'BUY' | 'SELL' }[] }) {
  const base = round.prices[0]
  const ctx = round.context.map((v) => (v / base) * 100)
  const played = round.prices.slice(0, upto + 1).map((v) => (v / base) * 100)
  const all = [...ctx, ...played]
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const pad = (hi - lo) * 0.08 || 5
  const min = lo - pad
  const max = hi + pad
  const total = CONTEXT + SPAN
  const x = (i: number) => L + ((i + CONTEXT) / total) * (W - L - R) // i is a round index; context is negative
  const y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B)
  const path = (arr: number[], from: number) => arr.map((v, k) => `${k ? 'L' : 'M'}${x(from + k).toFixed(1)},${y(v).toFixed(1)}`).join('')

  // days spent in cash, shaded
  const cash: { a: number; b: number }[] = []
  let open = -1
  for (let t = 1; t <= upto + 1; t++) {
    const out = t <= upto && !sig[t - 1]
    if (out && open < 0) open = t
    if (!out && open >= 0) {
      cash.push({ a: open, b: t - 1 })
      open = -1
    }
  }

  const step = (max - min) / 3
  const ticks = [0, 1, 2, 3].map((k) => min + step * k)
  const months = [0, 6, 12, 18, 24]
  const last = played[played.length - 1]

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="phg-chart" role="img" aria-label={`The index so far: ${played.length > 1 ? `${last.toFixed(1)}, starting from 100` : 'day one'}. Year hidden.`}>
      {cash.map((c) => (
        <rect key={c.a} x={x(c.a)} y={T} width={Math.max(x(c.b) - x(c.a), 1)} height={H - T - B} className="phg-cash" />
      ))}
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="phg-grid" />
          <text x={L - 8} y={y(v) + 4} textAnchor="end" className="phg-axis">
            {v.toFixed(0)}
          </text>
        </g>
      ))}
      <text x={x(-CONTEXT)} y={H - 8} className="phg-axis">
        12 months before
      </text>
      {months.map((m) => (
        <text key={m} x={x(1 + m * MONTH)} y={H - 8} textAnchor={m === 24 ? 'end' : 'middle'} className="phg-axis">
          {m === 0 ? 'start' : `month ${m}`}
        </text>
      ))}
      <line x1={x(0)} x2={x(0)} y1={T} y2={H - B} className="phg-start" />
      <path d={path(ctx, -CONTEXT)} className="phg-line-ctx" />
      <path d={path(played, 0)} className="phg-line" />
      {fills
        .filter((f) => f.i <= upto)
        .map((f) => (
          <text
            key={f.i}
            x={x(f.i)}
            y={y((round.prices[f.i] / base) * 100) + (f.side === 'BUY' ? 16 : -9)}
            textAnchor="middle"
            className={f.side === 'BUY' ? 'phg-mark-buy' : 'phg-mark-sell'}
          >
            {f.side === 'BUY' ? '▲' : '▼'}
          </text>
        ))}
      <circle cx={x(upto)} cy={y(last)} r="4" className="phg-dot" />
    </svg>
  )
}

// After the reveal: both players' money over the round, real dates, trades and events.
export function RevealChart({
  round,
  you,
  potato,
  events,
}: {
  round: Round
  you: RunResult
  potato: RunResult
  events: { i: number; label: string }[]
}) {
  const [hover, setHover] = useState<number | null>(null)
  const n = SPAN + 1
  const all = [...you.equity, ...potato.equity]
  const min = Math.min(...all) * 0.98
  const max = Math.max(...all) * 1.02
  const x = (i: number) => L + (i / (n - 1)) * (W - L - R)
  const y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B)
  const path = (arr: number[]) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const ticks = [0, 1, 2, 3].map((k) => min + ((max - min) * k) / 3)
  const years: { i: number; label: string }[] = []
  round.dates.forEach((d, i) => {
    if (i === 0 || d.slice(0, 4) !== round.dates[i - 1].slice(0, 4)) years.push({ i, label: d.slice(0, 4) })
  })
  const marks = you.trades.map((t) => ({ ...t, i: round.dates.indexOf(t.date) })).filter((t) => t.i > 0 && t.i < SPAN)

  return (
    <div className="phg-reveal-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="phg-chart"
        role="img"
        aria-label={`Your money and the Couch Potato's from ${fmtDay(round.dates[0])} to ${fmtDay(round.dates[SPAN])}`}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const px = ((e.clientX - r.left) / r.width) * W
          setHover(Math.min(n - 1, Math.max(0, Math.round(((px - L) / (W - L - R)) * (n - 1)))))
        }}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="phg-grid" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" className="phg-axis">
              {(v / 100000).toFixed(1)}L
            </text>
          </g>
        ))}
        {years.map((yr) => (
          <text key={yr.label} x={x(yr.i)} y={H - 8} textAnchor={yr.i === 0 ? 'start' : 'middle'} className="phg-axis">
            {yr.label}
          </text>
        ))}
        {events.map((ev, k) => (
          <g key={ev.i}>
            <line x1={x(ev.i)} x2={x(ev.i)} y1={T} y2={H - B} className="phg-event" />
            <text x={x(ev.i) + 4} y={T + 10} className="phg-axis">
              {k + 1}
            </text>
          </g>
        ))}
        <path d={path(potato.equity)} className="phg-line-potato" />
        <path d={path(you.equity)} className="phg-line" />
        {marks.map((m) => (
          <text key={m.i} x={x(m.i)} y={y(you.equity[m.i]) + (m.side === 'BUY' ? 16 : -9)} textAnchor="middle" className={m.side === 'BUY' ? 'phg-mark-buy' : 'phg-mark-sell'}>
            {m.side === 'BUY' ? '▲' : '▼'}
          </text>
        ))}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="phg-cursor" />
            <circle cx={x(hover)} cy={y(you.equity[hover])} r="3.5" className="phg-dot" />
            <circle cx={x(hover)} cy={y(potato.equity[hover])} r="3.5" className="phg-dot-potato" />
          </g>
        )}
      </svg>
      <p className="phg-readout">
        {hover !== null ? (
          <>
            <span>{fmtDay(round.dates[hover])}</span>
            <span>You {lakh(you.equity[hover])}</span>
            <span className="phg-dim">Couch Potato {lakh(potato.equity[hover])}</span>
            <span className="phg-dim">before tax</span>
          </>
        ) : (
          <>
            <span>── You</span>
            <span className="phg-dim">┄┄ Couch Potato</span>
            <span className="phg-dim">▲ bought ▼ sold · hover for values</span>
          </>
        )}
      </p>
    </div>
  )
}

