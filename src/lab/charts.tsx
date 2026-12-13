import { useState } from 'react'
import type { Comparison, WindowStats } from '../quant'
import type { Waterfall } from './engine'
import { fmtDate, inr, lakh, signed } from './format'

// The race: both equity curves drawn up to `progress`. The y scale is fixed on the whole run so the
// lines never rescale while they grow. Numbers come straight from the run; nothing is interpolated.
export function RaceChart({
  cmp,
  progress,
  playing,
  waiting,
  ruleName,
  onScrub,
}: {
  cmp: Comparison
  progress: number
  playing: boolean
  waiting: boolean
  ruleName: string
  onScrub: (i: number) => void
}) {
  const [hover, setHover] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const W = 900
  const H = 290
  const L = 54
  const R = 14
  const T = 22
  const B = 26
  const n = cmp.dates.length
  const end = Math.min(Math.max(progress, 0), n - 1)
  const all = [...cmp.strategy.equity, ...cmp.hold.equity]
  const min = Math.min(...all)
  const max = Math.max(...all)
  const x = (i: number) => L + (i / Math.max(n - 1, 1)) * (W - L - R)
  const y = (v: number) => T + (1 - (v - min) / (max - min || 1)) * (H - T - B)
  const line = (arr: number[]) => {
    let d = ''
    for (let i = 0; i <= end; i++) d += `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(arr[i]).toFixed(1)}`
    return d
  }

  const ticks = [0, 1, 2, 3].map((k) => min + ((max - min) * k) / 3)
  const years: { i: number; label: string }[] = []
  let lastYear = ''
  cmp.dates.forEach((d, i) => {
    const yr = d.slice(0, 4)
    if (yr !== lastYear) {
      years.push({ i, label: yr })
      lastYear = yr
    }
  })
  const stride = Math.ceil(years.length / 7)
  const markers = cmp.strategy.trades.map((t) => ({ ...t, i: cmp.dates.indexOf(t.date) })).filter((t) => t.i >= 0 && t.i <= end)
  const life = Math.max(n * 0.07, 12)
  const receipts = playing ? markers.filter((m) => m.side === 'SELL' && m.tax > 0 && end - m.i < life) : []

  const indexAt = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    return Math.min(n - 1, Math.max(0, Math.round(((px - L) / (W - L - R)) * (n - 1))))
  }

  const shown = hover !== null && hover <= end ? hover : end < n - 1 ? end : null

  return (
    <div className="t-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Equity of ${ruleName} against the Couch Potato (buy and hold), drawn to ${fmtDate(cmp.dates[end])}`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(true)
          onScrub(indexAt(e))
        }}
        onPointerMove={(e) => {
          const i = indexAt(e)
          if (dragging) onScrub(i)
          else setHover(i)
        }}
        onPointerUp={() => setDragging(false)}
        onPointerLeave={() => {
          setHover(null)
          setDragging(false)
        }}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="t-grid-line" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" className="t-axis">
              {(v / 100000).toFixed(1)}L
            </text>
          </g>
        ))}
        {years.map((yr, k) =>
          k % stride === 0 ? (
            <text key={yr.label} x={x(yr.i)} y={H - 8} textAnchor="middle" className="t-axis">
              {yr.label}
            </text>
          ) : null,
        )}
        <path d={line(cmp.hold.equity)} className="t-line-hold" />
        <path d={line(cmp.strategy.equity)} className="t-line-rule" />
        {markers.map((m, k) => (
          <text
            key={k}
            x={x(m.i)}
            y={y(cmp.strategy.equity[m.i]) + (m.side === 'BUY' ? 14 : -7)}
            textAnchor="middle"
            className={m.side === 'BUY' ? 't-mark-buy' : 't-mark-sell'}
          >
            {m.side === 'BUY' ? '▲' : '▼'}
          </text>
        ))}
        {receipts.map((m) => {
          const age = (end - m.i) / life
          return (
            <text
              key={`r${m.i}`}
              x={x(m.i)}
              y={y(cmp.strategy.equity[m.i]) - 18 - age * 26}
              textAnchor="middle"
              className="t-receipt"
              style={{ opacity: 1 - age }}
            >
              tax {inr(m.tax)}
            </text>
          )
        })}
        {end < n - 1 && <line x1={x(end)} x2={x(end)} y1={T} y2={H - B} className="t-cursor" />}
        {waiting && (
          <text x={(L + W - R) / 2} y={(T + H - B) / 2} textAnchor="middle" className="t-wait">
            Day one, {fmtDate(cmp.dates[0])}. Press Play or step forward when you are ready.
          </text>
        )}
        {shown !== null && (
          <g>
            {shown !== end && <line x1={x(shown)} x2={x(shown)} y1={T} y2={H - B} className="t-cursor" />}
            <circle cx={x(shown)} cy={y(cmp.strategy.equity[shown])} r="3.5" className="t-dot-rule" />
            <circle cx={x(shown)} cy={y(cmp.hold.equity[shown])} r="3.5" className="t-dot-hold" />
          </g>
        )}
      </svg>
      <div className="t-readout">
        {shown !== null ? (
          <>
            <span>{fmtDate(cmp.dates[shown])}</span>
            <span className="t-c-rule">You {lakh(cmp.strategy.equity[shown])}</span>
            <span className="t-c-dim">Couch Potato {lakh(cmp.hold.equity[shown])}</span>
            <span className="t-c-dim">before tax</span>
          </>
        ) : (
          <>
            <span className="t-c-rule">── You ({ruleName})</span>
            <span className="t-c-dim">┄┄ Couch Potato</span>
            <span>▲ buy ▼ sell · hover for values · drag to scrub</span>
          </>
        )}
      </div>
    </div>
  )
}

