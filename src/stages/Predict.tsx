import { useState } from 'react'
import type { Snippet } from '../snippets'
import { normalizeOutput, runStage3 } from '../sandbox/run'

export type Outcome = 'correct' | 'wrong' | 'skipped'

type View = { kind: 'input' } | { kind: 'running' } | { kind: 'shown'; expected: string; correct: boolean } | { kind: 'error'; message: string }

export function Predict({ snippet, onDone }: { snippet: Snippet; onDone: (o: Outcome) => void }) {
  const [guess, setGuess] = useState('')
  const [view, setView] = useState<View>({ kind: 'input' })

  async function check(): Promise<void> {
    setView({ kind: 'running' })
    try {
      const r = await runStage3(snippet)
      if (!r.ok) setView({ kind: 'error', message: r.error ?? 'The program failed to run' })
      else setView({ kind: 'shown', expected: r.output, correct: normalizeOutput(guess) === normalizeOutput(r.output) })
    } catch (e) {
      setView({ kind: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }

  return (
    <div className="card stack">
      <div className="muted small">Stage 3 · predict the output — {snippet.title}</div>
      <pre className="code">{snippet.code}</pre>
      <div className="muted small">Then this runs:</div>
      <pre className="code harness">{snippet.stage3?.harness}</pre>
      {(view.kind === 'input' || view.kind === 'running') && (
        <>
          <textarea className="input mono" rows={2} placeholder="What does it print?" value={guess} onChange={(e) => setGuess(e.target.value)} autoFocus />
          <div className="row">
            <button className="btn primary" disabled={!guess.trim() || view.kind === 'running'} onClick={() => void check()}>
              {view.kind === 'running' ? 'Running in sandbox…' : 'Run & compare'}
            </button>
            <button className="btn ghost" onClick={() => onDone('skipped')}>Skip</button>
          </div>
        </>
      )}
      {view.kind === 'shown' && (
        <>
          <div className={view.correct ? 'banner good' : 'banner bad'}>{view.correct ? 'Correct' : 'Not quite'}</div>
          <div className="small muted">Actual output</div>
          <pre className="code">{view.expected}</pre>
          <button className="btn primary" autoFocus onClick={() => onDone(view.correct ? 'correct' : 'wrong')}>Continue</button>
        </>
      )}
      {view.kind === 'error' && (
        <>
          <div className="banner warn">Couldn’t run this one: {view.message}</div>
          <button className="btn primary" onClick={() => onDone('skipped')}>Continue without penalty</button>
        </>
      )}
    </div>
  )
}
