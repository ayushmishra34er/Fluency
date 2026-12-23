import { useState } from 'react'

interface Props {
  backendUp: boolean
  githubToken: boolean
  code: string
  onCode: (c: string) => void
  onPush: () => Promise<string>
  onPull: () => Promise<string>
}

export function Sync({ backendUp, githubToken, code, onCode, onPush, onPull }: Props) {
  const [msg, setMsg] = useState('')
  const act = (f: () => Promise<string>) => () => {
    setMsg('Working…')
    f().then(setMsg).catch((e: unknown) => setMsg('⚠ ' + (e instanceof Error ? e.message : String(e))))
  }
  return (
    <div className="stack">
      <div className="card stack">
        <h3>Backend</h3>
        <div className="row"><span className={backendUp ? 'dot good' : 'dot bad'} /> {backendUp ? 'Connected' : 'Not running — start it with npm run dev'}</div>
        <div className="row"><span className={githubToken ? 'dot good' : 'dot warn'} /> {githubToken ? 'GitHub token set (5000 imports/hour)' : 'No GITHUB_TOKEN (60 GitHub requests/hour)'}</div>
      </div>
      <div className="card stack">
        <h3>Sync between devices</h3>
        <p className="muted small">Your sync code is a private key to your progress snapshot on this server. Anyone with the code can read it, so don’t share it. Push replaces the server copy; pull replaces this device’s progress.</p>
        <input className="input mono" value={code} onChange={(e) => onCode(e.target.value.trim().toLowerCase())} />
        <div className="row">
          <button className="btn primary" disabled={!backendUp} onClick={act(onPush)}>Push this device</button>
          <button className="btn" disabled={!backendUp} onClick={() => window.confirm('Replace progress on this device with the server copy?') && act(onPull)()}>Pull to this device</button>
        </div>
        {msg && <div className="small muted">{msg}</div>}
      </div>
    </div>
  )
}
