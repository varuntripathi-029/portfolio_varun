// The Arena skin's own screens: the first-visit question and the level map.
import { useMemo, useState } from 'react'
import { LEVELS, START_CAPITAL, type LevelId, type Series } from '../quant'
import { Sparkline } from './charts'
import { crashQuestion, levelRange, starCount, type StarBook } from './engine'
import { fmtDay, fmtMonth, inr, pct } from './format'

export function StarRow({ stars }: { stars: readonly boolean[] | undefined }) {
  const s = stars ?? [false, false, false]
  const n = s.filter(Boolean).length
  return (
    <span className="stars" role="img" aria-label={`${n} of 3 stars`}>
      {s.map((on, i) => (
        <span key={i} className={on ? 'star is-on' : 'star'} aria-hidden="true">
          ★
        </span>
      ))}
    </span>
  )
}

export function Intro({ series, onDone }: { series: Series; onDone: () => void }) {
  const q = useMemo(() => crashQuestion(series), [series])
  const [choice, setChoice] = useState<'sell' | 'hold' | null>(null)
  if (!q) {
    return (
      <section className="intro">
        <button type="button" className="lab-btn" onClick={onDone}>
          See the levels
        </button>
      </section>
    )
  }
  const fall = pct(-q.fall, 1)
  const lowDate = fmtDay(q.dates[q.lowIdx])
  const endDate = fmtDay(q.dates[q.dates.length - 1])
  const diff = q.holdFinal - q.sellFinal
  return (
    <section className="intro" aria-labelledby="intro-q">
      <p className="intro-kicker">Before the game, one question</p>
      <h2 id="intro-q">
        From its {fmtMonth(q.dates[q.peakIdx])} high to {lowDate}, the Nifty 50 fell {fall}.
      </h2>
      <p className="intro-lede">
        You have {inr(START_CAPITAL)} in a Nifty 50 index fund. It is the close on {lowDate}, the lowest day of the fall. Do you sell, or hold?
      </p>
      <div className="intro-chart">
        <Sparkline prices={choice ? q.prices : q.prices.slice(0, q.lowIdx + 1)} mark={q.lowIdx} />
      </div>
      {!choice ? (
        <div className="intro-actions">
          <button type="button" className="lab-btn" onClick={() => setChoice('sell')}>
            Sell everything
          </button>
          <button type="button" className="lab-btn" onClick={() => setChoice('hold')}>
            Hold
          </button>
          <button type="button" className="lab-link" onClick={onDone}>
            Skip
          </button>
        </div>
      ) : (
        <div className="intro-reveal" aria-live="polite">
          <p>
            You chose to <b>{choice}</b>. By {endDate}, after charges and tax, selling at the low left {inr(q.sellFinal)}. Holding left{' '}
            {inr(q.holdFinal)}, {diff >= 0 ? `${inr(diff)} more` : `${inr(-diff)} less`}.
          </p>
          <p>
            Holding through everything is the Couch Potato&apos;s whole strategy. It buys on day one and never sells. Your job in Paper
            Hands is to write a rule that beats it after charges and tax.
          </p>
          <button type="button" className="lab-btn" onClick={onDone}>
            See the levels
          </button>
        </div>
      )}
    </section>
  )
}

export function LevelMap({
  series,
  book,
  sandboxOpen,
  onPick,
  onSandbox,
}: {
  series: Series
  book: StarBook
  sandboxOpen: boolean
  onPick: (id: LevelId) => void
  onSandbox: () => void
}) {
  const total = starCount(book)
  const unlocked = total >= 3 || sandboxOpen
  return (
    <section className="map" aria-labelledby="map-h">
      <header className="map-head">
        <h2 id="map-h">Pick a market</h2>
        <p>
          Each level is a real stretch of Nifty 50 history. Beat the Couch Potato, which buys on day one and never sells, for up to three
          stars. You have {total} of {LEVELS.length * 3}.
        </p>
      </header>
      <ol className="map-grid">
        {LEVELS.map((l, i) => {
          const r = levelRange(series, l)
          return (
            <li key={l.id}>
              <button type="button" className="map-card" onClick={() => onPick(l.id)}>
                <span className="map-num">Level {i + 1}</span>
                <span className="map-title">{l.label}</span>
                <span className="map-dates">
                  {fmtMonth(r.from)} to {fmtMonth(r.to)}
                </span>
                <Sparkline prices={r.prices} />
                <span className="map-blurb">{l.blurb}</span>
                <StarRow stars={book[l.id]} />
              </button>
            </li>
          )
        })}
        <li>
          <div className={`map-card map-sandbox${unlocked ? '' : ' is-locked'}`}>
            <span className="map-num">Sandbox</span>
            <span className="map-title">Write your own rule</span>
            <code className="map-code">sma(50) &gt; sma(200) and ret(20) &gt; 0</code>
            <span className="map-blurb">
              {unlocked ? 'Rules as code, run on any level.' : `Unlocks at 3 stars. You have ${total}.`}
            </span>
            <button type="button" className="lab-btn" onClick={onSandbox}>
              {unlocked ? 'Open the Sandbox' : 'Open it anyway'}
            </button>
          </div>
        </li>
      </ol>
    </section>
  )
}
