import { useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { signInWithGoogle, signInWithMagicLink, signOut, supabase } from '../lib/supabase'

interface Props {
  session: Session | null
  syncMsg: string
  onSyncNow: () => Promise<void>
}

export function Account({ session, syncMsg, onSyncNow }: Props) {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  if (!supabase) return null

  async function run(fn: () => Promise<void>, okText?: string) {
    setBusy(true)
    setStatus('')
    try {
      await fn()
      if (okText) setStatus(okText)
    } catch (e) {
      setStatus('⚠ ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card stack">
      <div className="row between">
        <h2>Cloud Account</h2>
        {session && <span className="chip">Signed in</span>}
      </div>

      {session ? (
        <>
          <p className="muted">
            Signed in as <strong>{session.user.email}</strong>. Your FSRS cards, review logs, and snippets sync automatically to Postgres.
          </p>
          <div className="row">
            <button className="btn primary" disabled={busy} onClick={() => void run(onSyncNow)}>
              Sync now
            </button>
            <button className="btn" disabled={busy} onClick={() => void run(signOut, 'Signed out.')}>
              Sign out
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">
            Sign in to sync your typing progress across devices. Your local IndexedDB history merges automatically on first sign-in.
          </p>
          <div>
            <button className="btn primary" disabled={busy} onClick={() => void run(signInWithGoogle)}>
              Continue with Google
            </button>
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              if (email.trim()) void run(() => signInWithMagicLink(email.trim()), 'Check your inbox for your magic sign-in link!')
            }}
          >
            <input
            className="input grow"
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <button className="btn" type="submit" disabled={busy}>
              Email Magic Link
            </button>
          </form>
        </>
      )}

      {(status || syncMsg) && <div className="muted small">{status || syncMsg}</div>}
    </div>
  )
}
