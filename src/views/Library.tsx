import { useRef, useState } from 'react'
import { LANGS, fnv1a } from '../ingest/extract'
import type { Lang, Snippet } from '../snippets'
import type { Item } from '../recall/db'

interface Props {
  items: Item[]
  msg: string
  onRepo: (url: string) => void
  onFiles: (files: FileList | null) => void
  onPaste: (code: string, lang: Lang, pathName: string) => void
  onDelete: (id: string) => void
  onPractice: () => void
}

const status = (i: Item): string => (!i.card ? 'New' : i.card.due <= new Date() ? 'Due' : `Due ${i.card.due.toLocaleDateString()}`)
export const sourceLabel = (s: Snippet): string => (s.source?.repo ? `${s.source.repo} · ${s.source.path}` : s.source?.path ?? 'built-in')

export function Library({ items, msg, onRepo, onFiles, onPaste, onDelete, onPractice }: Props) {
  const [url, setUrl] = useState('')
  const [paste, setPaste] = useState('')
  const [lang, setLang] = useState<Lang>('python')
  const file = useRef<HTMLInputElement>(null)
  return (
    <div className="stack">
      <div className="card stack">
        <h3>Add code to learn</h3>
        <div className="row">
          <input className="input grow" placeholder="https://github.com/owner/repo (MIT / Apache-2.0 / BSD / ISC)" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className="btn primary" onClick={() => onRepo(url)}>Import repo</button>
          <button className="btn" onClick={() => file.current?.click()}>Upload files</button>
          <input ref={file} type="file" multiple hidden accept={Object.values(LANGS).flatMap((l) => l.ext).map((e) => '.' + e).join(',')} onChange={(e) => onFiles(e.target.files)} />
        </div>
        <details>
          <summary className="muted small">Paste a function instead</summary>
          <div className="row" style={{ margin: '8px 0' }}>
            <select className="input" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
              {Object.keys(LANGS).map((l) => <option key={l}>{l}</option>)}
            </select>
            <button className="btn" onClick={() => onPaste(paste, lang, `pasted-${fnv1a(paste)}.${LANGS[lang].ext[0]}`)}>Extract</button>
          </div>
          <textarea className="input mono" rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} />
        </details>
        {msg && <div className="small muted">{msg} <button className="link" onClick={onPractice}>Start practicing →</button></div>}
      </div>
      <div className="card">
        <h3>Library · {items.length} snippets</h3>
        <table className="table">
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td><div>{i.snippet.title}</div><div className="muted small">{sourceLabel(i.snippet)} · {i.snippet.source?.license ?? 'built-in'}</div></td>
                <td><span className="chip">{i.snippet.lang}</span>{i.snippet.stage3 && <span className="chip">output</span>}</td>
                <td className="muted small">{status(i)}</td>
                <td><button className="link" onClick={() => onDelete(i.id)}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
