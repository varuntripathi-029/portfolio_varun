// Paper Hands: the lab overlay. One state drives every skin: the Arena (the site's own look, with an
// intro and a level map) and the two terminal skins (PowerShell and Windows Terminal).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LEVELS, PRESETS, START_CAPITAL, ruleLabel, type LevelId, type Options, type Rule, type Series } from '../quant'
import { parseRule, type CompiledRule, type RuleErr } from '../ruleLang'
import { Intro, LevelMap, StarRow } from './Arena'
import { DrawdownChart, Histogram, InOutStrip, RaceChart, WaterfallBars } from './charts'
import {
  STAR_TEXT,
  compareSig,
  describePreset,
  presetSig,
  starCount,
  starsFor,
  waterfall,
  windowsSig,
  type SigFn,
  type StarBook,
  type Stars,
} from './engine'
import { fmtDate, fmtDay, inr, lakh, pct, signed } from './format'
import { RuleEditor } from './RuleEditor'

type Skin = 'arena' | 'ps' | 'wt'
type Tab = 'play' | 'inspect' | 'prove'
type Screen = 'intro' | 'map' | 'game'
type Mode = 'preset' | 'code'
type Spot = 'rule' | 'race' | 'score' | null

const DEFAULT_RULE: Rule = PRESETS[1].rule
const DEFAULT_CODE = 'sma(50) > sma(200) and ret(20) > 0'
const DONE = Number.MAX_SAFE_INTEGER
const REPLAY_MS = 7000
const MONTH = 21 // trading days in one step of the timeline
const TABS: { id: Tab; label: string }[] = [
  { id: 'play', label: 'Play' },
  { id: 'inspect', label: 'Inspect' },
  { id: 'prove', label: 'Prove' },
]

const COMMANDS = [
  'SMA 20 100',
  'SMA 50 200',
  'SMA 10 50',
  'MOM 60',
  'MOM 120',
  'MOM 250',
  'RULE sma(20) > sma(100)',
  'PERIOD CRASH',
  'PERIOD BULL',
  'PERIOD SIDE',
  'PERIOD FULL',
  'TAB PLAY',
  'TAB INSPECT',
  'TAB PROVE',
  'REPLAY',
  'COSTS ON',
  'COSTS OFF',
  'TAX ON',
  'TAX OFF',
  'THEME PS',
  'THEME WT',
  'THEME ARENA',
  'HELP',
  'TOUR',
  'RESET',
  'EXIT',
]
const HELP =
  'SMA <fast> <slow> | MOM <days> | RULE <code> | PERIOD CRASH/BULL/SIDE/FULL | TAB PLAY/INSPECT/PROVE | REPLAY | COSTS ON/OFF | TAX ON/OFF | THEME PS/WT/ARENA | TOUR | RESET | EXIT'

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
    /* private mode or blocked storage: the preference just does not persist */
  }
}

function readBook(): StarBook {
  try {
    const raw = JSON.parse(readStore('lab-stars') ?? '{}') as Record<string, unknown>
    const book: StarBook = {}
    for (const l of LEVELS) {
      const s = raw[l.id]
      if (Array.isArray(s) && s.length === 3) book[l.id] = s.map(Boolean) as Stars
    }
    return book
  } catch {
    return {}
  }
}

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const ruleFromHash = (): string | null => {
  if (typeof window === 'undefined' || !window.location.hash.startsWith('#rule=')) return null
  try {
    return decodeURIComponent(window.location.hash.slice(6))
  } catch {
    return null
  }
}

