// Embedded backend: serves the built app, proxies GitHub (with an optional token), and stores sync snapshots.
import express from 'express'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.PORT ?? 8787)
const HOST = process.env.HOST ?? '127.0.0.1'
const TOKEN = process.env.GITHUB_TOKEN || ''
const DATA_DIR = process.env.DATA_DIR ?? join(root, 'data')
const DIST = join(root, 'dist')

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '6mb' }))
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
  next()
})

app.get('/api/health', (_req, res) => res.json({ ok: true, githubToken: Boolean(TOKEN) }))

// ---- GitHub proxy: read-only, allowlisted paths, 60 s cache to spare the rate limit ----
const GH_ALLOWED = /^\/repos\/[\w.-]+\/[\w.-]+(\/(commits|git\/trees)\/[\w./-]+)?$/
const cache = new Map()
app.use('/api/gh', async (req, res) => {
  if (req.method !== 'GET') return res.sendStatus(405)
  if (!GH_ALLOWED.test(req.path)) return res.status(403).json({ error: 'path not allowed' })
  const key = req.url + '|' + (req.get('accept') ?? '')
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < 60_000) return res.status(hit.status).type(hit.type).send(hit.body)
  try {
    const upstream = await fetch('https://api.github.com' + req.url, {
      headers: {
        Accept: req.get('accept') ?? 'application/vnd.github+json',
        'User-Agent': 'fluency-app',
        ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      },
    })
    const body = await upstream.text()
    const type = upstream.headers.get('content-type') ?? 'application/json'
    if (upstream.ok) cache.set(key, { at: Date.now(), status: upstream.status, type, body })
    res.status(upstream.status).type(type).send(body)
  } catch {
    res.status(502).json({ error: 'GitHub unreachable' })
  }
})

// ---- Progress sync: one JSON snapshot per random sync code (a bearer secret, not real auth) ----
const CODE = /^[a-z0-9]{24,48}$/
const hits = new Map()
const limited = (ip) => {
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  hits.set(ip, recent)
  return recent.length > 30
}
const fileFor = (code) => join(DATA_DIR, 'sync', `${code}.json`)

app.put('/api/sync/:code', async (req, res) => {
  if (!CODE.test(req.params.code)) return res.status(400).json({ error: 'bad code' })
  if (limited(req.ip)) return res.status(429).json({ error: 'slow down' })
  const { items, logs } = req.body ?? {}
  if (!Array.isArray(items) || !Array.isArray(logs)) return res.status(400).json({ error: 'bad snapshot' })
  await mkdir(join(DATA_DIR, 'sync'), { recursive: true })
  const file = fileFor(req.params.code)
  await writeFile(file + '.tmp', JSON.stringify({ updatedAt: Date.now(), items, logs }))
  await rename(file + '.tmp', file) // atomic replace
  res.json({ ok: true, items: items.length, logs: logs.length })
})

app.get('/api/sync/:code', async (req, res) => {
  if (!CODE.test(req.params.code)) return res.status(400).json({ error: 'bad code' })
  if (limited(req.ip)) return res.status(429).json({ error: 'slow down' })
  try {
    res.type('json').send(await readFile(fileFor(req.params.code), 'utf8'))
  } catch {
    res.status(404).json({ error: 'no snapshot for this code' })
  }
})

// ---- static app (production) ----
if (existsSync(DIST)) {
  app.use(express.static(DIST))
  app.use((_req, res) => res.sendFile(join(DIST, 'index.html')))
}

app.listen(PORT, HOST, () => console.log(`Fluency API on http://${HOST}:${PORT}${existsSync(DIST) ? ' (serving built app)' : ''}`))
