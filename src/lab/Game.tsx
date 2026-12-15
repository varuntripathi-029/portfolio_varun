// Paper Hands: "Would you hold?" A hidden two-year stretch of the real Nifty 50. The player moves it
// one month per click and decides each time whether to stay invested. The year is revealed at the end.
import { useEffect, useMemo, useRef, useState } from 'react'
import { START_CAPITAL, type Series } from '../quant'
import { PlayChart, RevealChart } from './charts'
import { MONTHS, SPAN, boundary, buildSignal, eventsIn, makeRound, notes, pickStart, playRun, potatoRun, monthOfFill, type Round } from './engine'
import { fmtDay, inr, lakh } from './format'

type Tally = { played: number; won: number }

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode or blocked storage: nothing persists, the game still works */
  }
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(readStore(key) ?? 'null') as T | null
    return v ?? fallback
  } catch {
    return fallback
  }
}

const signedPct = (v: number) => `${v >= 0 ? '▲' : '▼'} ${Math.abs(v * 100).toFixed(1)}%`

export default function Game({ open, onClose }: { open: boolean; onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const [series, setSeries] = useState<Series | null>(null)
  const [failed, setFailed] = useState(false)
  const [round, setRound] = useState<Round | null>(null)
  const [decisions, setDecisions] = useState<boolean[]>([])
  const [record, setRecord] = useState<Tally>(() => readJSON<Tally>('ph-record', { played: 0, won: 0 }))
  const [counted, setCounted] = useState(false)

  useEffect(() => {
    if (!open || series || failed) return
    fetch('/data/nifty50.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('missing'))))
      .then((d: Series) => setSeries(d))
      .catch(() => setFailed(true))
  }, [open, series, failed])

  const newRound = (s: Series) => {
    const recent = readJSON<string[]>('ph-seen', [])
    const start = pickStart(s, recent)
    writeStore('ph-seen', JSON.stringify([s.dates[start], ...recent].slice(0, 5)))
    setRound(makeRound(s, start))
    setDecisions([])
    setCounted(false)
  }

  useEffect(() => {
    if (open && series && !round) newRound(series)
  }, [open, series, round])

  const m = decisions.length
  const done = m >= MONTHS
  const invested = m === 0 ? true : decisions[m - 1]
  const upto = done ? SPAN : boundary(m)

  const you = useMemo(() => (round ? playRun(round, decisions) : null), [round, decisions])
  const potato = useMemo(() => (round ? potatoRun(round) : null), [round])
  const sig = useMemo(() => buildSignal(decisions), [decisions])

  // count a finished round once
  useEffect(() => {
    if (!done || counted || !you || !potato) return
    const next = { played: record.played + 1, won: record.won + (you.finalValue > potato.finalValue ? 1 : 0) }
    setRecord(next)
    writeStore('ph-record', JSON.stringify(next))
    setCounted(true)
  }, [done, counted, you, potato, record])

  const decide = (stayIn: boolean) => {
    if (done) return
    setDecisions((d) => (d.length >= MONTHS ? d : [...d, stayIn]))
  }

  // Keep focus on the main button so a keyboard player can keep going.
  useEffect(() => {
    if (open && round) primaryRef.current?.focus()
  }, [open, round, m])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      if (e.key === 'Tab' && boxRef.current) {
        const items = [...boxRef.current.querySelectorAll<HTMLElement>('button, summary, [href]')].filter((el) => !el.hasAttribute('disabled'))
        if (!items.length) return
        const first = items[0]
        const last = items[items.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
        return
      }
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY)$/.test(t.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey || done || !round) return
      const k = e.key.toLowerCase()
      if (k === ' ' || k === 'h') {
        e.preventDefault()
        decide(invested)
      } else if (k === 's' && invested) decide(false)
      else if (k === 'b' && !invested) decide(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!open) return null

  const fills = you ? you.trades.map((t) => ({ i: round ? round.dates.indexOf(t.date) : -1, side: t.side, t })).filter((f) => f.i > 0 && f.i < SPAN) : []
  const shownFills = fills.filter((f) => f.i <= upto)
  const lastMonth = round && m > 0 ? round.prices[boundary(m)] / round.prices[boundary(m - 1)] - 1 : null
  const monthsOut = decisions.filter((d) => !d).length

  return (
    <div className="phg-backdrop" data-overlay="lab" role="dialog" aria-modal="true" aria-label="Paper Hands: would you hold?">
      <div className="phg" ref={boxRef}>
        <header className="phg-bar">
          <span className="phg-title">Paper Hands</span>
          <span className="phg-spacer" />
          {record.played > 0 && (
            <span className="phg-record">
              {record.played} round{record.played === 1 ? '' : 's'}, {record.won} ahead of the Couch Potato
            </span>
          )}
          <button type="button" className="phg-close" onClick={onClose} aria-label="Close Paper Hands">
            Esc
          </button>
        </header>

        {failed && <p className="phg-note">The market data could not be loaded. Close this and try again.</p>}
        {!series && !failed && <p className="phg-note">Loading 13 years of daily prices...</p>}

        {round && you && potato && series && !done && (
          <section className="phg-play" aria-label="The round">
            <p className="phg-lede">
              A real stretch of the Nifty 50, year hidden. You have {inr(START_CAPITAL)} invested. Each click moves one month. Will you hold?
            </p>
            <dl className="phg-stats" aria-live="polite">
              <div>
                <dt>Month</dt>
                <dd>
                  {m} <span className="phg-dim">of {MONTHS}</span>
                </dd>
              </div>
              <div>
                <dt>Your money</dt>
                <dd>
                  {lakh(you.equity[upto])} <span className="phg-dim">before tax</span>
                </dd>
              </div>
              <div>
                <dt>Last month</dt>
                <dd>{lastMonth === null ? <span className="phg-dim">not started</span> : signedPct(lastMonth)}</dd>
              </div>
              <div>
                <dt>Position</dt>
                <dd>{invested ? 'In the market' : 'In cash'}</dd>
              </div>
            </dl>

            <PlayChart round={round} upto={upto} sig={sig} fills={shownFills} />

            <div className="phg-actions">
              {invested ? (
                <>
                  <button type="button" ref={primaryRef} className="phg-btn phg-btn-main" onClick={() => decide(true)}>
                    Hold, next month
                  </button>
                  <button type="button" className="phg-btn" onClick={() => decide(false)}>
                    Sell everything
                  </button>
                </>
              ) : (
                <>
                  <button type="button" ref={primaryRef} className="phg-btn phg-btn-main" onClick={() => decide(false)}>
                    Stay out, next month
                  </button>
                  <button type="button" className="phg-btn" onClick={() => decide(true)}>
                    Buy back in
                  </button>
                </>
              )}
            </div>
            <p className="phg-small">
              <span className="phg-keys">
                Keys: Space to {invested ? 'hold' : 'stay out'}, {invested ? 'S to sell' : 'B to buy back'}.{' '}
              </span>
              Trades fill at the next day&apos;s close, with ₹20
              plus 0.13% in charges and tax on any gain, by the law on the sale date.
            </p>

            {shownFills.length > 0 && (
              <ol className="phg-log" aria-label="Your trades">
                {shownFills.map((f) => (
                  <li key={f.i}>
                    <span>month {monthOfFill(f.i)}</span>
                    <span className={f.side === 'BUY' ? 'phg-up' : 'phg-down'}>{f.side === 'BUY' ? '▲ bought back' : '▼ sold'}</span>
                    <span className="phg-dim">
                      {f.side === 'SELL' ? `charges ${inr(f.t.fee)} · tax ${inr(f.t.tax)}` : `charges ${inr(f.t.fee)}`}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        {round && you && potato && series && done && (
          <Reveal
            series={series}
            round={round}
            you={you}
            potato={potato}
            monthsOut={monthsOut}
            onAgain={() => newRound(series)}
            onClose={onClose}
            primaryRef={primaryRef}
          />
        )}
      </div>
    </div>
  )
}

function Reveal({
  series,
  round,
  you,
  potato,
  monthsOut,
  onAgain,
  onClose,
  primaryRef,
}: {
  series: Series
  round: Round
  you: ReturnType<typeof playRun>
  potato: ReturnType<typeof potatoRun>
  monthsOut: number
  onAgain: () => void
  onClose: () => void
  primaryRef: React.RefObject<HTMLButtonElement | null>
}) {
  const diff = you.finalValue - potato.finalValue
  const events = eventsIn(round)
  const lines = notes(series, round, you.trades)
  const own = you.trades.filter((t) => {
    const i = round.dates.indexOf(t.date)
    return i > 0 && i < SPAN
  })
  const sells = own.filter((t) => t.side === 'SELL').length

  return (
    <section className="phg-reveal" aria-labelledby="phg-reveal-h">
      <p className="phg-kicker">The year, revealed</p>
      <h2 id="phg-reveal-h">
        This was {fmtDay(round.dates[0])} to {fmtDay(round.dates[SPAN])}.
      </h2>
      {events.length > 0 && (
        <ol className="phg-events">
          {events.map((ev) => (
            <li key={ev.date}>
              {fmtDay(ev.date)}: {ev.label}.
            </li>
          ))}
        </ol>
      )}

      <div className="phg-score">
        <div>
          <span className="phg-name">You</span>
          <span className="phg-val">{inr(you.finalValue)}</span>
          <span className="phg-dim">
            {sells === 0 ? 'held all the way' : `sold ${sells} time${sells === 1 ? '' : 's'}, ${monthsOut} month${monthsOut === 1 ? '' : 's'} in cash`}
          </span>
        </div>
        <div>
          <span className="phg-name">Couch Potato</span>
          <span className="phg-val">{inr(potato.finalValue)}</span>
          <span className="phg-dim">bought on day one, never sold</span>
        </div>
      </div>
      <p className={`phg-result ${diff > 0 ? 'phg-up' : diff < 0 ? 'phg-down' : ''}`}>
        {Math.abs(diff) < 1 ? 'A tie with the Couch Potato.' : `${diff > 0 ? '▲ You finished ahead by' : '▼ You finished behind by'} ${inr(Math.abs(diff))}.`}{' '}
        <span className="phg-dim">Both sold on the last day, after charges and tax.</span>
      </p>

      {lines.length > 0 && (
        <ul className="phg-notes">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}

      <RevealChart round={round} you={you} potato={potato} events={events} />

      <div className="phg-actions">
        <button type="button" ref={primaryRef} className="phg-btn phg-btn-main" onClick={onAgain}>
          Play again
        </button>
        <button type="button" className="phg-btn" onClick={onClose}>
          Close
        </button>
      </div>

      <details className="phg-details">
        <summary>How the numbers are made</summary>
        <table>
          <thead>
            <tr>
              <th />
              <th>You</th>
              <th>Couch Potato</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Charges</td>
              <td>{inr(you.charges)}</td>
              <td>{inr(potato.charges)}</td>
            </tr>
            <tr>
              <td>Tax</td>
              <td>{inr(you.tax)}</td>
              <td>{inr(potato.tax)}</td>
            </tr>
            <tr>
              <td>Final value</td>
              <td>{inr(you.finalValue)}</td>
              <td>{inr(potato.finalValue)}</td>
            </tr>
          </tbody>
        </table>
        {own.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Trade</th>
                <th>NAV</th>
                <th>Charges</th>
                <th>Tax</th>
              </tr>
            </thead>
            <tbody>
              {own.map((t) => (
                <tr key={t.date}>
                  <td>{fmtDay(t.date)}</td>
                  <td>{t.side === 'BUY' ? '▲ bought back' : `▼ sold${t.term ? ` (${t.term === 'LT' ? 'long' : 'short'}-term)` : ''}`}</td>
                  <td>{t.price.toFixed(2)}</td>
                  <td>{inr(t.fee)}</td>
                  <td>{t.side === 'SELL' ? inr(t.tax) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ul>
          <li>
            Real daily NAVs of a Nifty 50 index fund ({series.source}), {fmtDay(series.from)} to {fmtDay(series.to)}. The round is a random two-year
            stretch of it, a month apart from the others.
          </li>
          <li>All in or all out. A decision at one close is filled at the next close. Cash earns nothing.</li>
          <li>Each trade costs ₹20 plus 0.13%, modelled as an index ETF.</li>
          <li>
            Tax follows the law on the sale date: short-term 15% and long-term 10% above ₹1L until 22 Jul 2024, then 20% and 12.5% above ₹1.25L;
            long-term gains exempt before 1 Apr 2018; holdings from before 1 Feb 2018 grandfathered at the 31 Jan 2018 value; 3% to 4% cess.
            Surcharge and loss set-off are not modelled, so losses give no relief.
          </li>
          <li>To compare like with like, both players sell everything on the last day and pay the tax due.</li>
          <li>
            The engine is checked by <code>npm run test:quant</code> and the game by <code>npm run test:lab</code>, which proves that holding every
            month gives exactly the Couch Potato&apos;s result and that nothing shown during play depends on a later decision.
          </li>
          <li>Past data, not advice.</li>
        </ul>
      </details>
    </section>
  )
}
