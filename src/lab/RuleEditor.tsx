// The Sandbox editor: one line of rule code, coloured by the tokenizer, with autocomplete and an
// error that points at the character. The last valid rule keeps running while the user types.
import { useRef, useState } from 'react'
import { RULE_FUNCTIONS, RULE_LIMITS, tokenize, type RuleErr } from '../ruleLang'

export const EXAMPLES = [
  'sma(20) > sma(100)',
  'ret(120) > 0',
  'price > high(250) * 0.9 and sma(50) > sma(200)',
  'price > ema(50) and ret(20) > -5%',
]

export function RuleEditor({
  value,
  onChange,
  error,
  running,
  describe,
  onShare,
}: {
  value: string
  onChange: (v: string) => void
  error: RuleErr | null
  running: string
  describe: string
  onShare: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const hlRef = useRef<HTMLDivElement>(null)
  const [caret, setCaret] = useState(value.length)

  const before = value.slice(0, caret)
  const word = /[a-z]+$/i.exec(before)?.[0] ?? ''
  const suggestions = word ? RULE_FUNCTIONS.filter((f) => f.name.startsWith(word.toLowerCase()) && f.name !== word.toLowerCase()) : []

  const accept = (name: string) => {
    const insert = name === 'price' ? name : `${name}(`
    const next = value.slice(0, caret - word.length) + insert + value.slice(caret)
    const at = caret - word.length + insert.length
    onChange(next)
    setCaret(at)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(at, at)
    })
  }

  const errLo = error ? error.pos : -1
  const errHi = error ? error.pos + Math.max(error.length, 1) : -1
  const tokens = tokenize(value)

  return (
    <div className="sbx">
      <div className={`code-wrap${error ? ' has-err' : ''}`}>
        <div className="code-hl" ref={hlRef} aria-hidden="true">
          {tokens.map((t, i) => {
            const bad = error && t.pos < errHi && t.pos + t.text.length > errLo
            return (
              <span key={i} className={`tok-${t.type}${bad ? ' tok-bad' : ''}`}>
                {t.text}
              </span>
            )
          })}
          {error && errLo >= value.length && <span className="tok-bad"> </span>}
        </div>
        <input
          ref={inputRef}
          className="code-input"
          value={value}
          maxLength={RULE_LIMITS.maxLength}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          aria-label="Your rule, as code"
          aria-invalid={!!error}
          aria-describedby="sbx-status"
          onChange={(e) => {
            onChange(e.target.value)
            setCaret(e.target.selectionStart ?? e.target.value.length)
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onScroll={(e) => {
            if (hlRef.current) hlRef.current.scrollLeft = e.currentTarget.scrollLeft
          }}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && suggestions.length) {
              e.preventDefault()
              accept(suggestions[0].name)
            }
          }}
        />
      </div>
      <div className="sbx-suggest">
        {suggestions.map((f) => (
          <button key={f.name} type="button" onClick={() => accept(f.name)} title={f.help}>
            {f.sig}
          </button>
        ))}
      </div>
      <p id="sbx-status" className="sbx-status" aria-live="polite">
        {error ? (
          <>
            <span className="t-c-red">
              {error.message} (character {error.pos + 1})
            </span>
            <span className="t-c-dim"> Still running: {running}</span>
          </>
        ) : (
          <span>{describe}</span>
        )}
      </p>
      <div className="sbx-foot">
        <span className="t-c-dim">try</span>
        {EXAMPLES.map((ex) => (
          <button key={ex} type="button" onClick={() => onChange(ex)}>
            {ex}
          </button>
        ))}
        <button type="button" className="sbx-share" onClick={onShare}>
          Copy link to this rule
        </button>
      </div>
      <p className="t-note">
        Functions: {RULE_FUNCTIONS.map((f) => f.sig).join(', ')}. Operators + − * / &gt; &lt; &gt;= &lt;= and or not. Days from{' '}
        {RULE_LIMITS.minN} to {RULE_LIMITS.maxN}; up to {RULE_LIMITS.maxCalls} indicators and {RULE_LIMITS.maxLength} characters. Before an
        indicator has enough days, the rule stays in cash.
      </p>
    </div>
  )
}