export function WaterfallBars({ w }: { w: Waterfall }) {
  const vals = [w.before, w.afterCharges, w.afterAll, w.potato]
  const span = Math.max(...vals) - Math.min(...vals)
  const lo = Math.max(0, Math.min(...vals) - Math.max(span * 0.35, 20000))
  const hi = Math.max(...vals) + Math.max(span * 0.05, 4000)
  const at = (v: number) => `${(((v - lo) / (hi - lo)) * 100).toFixed(2)}%`
  const rows = [
    { label: 'Before costs', v: w.before, prev: null as number | null, drop: '' },
    { label: 'After charges', v: w.afterCharges, prev: w.before, drop: 'charges' },
    { label: 'After charges and tax', v: w.afterAll, prev: w.afterCharges, drop: 'tax' },
  ]
  return (
    <div className="wf" role="img" aria-label={`Your rule ends at ${inr(w.before)} before costs, ${inr(w.afterCharges)} after charges and ${inr(w.afterAll)} after tax. The Couch Potato ends at ${inr(w.potato)}.`}>
      {rows.map((r) => (
        <div className="wf-row" key={r.label}>
          <span className="wf-label">{r.label}</span>
          <span className="wf-track">
            <span className="wf-bar" style={{ width: at(r.v) }} />
            {r.prev !== null && r.prev > r.v && (
              <span className="wf-drop" style={{ left: at(r.v), width: `calc(${at(r.prev)} - ${at(r.v)})` }} title={`${r.drop} ${inr(r.prev - r.v)}`} />
            )}
            <span className="wf-potato" style={{ left: at(w.potato) }} />
          </span>
          <span className="wf-val">
            {lakh(r.v)}
            {r.prev !== null && r.prev > r.v && <small> −{inr(r.prev - r.v)} {r.drop}</small>}
          </span>
        </div>
      ))}
      <p className="wf-note">
        <span className="wf-key" /> Couch Potato after charges and tax, {lakh(w.potato)}. Scale starts at {lakh(lo)}. Each row is its own run, so a
        cost also shrinks every later trade.
      </p>
    </div>
  )
}

