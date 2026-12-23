import type { Item, LogEntry } from '../recall/db'

const day = (at: number): string => new Date(at).toDateString()

export function Stats({ items, logs }: { items: Item[]; logs: LogEntry[] }) {
  const now = new Date()
  const started = items.filter((i) => i.card)
  const due = started.filter((i) => i.card && i.card.due <= now).length
  const reviews = logs.filter((l) => !l.override)
  const days = Array.from({ length: 7 }, (_, k) => {
    const d = new Date(Date.now() - (6 - k) * 86_400_000)
    const rows = reviews.filter((l) => day(l.at) === d.toDateString())
    const good = rows.reduce((n, l) => n + Number(l.correct ?? 0), 0)
    const all = rows.reduce((n, l) => n + Number(l.correct ?? 0) + Number(l.wrong ?? 0) + Number(l.hints ?? 0), 0)
    return { label: d.toLocaleDateString(undefined, { weekday: 'short' }), count: rows.length, acc: all ? Math.round((100 * good) / all) : null }
  })
  const max = Math.max(1, ...days.map((d) => d.count))
  const week = days.reduce((n, d) => n + d.count, 0)
  const weekAcc = reviews.filter((l) => Date.now() - l.at < 7 * 86_400_000)
  const good = weekAcc.reduce((n, l) => n + Number(l.correct ?? 0), 0)
  const all = weekAcc.reduce((n, l) => n + Number(l.correct ?? 0) + Number(l.wrong ?? 0) + Number(l.hints ?? 0), 0)
  return (
    <div className="stack">
      <div className="grid4">
        <div className="card stat"><b>{items.length}</b><span>snippets</span></div>
        <div className="card stat"><b>{started.length}</b><span>learning</span></div>
        <div className="card stat"><b>{due}</b><span>due now</span></div>
        <div className="card stat"><b>{all ? Math.round((100 * good) / all) : '—'}{all ? '%' : ''}</b><span>recall accuracy, 7 days</span></div>
      </div>
      <div className="card">
        <h3>Reviews, last 7 days · {week}</h3>
        <div className="bars">
          {days.map((d) => (
            <div key={d.label} className="bar">
              <div className="fill" style={{ height: `${(d.count / max) * 100}%` }} title={d.acc === null ? 'no reviews' : `${d.acc}% accuracy`} />
              <span className="muted small">{d.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