// Draws the race from the first day to the last. Nothing moves until the player asks: `key` puts
// the timeline back at day one, paused. DONE means fully drawn.
function useReplay(n: number, key: number) {
  const [progress, setProgress] = useState(DONE)
  const [playing, setPlaying] = useState(false)
  const pRef = useRef(DONE)
  pRef.current = progress

  useEffect(() => {
    if (key === 0) return
    pRef.current = 0
    setProgress(0)
    setPlaying(false)
  }, [key])

  useEffect(() => {
    if (!playing || n < 2) return
    const from = Math.min(pRef.current, n - 1)
    const start = from >= n - 1 ? 0 : from
    const dur = REPLAY_MS * (1 - start / (n - 1))
    const t0 = performance.now()
    let id = 0
    const tick = (now: number) => {
      // a frame's timestamp can be a little earlier than t0, so clamp at zero
      const f = Math.min(1, Math.max(0, (now - t0) / Math.max(dur, 1)))
      if (f >= 1) {
        setProgress(DONE)
        setPlaying(false)
        return
      }
      setProgress(Math.floor(start + f * (n - 1 - start)))
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [playing, n])

  const scrub = useCallback(
    (i: number) => {
      setPlaying(false)
      setProgress(i >= n - 1 ? DONE : Math.max(0, i))
    },
    [n],
  )
  // With reduced motion, Play jumps to the end instead of animating.
  const toggle = () => {
    if (!playing && reducedMotion()) scrub(DONE)
    else setPlaying((p) => !p)
  }
  const step = (by: number) => scrub(Math.min(pRef.current, n - 1) + by)
  return { progress, playing, toggle, step, scrub, finish: () => scrub(DONE) }
}

export default function Lab({ open, onClose }: { open: boolean; onClose: () => void }) {
  const cmdRef = useRef<HTMLInputElement>(null)
  const [series, setSeries] = useState<Series | null>(null)
  const [failed, setFailed] = useState(false)
  const [skin, setSkin] = useState<Skin>(() => {
    const s = readStore('lab-theme')
    return s === 'ps' || s === 'wt' ? s : 'arena'
  })
  const [screen, setScreen] = useState<Screen>(() => (readStore('lab-intro') === 'done' ? 'map' : 'intro'))
  const [tab, setTab] = useState<Tab>('play')
  const [levelId, setLevelId] = useState<LevelId>('crash')
  const [mode, setMode] = useState<Mode>('preset')
  const [rule, setRule] = useState<Rule>(DEFAULT_RULE)
  const [code, setCode] = useState(DEFAULT_CODE)
  const [codeRule, setCodeRule] = useState<CompiledRule | null>(() => {
    const p = parseRule(DEFAULT_CODE)
    return p.ok ? p.rule : null
  })
  const [codeErr, setCodeErr] = useState<RuleErr | null>(null)
  const [sandboxOpen, setSandboxOpen] = useState(() => readStore('lab-sandbox') === 'open')
  const [opts, setOpts] = useState<Options>({ charges: true, tax: true })
  const [cmd, setCmd] = useState('')
  const [msg, setMsg] = useState('')
  const [tour, setTour] = useState<number>(-1)
  const [book, setBook] = useState<StarBook>(readBook)
  const [attempts, setAttempts] = useState<Record<string, { n: number; fails: number; best: number | null }>>({})
  const [replayKey, setReplayKey] = useState(0)
  // The lab opens on a demo rule; stars only count once the visitor has picked a rule of their own.
  const [touched, setTouched] = useState(false)
  const replay = () => setReplayKey((k) => k + 1)

  const terminal = skin !== 'arena'
  const inGame = terminal || screen === 'game'

  useEffect(() => {
    if (!open || series || failed) return
    fetch('/data/nifty50.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('missing'))))
      .then((d: Series) => setSeries(d))
      .catch(() => setFailed(true))
  }, [open, series, failed])

  // A shared Sandbox link (#rule=...) opens straight into the game with that rule.
  useEffect(() => {
    if (!open) return
    const src = ruleFromHash()
    if (!src) return
    setCode(src)
    const p = parseRule(src)
    if (p.ok) {
      setCodeRule(p.rule)
      setCodeErr(null)
    } else setCodeErr(p.error)
    setMode('code')
    setSandboxOpen(true)
    setTouched(true)
    setScreen('game')
  }, [open])

  // Entering the game: put the race at day one (paused), and run the coach strip once.
  useEffect(() => {
    if (!open || !series || !inGame) return
    replay()
    if (readStore('lab-tour') !== 'done') setTour(0)
  }, [open, series, inGame])

  useEffect(() => {
    if (open && series && terminal) cmdRef.current?.focus()
  }, [open, series, terminal])

  const level = LEVELS.find((l) => l.id === levelId) ?? LEVELS[0]
  const useCode = mode === 'code' && codeRule !== null
  const sig: SigFn = useMemo(() => (useCode && codeRule ? codeRule.signals : presetSig(rule)), [useCode, codeRule, rule])
  const ruleName = useCode && codeRule ? 'your code' : ruleLabel(rule)
  const describe = useCode && codeRule ? codeRule.describe : describePreset(rule)

  const cmp = useMemo(() => (series ? compareSig(series, level, sig, opts) : null), [series, level, sig, opts])
  const wf = useMemo(() => (series ? waterfall(series, level, sig) : null), [series, level, sig])
  const starsNow = useMemo(() => (series ? starsFor(series, level, sig) : null), [series, level, sig])
  const win = useMemo(() => (series ? windowsSig(series, sig) : null), [series, sig])
  const levelSig = useMemo(() => (cmp ? sig(cmp.prices) : []), [cmp, sig])

  const n = cmp ? cmp.dates.length : 0
  const rp = useReplay(n, replayKey)
  const finished = rp.progress >= n - 1
  const at = Math.min(rp.progress, Math.max(n - 1, 0))

  useEffect(() => {
    if (!cmp) return
    setAttempts((a) => {
      const prev = a[levelId] ?? { n: 0, fails: 0, best: null }
      return {
        ...a,
        [levelId]: {
          n: prev.n + 1,
          fails: prev.fails + (cmp.beat ? 0 : 1),
          best: prev.best === null ? cmp.excess : Math.max(prev.best, cmp.excess),
        },
      }
    })
    // Count one attempt each time the result changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cmp])

  // Stars are awarded once the race has been run to the end, so the result is not spoiled.
  useEffect(() => {
    if (!finished || !starsNow || !inGame || replayKey === 0 || !touched) return
    const prev = book[levelId] ?? [false, false, false]
    const fresh = starsNow.map((s, i) => s && !prev[i])
    if (!fresh.some(Boolean)) return
    const next: StarBook = { ...book, [levelId]: prev.map((s, i) => s || starsNow[i]) as Stars }
    setBook(next)
    writeStore('lab-stars', JSON.stringify(next))
    const nums = fresh.flatMap((f, i) => (f ? [i + 1] : []))
    const top = nums[nums.length - 1] - 1
    setMsg(`${nums.length > 1 ? `Stars ${nums.slice(0, -1).join(', ')} and ${nums[nums.length - 1]}` : `Star ${nums[0]}`} on the ${level.label}: you ${STAR_TEXT[top]}.`)
  }, [finished, starsNow, levelId, book, level.label, inGame, replayKey, touched])

  const finishTour = () => {
    setTour(-1)
    writeStore('lab-tour', 'done')
  }

  const setSkinAndSave = (s: Skin) => {
    setSkin(s)
    writeStore('lab-theme', s)
    if (s === 'arena' && screen !== 'game') setScreen('map')
  }

  const pickLevel = (id: LevelId) => {
    setLevelId(id)
    replay()
  }

  const pickRule = (r: Rule) => {
    setTouched(true)
    setMode('preset')
    setRule({ ...r })
    replay()
  }

  const slide = (r: Rule) => {
    setTouched(true)
    setRule(r)
  }

  const editCode = (src: string) => {
    setTouched(true)
    setCode(src)
    const p = parseRule(src)
    if (p.ok) {
      setCodeRule(p.rule)
      setCodeErr(null)
    } else setCodeErr(p.error)
  }

  const openSandbox = () => {
    setSandboxOpen(true)
    writeStore('lab-sandbox', 'open')
    setTouched(true)
    setMode('code')
    setScreen('game')
    setTab('play')
  }

  const shareUrl = (withRule: boolean) => {
    const base = `${window.location.origin}${window.location.pathname}`
    return withRule && codeRule ? `${base}#rule=${encodeURIComponent(codeRule.source)}` : base
  }

  const copy = (text: string, ok: string) => {
    const done = () => setMsg(ok)
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => setMsg(text))
    else setMsg(text)
  }

  const shareResult = () => {
    if (!cmp) return
    const who = useCode && codeRule ? `My rule (${codeRule.source})` : ruleLabel(rule)
    const verb = cmp.beat ? 'beat' : 'lost to'
    copy(`${who} ${verb} buy-and-hold in the ${level.label} by ${inr(Math.abs(cmp.excess))} after charges and tax. ${shareUrl(useCode)}`, 'Copied the result to your clipboard.')
  }

  const exec = (raw: string) => {
    const trimmed = raw.trim()
    const parts = trimmed.toUpperCase().split(/\s+/).filter(Boolean)
    if (!parts.length) {
      setMsg('Results refresh as soon as a rule or period changes. Type HELP for commands.')
      return
    }
    const [c, a, b] = parts
    if (c === 'SMA') {
      const f = parseInt(a, 10)
      const s = parseInt(b, 10)
      if (Number.isFinite(f) && Number.isFinite(s) && f >= 2 && f < s && s <= 400) {
        pickRule({ kind: 'sma', fast: f, slow: s, lookback: rule.lookback })
        setMsg(`OK  rule set to SMA ${f}/${s}`)
      } else setMsg('ERR  usage: SMA <fast> <slow>, with 2 <= fast < slow <= 400. Example: SMA 20 100')
    } else if (c === 'MOM') {
      const k = parseInt(a, 10)
      if (Number.isFinite(k) && k >= 5 && k <= 500) {
        pickRule({ ...rule, kind: 'mom', lookback: k })
        setMsg(`OK  rule set to MOM ${k}`)
      } else setMsg('ERR  usage: MOM <days>, 5 to 500. Example: MOM 120')
    } else if (c === 'RULE') {
      const src = trimmed.slice(4).trim()
      const p = parseRule(src)
      if (p.ok) {
        setCode(src)
        setCodeRule(p.rule)
        setCodeErr(null)
        setSandboxOpen(true)
        writeStore('lab-sandbox', 'open')
        setTouched(true)
        setMode('code')
        replay()
        setMsg(`OK  ${p.rule.describe}`)
      } else setMsg(`ERR  ${p.error.message} (character ${p.error.pos + 1} of the rule)`)
    } else if (c === 'PERIOD') {
      const l = LEVELS.find((x) => x.short === a || x.id.toUpperCase() === a)
      if (l) {
        pickLevel(l.id)
        setMsg(`OK  period set to ${l.label}`)
      } else setMsg('ERR  usage: PERIOD CRASH | BULL | SIDE | FULL')
    } else if (c === 'TAB') {
      const t = TABS.find((x) => x.id.toUpperCase() === a)
      if (t) {
        setTab(t.id)
        setMsg(`OK  ${t.label}`)
      } else setMsg('ERR  usage: TAB PLAY | INSPECT | PROVE')
    } else if (c === 'REPLAY') {
      setTab('play')
      replay()
      setMsg('OK  replaying')
    } else if (c === 'COSTS' || c === 'TAX') {
      if (a === 'ON' || a === 'OFF') {
        setOpts((o) => ({ ...o, [c === 'COSTS' ? 'charges' : 'tax']: a === 'ON' }))
        setMsg(`OK  ${c.toLowerCase()} ${a.toLowerCase()}`)
      } else setMsg(`ERR  usage: ${c} ON | OFF`)
    } else if (c === 'THEME') {
      if (a === 'PS' || a === 'WT' || a === 'ARENA') {
        setSkinAndSave(a.toLowerCase() as Skin)
        setMsg(`OK  theme ${a === 'PS' ? 'PowerShell' : a === 'WT' ? 'Windows Terminal' : 'Arena'}`)
      } else setMsg('ERR  usage: THEME PS | WT | ARENA')
    } else if (c === 'HELP') {
      setMsg(HELP)
    } else if (c === 'TOUR') {
      setTour(0)
      setMsg('OK  tour restarted')
    } else if (c === 'RESET') {
      setMode('preset')
      setRule(DEFAULT_RULE)
      setLevelId('crash')
      setOpts({ charges: true, tax: true })
      replay()
      setMsg('OK  reset to the starting setup')
    } else if (c === 'EXIT' || c === 'QUIT') {
      onClose()
    } else {
      const guess = COMMANDS.find((k) => k.startsWith(c.slice(0, 2)))
      setMsg(`ERR  unknown command "${trimmed}".${guess ? ` Did you mean ${guess}?` : ''} Type HELP.`)
    }
  }

  // Keyboard: Esc closes; 1 2 3 switch tabs; Space, arrows, Home and End drive the replay. The single
  // keys never fire while focus is in a text field, a slider or on a button.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      const t = e.target as HTMLElement | null
      if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) || t.isContentEditable)) return
      if (!inGame || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '1' || e.key === '2' || e.key === '3') {
        setTab(TABS[Number(e.key) - 1].id)
      } else if (tab === 'play' && n > 1) {
        if (e.key === ' ') {
          e.preventDefault()
          rp.toggle()
        } else if (e.key === 'ArrowRight') {
          e.preventDefault()
          rp.step(MONTH)
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault()
          rp.step(-MONTH)
        } else if (e.key === 'End') {
          e.preventDefault()
          rp.finish()
        } else if (e.key === 'Home') {
          e.preventDefault()
          rp.scrub(0)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, inGame, tab, n, at, rp])

  if (!open) return null
  const day = terminal ? fmtDate : fmtDay

  const typed = cmd.trim().toUpperCase()
  const suggestions = typed ? COMMANDS.filter((k) => k.startsWith(typed) && k !== typed).slice(0, 5) : []
  const spot: Spot = tour === 0 ? 'rule' : tour === 1 ? 'race' : tour === 2 ? 'score' : null
  const att = attempts[levelId]
  const total = starCount(book)
  const sandboxOn = sandboxOpen || total >= 3

  let hint = ''
  if (cmp && win && !cmp.beat && att && att.fails >= 2) {
    if (win.winPre - win.winNet > 0.15) {
      hint = `Before charges and tax this rule beats the Couch Potato in ${pct(win.winPre, 0)} of 3-year windows. After them, ${pct(win.winNet, 0)}. Tax is doing the damage.`
    } else if (!useCode && rule.kind === 'sma' && rule.slow < 100) {
      hint = 'Faster rules trade more, and every sale is billed. Try a slower one.'
    } else {
      hint = 'Buy-and-hold is hard to beat in a market that mostly rises. The crash period is where stepping aside can pay.'
    }
  }

  const coach = [
    terminal
      ? 'Pick a rule. Click a family and drag its sliders, or type SMA 20 100 in the command line.'
      : 'Pick a rule. Choose a family, then drag its sliders or click a preset.',
    'Move through the race when you are ready: press Play, or step forward a month at a time. Your line runs against the Couch Potato, who never sells. Each ▼ is a sale, billed for charges and tax.',
    'Read the scoreboard. Winning after charges and tax is star two. Inspect and Prove (keys 2 and 3) show why.',
  ]

  const presetOn = (p: Rule) =>
    mode === 'preset' && p.kind === rule.kind && (p.kind === 'sma' ? p.fast === rule.fast && p.slow === rule.slow : p.lookback === rule.lookback)

  const scoreboard = cmp && (
    <section className={`t-panel lab-score${spot === 'score' ? ' is-spot' : ''}`} aria-labelledby="score-h">
      <h3 id="score-h">SCOREBOARD · {level.label.toUpperCase()}</h3>
      <div className="score-row">
        <div className="score-side">
          <span className="score-name">You</span>
          <span className="score-sub">{useCode && codeRule ? <code>{codeRule.source}</code> : ruleLabel(rule)}</span>
          <span className="score-val t-c-rule">{lakh(finished ? cmp.strategy.finalValue : cmp.strategy.equity[at])}</span>
        </div>
        <div className="score-side">
          <span className="score-name">Couch Potato</span>
          <span className="score-sub">buys on day one, never sells</span>
          <span className="score-val">{lakh(finished ? cmp.hold.finalValue : cmp.hold.equity[at])}</span>
        </div>
      </div>
      {finished ? (
        <>
          <p className={`score-result ${cmp.beat ? 't-c-green' : 't-c-red'}`}>
            {cmp.beat ? '▲ won by ' : '▼ lost by '}
            {inr(Math.abs(cmp.excess))}
            <span className="t-c-dim">
              {' '}
              {opts.charges && opts.tax ? 'after charges and tax' : opts.charges ? 'after charges, tax off' : opts.tax ? 'after tax, charges off' : 'with charges and tax off'}
            </span>
          </p>
          <p className="score-detail">
            You paid {inr(cmp.s.charges)} in charges and {inr(cmp.s.tax)} in tax over {cmp.s.trades} round trip{cmp.s.trades === 1 ? '' : 's'}. The
            Couch Potato paid {inr(cmp.h.charges)} and {inr(cmp.h.tax)}.
          </p>
        </>
      ) : (
        <p className="score-result t-c-dim">
          {day(cmp.dates[at])}, values before tax.{' '}
          {rp.playing ? 'Space pauses.' : at === 0 ? 'The race waits for you: press Play or step forward a month.' : 'Paused. Play or step on when you are ready.'}
        </p>
      )}
      {hint && finished && <p className="t-hint">Hint: {hint}</p>}
      {finished && !touched && <p className="score-detail">This is the demo rule. Stars count once you pick a rule of your own.</p>}
      <div className="score-foot">
        <StarRow stars={book[levelId]} />
        <span className="t-c-dim">
          attempts {att?.n ?? 0}
          {finished && att?.best != null ? ` · best ${att.best >= 0 ? '+' : '-'}${inr(Math.abs(att.best))}` : ''}
        </span>
        <button type="button" className="lab-link" onClick={shareResult} disabled={!finished}>
          Copy result
        </button>
      </div>
      {!terminal && msg && (
        <p className="lab-msg" aria-live="polite">
          {msg}
        </p>
      )}
    </section>
  )

  const rulePanel = (
    <section className={`t-panel lab-rule${spot === 'rule' ? ' is-spot' : ''}`} aria-labelledby="rule-h">
      <h3 id="rule-h">YOUR RULE</h3>
      <div className="fams" role="radiogroup" aria-label="Rule family">
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'preset' && rule.kind === 'sma'}
          className={`fam${mode === 'preset' && rule.kind === 'sma' ? ' is-on' : ''}`}
          onClick={() => pickRule(rule.kind === 'sma' ? rule : DEFAULT_RULE)}
        >
          <span className="fam-name">Trend follower</span>
          <span className="fam-tech">SMA crossover</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'preset' && rule.kind === 'mom'}
          className={`fam${mode === 'preset' && rule.kind === 'mom' ? ' is-on' : ''}`}
          onClick={() => pickRule(rule.kind === 'mom' ? rule : PRESETS[4].rule)}
        >
          <span className="fam-name">Momentum</span>
          <span className="fam-tech">MOM lookback</span>
        </button>
        {sandboxOn && (
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'code'}
            className={`fam${mode === 'code' ? ' is-on' : ''}`}
            onClick={() => {
              setTouched(true)
              setMode('code')
              replay()
            }}
          >
            <span className="fam-name">Sandbox</span>
            <span className="fam-tech">rule as code</span>
          </button>
        )}
      </div>

      {mode === 'code' ? (
        <RuleEditor
          value={code}
          onChange={editCode}
          error={codeErr}
          running={codeRule?.source ?? ''}
          describe={codeRule?.describe ?? ''}
          onShare={() => copy(shareUrl(true), 'Copied a link that opens the Sandbox with this rule.')}
        />
      ) : (
        <>
          <p className="rule-sentence">
            <span className="rule-tech">{ruleLabel(rule)}</span> {describe}
          </p>
          {rule.kind === 'sma' ? (
            <div className="t-sliders">
              <label>
                <span>fast {rule.fast}d</span>
                <input
                  type="range"
                  min={5}
                  max={100}
                  value={rule.fast}
                  onChange={(e) => slide({ ...rule, fast: Math.min(Number(e.target.value), rule.slow - 1) })}
                />
              </label>
              <label>
                <span>slow {rule.slow}d</span>
                <input
                  type="range"
                  min={20}
                  max={300}
                  value={rule.slow}
                  onChange={(e) => slide({ ...rule, slow: Math.max(Number(e.target.value), rule.fast + 1) })}
                />
              </label>
            </div>
          ) : (
            <div className="t-sliders">
              <label>
                <span>lookback {rule.lookback}d</span>
                <input type="range" min={20} max={300} value={rule.lookback} onChange={(e) => slide({ ...rule, lookback: Number(e.target.value) })} />
              </label>
            </div>
          )}
          <div className="t-chips" aria-label="Presets">
            {PRESETS.filter((p) => p.rule.kind === rule.kind).map((p) => (
              <button key={p.label} type="button" className={presetOn(p.rule) ? 'is-on' : ''} onClick={() => pickRule(p.rule)}>
                {p.label}
              </button>
            ))}
          </div>
        </>
      )}
      {cmp && <InOutStrip sig={levelSig} />}
      <div className="t-toggles">
        <button type="button" aria-pressed={opts.charges} onClick={() => setOpts({ ...opts, charges: !opts.charges })}>
          [{opts.charges ? 'x' : ' '}] charges
        </button>
        <button type="button" aria-pressed={opts.tax} onClick={() => setOpts({ ...opts, tax: !opts.tax })}>
          [{opts.tax ? 'x' : ' '}] tax
        </button>
        <span className="t-c-dim">stars always count both</span>
      </div>
    </section>
  )

  const periodPanel = (
    <section className="t-panel t-period" aria-labelledby="period-h">
      <h3 id="period-h">PERIOD</h3>
      <ul>
        {LEVELS.map((l) => (
          <li key={l.id}>
            <button type="button" className={l.id === levelId ? 'is-on' : ''} aria-pressed={l.id === levelId} onClick={() => pickLevel(l.id)}>
              <span className="period-top">
                <span>{l.label}</span>
                <StarRow stars={book[l.id]} />
              </span>
              <small>{l.blurb}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )

  const play = cmp && wf && (
    <div className="t-grid lab-play">
      {scoreboard}
      {rulePanel}
      {periodPanel}
      <section className={`t-panel lab-race${spot === 'race' ? ' is-spot' : ''}`} aria-labelledby="race-h">
        <h3 id="race-h">
          THE RACE · start {lakh(START_CAPITAL)} · {day(cmp.dates[0])} to {day(cmp.dates[n - 1])}
        </h3>
        <RaceChart cmp={cmp} progress={at} playing={rp.playing} waiting={at === 0 && !rp.playing} ruleName={ruleName} onScrub={rp.scrub} />
        <div className="race-ctl">
          <button type="button" className="race-play" onClick={rp.toggle}>
            {rp.playing ? 'Pause' : finished ? 'Play again' : at === 0 ? 'Play' : 'Resume'}
          </button>
          <button type="button" onClick={() => rp.step(-MONTH)} disabled={at === 0}>
            − 1 month
          </button>
          <button type="button" onClick={() => rp.step(MONTH)} disabled={finished}>
            + 1 month
          </button>
          <button type="button" onClick={replay}>
            Restart
          </button>
          <button type="button" onClick={rp.finish} disabled={finished}>
            Skip to end
          </button>
          <span className="t-c-dim">Space play/pause · ← → one month · End skip</span>
        </div>
      </section>
      <section className="t-panel lab-wf" aria-labelledby="wf-h">
        <h3 id="wf-h">WHERE THE MONEY WENT</h3>
        {finished ? (
          <WaterfallBars w={wf} />
        ) : (
          <p className="t-note">Reach the end of the race to see what charges and tax took from your result.</p>
        )}
      </section>
    </div>
  )

  const inspect = cmp && (
    <div className="t-grid lab-inspect">
      <section className="t-panel t-perf" aria-labelledby="perf-h">
        <h3 id="perf-h">PERFORMANCE</h3>
        <table>
          <thead>
            <tr>
              <th />
              <th>{useCode ? 'YOUR CODE' : ruleLabel(rule)}</th>
              <th>COUCH POTATO</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td title="Value after charges and tax, fully sold on the last day">Final value</td>
              <td>{lakh(cmp.s.finalValue)}</td>
              <td>{lakh(cmp.h.finalValue)}</td>
            </tr>
            <tr>
              <td title="Compound annual growth rate of the final value">CAGR</td>
              <td>{signed(cmp.s.cagr)}</td>
              <td>{signed(cmp.h.cagr)}</td>
            </tr>
            <tr>
              <td title="Annualised standard deviation of daily returns">Volatility</td>
              <td>{pct(cmp.s.vol)}</td>
              <td>{pct(cmp.h.vol)}</td>
            </tr>
            <tr>
              <td title="Excess return over a 6.5% risk-free rate per unit of volatility">Sharpe</td>
              <td>{cmp.s.sharpe.toFixed(2)}</td>
              <td>{cmp.h.sharpe.toFixed(2)}</td>
            </tr>
            <tr>
              <td title="Largest fall from a peak">Max drawdown</td>
              <td>{pct(cmp.s.maxDrawdown)}</td>
              <td>{pct(cmp.h.maxDrawdown)}</td>
            </tr>
            <tr>
              <td>Round trips</td>
              <td>{cmp.s.trades}</td>
              <td>{cmp.h.trades}</td>
            </tr>
            <tr>
              <td>Charges</td>
              <td>{inr(cmp.s.charges)}</td>
              <td>{inr(cmp.h.charges)}</td>
            </tr>
            <tr>
              <td>Tax</td>
              <td>{inr(cmp.s.tax)}</td>
              <td>{inr(cmp.h.tax)}</td>
            </tr>
          </tbody>
        </table>
        <p className="t-note">
          Sharpe: return above a 6.5% risk-free rate per unit of volatility. Max drawdown: the largest fall from a peak.
        </p>
      </section>
      <section className="t-panel t-dd" aria-labelledby="dd-h">
        <h3 id="dd-h">DRAWDOWN</h3>
        <DrawdownChart cmp={cmp} />
        <p className="t-note">
          <span className="t-c-red">── you</span> <span className="t-c-dim">┄┄ Couch Potato</span> · how far each was below its own peak
        </p>
      </section>
      <section className="t-panel t-blotter" aria-labelledby="blot-h">
        <h3 id="blot-h">TRADE BLOTTER</h3>
        <div className="t-scroll">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Side</th>
                <th>NAV</th>
                <th>P&amp;L net</th>
                <th>Tax</th>
              </tr>
            </thead>
            <tbody>
              {cmp.strategy.trades.map((t, i) => (
                <tr key={i}>
                  <td>{day(t.date)}</td>
                  <td className={t.side === 'BUY' ? 't-c-green' : 't-c-red'}>
                    {t.side === 'BUY' ? '▲ BUY' : '▼ SELL'}
                    {t.term ? ` ${t.term}` : ''}
                  </td>
                  <td>{t.price.toFixed(2)}</td>
                  <td className={t.pnl === null ? '' : t.pnl >= 0 ? 't-c-green' : 't-c-red'}>{t.pnl === null ? '' : inr(t.pnl)}</td>
                  <td>{t.side === 'SELL' ? inr(t.tax) : ''}</td>
                </tr>
              ))}
              {cmp.strategy.trades.length === 0 && (
                <tr>
                  <td colSpan={5}>No trades in this period for this rule.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="t-note">ST and LT: short-term and long-term capital gains, by holding period.</p>
      </section>
    </div>
  )

  const prove = win && series && (
    <div className="t-grid lab-prove">
      <section className="t-panel t-win" aria-labelledby="win-h">
        <h3 id="win-h">WAS THAT LUCK?</h3>
        <p>
          The same rule, run on {win.count} other {win.years}-year windows from {day(series.from)} to {day(series.to)}, each against its
          own Couch Potato. Windows start a month apart, so they overlap and are not independent samples.
        </p>
        <Histogram win={win} />
        <p className="t-note">
          Your rule finishes ahead in <b className="t-c-yellow">{pct(win.winPre, 0)}</b> of windows before charges and tax, and{' '}
          <b className="t-c-yellow">{pct(win.winNet, 0)}</b> after. Median result {signed(win.medianExcess)} of starting capital. Bars right of the
          line are windows you won.
        </p>
      </section>
      <section className="t-panel lab-assume" aria-labelledby="as-h">
        <h3 id="as-h">HOW THE NUMBERS ARE MADE</h3>
        <ul>
          <li>
            Real daily NAVs of a Nifty 50 index fund ({series.source}), {day(series.from)} to {day(series.to)}.
          </li>
          <li>Long-only, all in or all out. A signal at one close is filled at the next close, so a rule never sees tomorrow.</li>
          <li>Start with {inr(START_CAPITAL)}. Cash earns nothing while out of the market.</li>
          <li>Each trade costs ₹20 plus 0.13%, modelled as an index ETF.</li>
          <li>
            Tax follows the law on the sale date: short-term 15% and long-term 10% above ₹1L until 22 Jul 2024, then 20% and 12.5% above
            ₹1.25L. Long-term gains exempt before 1 Apr 2018; holdings from before 1 Feb 2018 grandfathered at the 31 Jan 2018 value; 3% to 4%
            cess. Surcharge and loss set-off are not modelled, so losses give no relief.
          </li>
          <li>Sharpe uses a 6.5% risk-free rate.</li>
          <li>
            The engine is checked by <code>npm run test:quant</code>: hand-worked tax examples, a second independent implementation compared over
            400 random runs, and invariants such as &ldquo;costs only reduce value&rdquo;. Sandbox rules are checked by{' '}
            <code>npm run test:rules</code>, which proves <code>sma(20) &gt; sma(100)</code> trades exactly like the SMA preset.
          </li>
        </ul>
        <p className="t-note">Past data, not advice.</p>
      </section>
    </div>
  )

  return (
    <div className="term-backdrop" data-overlay="lab" role="dialog" aria-modal="true" aria-label="Paper Hands">
      <div className={`term term--${skin}`}>
        {terminal ? (
          <header className="t-bar">
            <span className="t-title">PAPER HANDS</span>
            <span className="t-sub">
              {series ? `${series.name} · ${series.source} · ${day(series.from)} to ${day(series.to)}` : 'loading market data...'}
            </span>
            <span className="t-keys">
              <button type="button" onClick={() => exec('HELP')}>HELP</button>
              <button type="button" onClick={() => setTour(0)}>TOUR</button>
              <button type="button" onClick={() => setSkinAndSave(skin === 'ps' ? 'wt' : 'ps')}>
                THEME {skin === 'ps' ? 'PS' : 'WT'}
              </button>
              <button type="button" onClick={() => setSkinAndSave('arena')}>ARENA VIEW</button>
              <button type="button" onClick={onClose}>ESC EXIT</button>
            </span>
          </header>
        ) : (
          <header className="lab-bar">
            <span className="lab-title">Paper Hands</span>
            {screen === 'game' && (
              <button type="button" className="lab-link" onClick={() => setScreen('map')}>
                Levels
              </button>
            )}
            <span className="lab-spacer" />
            <span className="lab-total">
              <span aria-hidden="true">★</span> {total} of {LEVELS.length * 3}
            </span>
            {screen === 'game' && (
              <button type="button" className="lab-link" onClick={() => setTour(0)}>
                Tour
              </button>
            )}
            <button type="button" className="lab-link" onClick={() => setSkinAndSave('ps')}>
              Pro view
            </button>
            <button type="button" className="lab-close" onClick={onClose} aria-label="Close Paper Hands">
              Esc
            </button>
          </header>
        )}

        {failed && <p className="t-error">The market data file could not be loaded. Close Paper Hands and try again.</p>}
        {!series && !failed && <p className="t-loading">Loading 13 years of daily NAVs...</p>}

        {series && !terminal && screen === 'intro' && (
          <Intro
            series={series}
            onDone={() => {
              writeStore('lab-intro', 'done')
              setScreen('map')
            }}
          />
        )}
        {series && !terminal && screen === 'map' && (
          <LevelMap
            series={series}
            book={book}
            sandboxOpen={sandboxOpen}
            onPick={(id) => {
              setLevelId(id)
              if (mode === 'code' && !sandboxOpen && total < 3) setMode('preset')
              setTab('play')
              setScreen('game')
              replay()
            }}
            onSandbox={openSandbox}
          />
        )}

        {series && cmp && inGame && (
          <>
            {terminal && (
              <>
                <form
                  className="t-cmd"
                  onSubmit={(e) => {
                    e.preventDefault()
                    exec(cmd)
                    setCmd('')
                  }}
                >
                  <label htmlFor="t-input" className="t-prompt">
                    {skin === 'ps' ? 'PS C:\\lab>' : 'lab>'}
                  </label>
                  <input
                    id="t-input"
                    ref={cmdRef}
                    value={cmd}
                    onChange={(e) => setCmd(e.target.value)}
                    placeholder="SMA 20 100   RULE ret(120) > 0   or click anything below"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </form>
                <div className="t-msg" aria-live="polite">
                  {suggestions.length > 0 ? (
                    suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          exec(s)
                          setCmd('')
                        }}
                      >
                        {s}
                      </button>
                    ))
                  ) : (
                    <span>{msg || 'Goal: beat the Couch Potato (buy-and-hold) after charges and tax. Type HELP for commands.'}</span>
                  )}
                </div>
              </>
            )}

            <div className="lab-tabs" role="tablist" aria-label="Views">
              {TABS.map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls={`panel-${t.id}`}
                  className={tab === t.id ? 'is-on' : ''}
                  onClick={() => setTab(t.id)}
                >
                  <span className="tab-key">{i + 1}</span> {t.label}
                </button>
              ))}
            </div>

            <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
              {tab === 'play' && play}
              {tab === 'inspect' && inspect}
              {tab === 'prove' && prove}
            </div>

            <footer className="t-foot">
              Past data, not advice. Real daily NAVs of a Nifty 50 index fund ({series.source}), ₹20 plus 0.13% per trade, tax by the law on the
              sale date. Every assumption is listed under Prove.
            </footer>
          </>
        )}

        {tour >= 0 && series && inGame && (
          <div className="t-coach" role="status">
            <span>
              {tour + 1} / 3 &nbsp; {coach[tour]}
            </span>
            <span className="t-coach-keys">
              <button type="button" onClick={() => (tour >= 2 ? finishTour() : setTour(tour + 1))}>
                {tour >= 2 ? 'Done' : 'Next'}
              </button>
              <button type="button" onClick={finishTour}>
                Skip
              </button>
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