export function DrawdownChart({ cmp }: { cmp: Comparison }) {
  const W = 400
  const H = 120
  const n = cmp.dates.length
  const lo = Math.min(...cmp.s.drawdown, ...cmp.h.drawdown, -0.01)
  const x = (i: number) => (i / Math.max(n - 1, 1)) * W
  const y = (v: number) => 6 + (v / lo) * (H - 12)
  const line = (arr: number[]) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Drawdown of your rule and of the Couch Potato" className="t-dd-svg">
      <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="t-grid-line" />
      <path d={line(cmp.h.drawdown)} className="t-line-hold" />
      <path d={line(cmp.s.drawdown)} className="t-line-dd" />
    </svg>
  )
}

export function Histogram({ win }: { win: WindowStats }) {
  const W = 400
  const H = 110
  const maxCount = Math.max(...win.bins.map((b) => b.count), 1)
  const lo = win.bins[0].lo
  const hi = win.bins[win.bins.length - 1].hi
  const zeroX = ((0 - lo) / (hi - lo || 1)) * W
  const bw = W / win.bins.length
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Distribution of your rule minus the Couch Potato across rolling windows" className="t-hist">
      {win.bins.map((b, i) => {
        const h = (b.count / maxCount) * (H - 16)
        const mid = (b.lo + b.hi) / 2
        return <rect key={i} x={i * bw + 1} y={H - 14 - h} width={bw - 2} height={h} className={mid >= 0 ? 't-bar-up' : 't-bar-down'} />
      })}
      {zeroX >= 0 && zeroX <= W && <line x1={zeroX} x2={zeroX} y1="2" y2={H - 12} className="t-zero" />}
      <text x="2" y={H - 2} className="t-axis">
        {signed(lo, 0)}
      </text>
      <text x={W - 2} y={H - 2} textAnchor="end" className="t-axis">
        {signed(hi, 0)}
      </text>
    </svg>
  )
}

export function Sparkline({ prices, mark }: { prices: number[]; mark?: number }) {
  const W = 200
  const H = 40
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const x = (i: number) => (i / Math.max(prices.length - 1, 1)) * W
  const y = (v: number) => 3 + (1 - (v - min) / (max - min || 1)) * (H - 6)
  const step = Math.max(1, Math.floor(prices.length / 120))
  const pts: string[] = []
  for (let i = 0; i < prices.length; i += step) pts.push(`${x(i).toFixed(1)},${y(prices[i]).toFixed(1)}`)
  pts.push(`${x(prices.length - 1).toFixed(1)},${y(prices[prices.length - 1]).toFixed(1)}`)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="spark" aria-hidden="true">
      <polyline points={pts.join(' ')} vectorEffect="non-scaling-stroke" />
      {mark !== undefined && <circle cx={x(mark)} cy={y(prices[mark])} r="3" vectorEffect="non-scaling-stroke" />}
    </svg>
  )
}

// Where the rule is invested over the period: a thin strip, filled while in the market.
export function InOutStrip({ sig }: { sig: boolean[] }) {
  const n = sig.length
  const runs: { a: number; b: number }[] = []
  let start = -1
  for (let t = 0; t <= n; t++) {
    const inMarket = t < n && sig[Math.max(t - 1, 0)]
    if (inMarket && start < 0) start = t
    if (!inMarket && start >= 0) {
      runs.push({ a: start, b: t })
      start = -1
    }
  }
  const share = runs.reduce((s, r) => s + r.b - r.a, 0) / Math.max(n, 1)
  return (
    <div className="strip" title={`In the market on ${Math.round(share * 100)}% of days in this period`}>
      <svg viewBox={`0 0 ${Math.max(n, 1)} 6`} preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="0" width={Math.max(n, 1)} height="6" className="strip-bg" />
        {runs.map((r) => (
          <rect key={r.a} x={r.a} y="0" width={r.b - r.a} height="6" className="strip-in" />
        ))}
      </svg>
      <small>in the market {Math.round(share * 100)}% of days</small>
    </div>
  )
}
