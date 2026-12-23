import type { Item, LogEntry } from './recall/db'

export interface Snapshot {
  items: Item[]
  logs: LogEntry[]
}

let backend: Promise<{ up: boolean; githubToken: boolean }> | null = null

/** Detects the embedded backend once. Under plain `vite` (no server) /api returns HTML, so we check for JSON. */
export function backendStatus(): Promise<{ up: boolean; githubToken: boolean }> {
  backend ??= fetch('/api/health')
    .then(async (r) => {
      if (!r.ok || !r.headers.get('content-type')?.includes('json')) return { up: false, githubToken: false }
      const j = (await r.json()) as { githubToken?: boolean }
      return { up: true, githubToken: Boolean(j.githubToken) }
    })
    .catch(() => ({ up: false, githubToken: false }))
  return backend
}

export async function pushSnapshot(code: string, snap: Snapshot): Promise<void> {
  const res = await fetch(`/api/sync/${code}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snap) })
  if (!res.ok) throw new Error(`Sync upload failed (${res.status})`)
}

export async function pullSnapshot(code: string): Promise<Snapshot> {
  const res = await fetch(`/api/sync/${code}`)
  if (res.status === 404) throw new Error('No snapshot exists for this sync code yet. Push from your other device first.')
  if (!res.ok) throw new Error(`Sync download failed (${res.status})`)
  return (await res.json()) as Snapshot
}
