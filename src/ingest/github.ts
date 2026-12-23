import { extract, langOf } from './extract'
import type { Snippet, Source } from '../snippets'
import { backendStatus } from '../api'

const ALLOW = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'Unlicense']
const SKIP = /(^|\/)(test|tests|__tests__|dist|build|vendor|node_modules|docs?)\/|\.min\.js$|\.d\.ts$/
const API = 'https://api.github.com'

interface RepoMeta {
  default_branch: string
  license: { spdx_id: string } | null
}
interface TreeEntry {
  path: string
  type: string
  size?: number
}

// Through the embedded backend when present (optional token => 5000 req/h); direct to GitHub otherwise.
async function gh(path: string, accept = 'application/vnd.github+json'): Promise<Response> {
  const viaProxy = (await backendStatus()).up
  const res = await fetch(viaProxy ? `/api/gh${path}` : `${API}${path}`, { headers: { Accept: accept } })
  if (res.status === 403 || res.status === 429) {
    throw new Error('GitHub rate limit reached (set GITHUB_TOKEN on the backend for 5000/hour). Try again later.')
  }
  if (res.status === 404) throw new Error('Repository not found (or it is private).')
  if (!res.ok) throw new Error(`GitHub error ${res.status}`)
  return res
}

function shuffle<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

async function rawText(repo: string, sha: string, path: string, cap = 60000): Promise<string> {
  const res = await fetch(`https://raw.githubusercontent.com/${repo}/${sha}/${path}`)
  if (!res.ok) throw new Error(`raw ${res.status}`)
  return (await res.text()).slice(0, cap)
}

export async function importRepo(url: string, maxFiles = 20, maxSnippets = 40): Promise<Snippet[]> {
  const m = /github\.com\/([^/\s]+)\/([^/#?\s]+)/.exec(url)
  if (!m) throw new Error('Paste a github.com/owner/repo URL')
  const repo = `${m[1]}/${m[2].replace(/\.git$/, '')}`

  // 1. license gate + default branch (one call)
  const meta = (await (await gh(`/repos/${repo}`)).json()) as RepoMeta
  const spdx = meta.license?.spdx_id ?? 'none'
  if (!ALLOW.includes(spdx)) throw new Error(`License "${spdx}" is not on the permissive allowlist (MIT, Apache-2.0, BSD, ISC, 0BSD, Unlicense).`)

  // 2. pin a commit, then list files. api.github.com and raw.githubusercontent.com are CORS-open;
  //    the tarball host (codeload) is not, so the browser can't use it.
  const sha = (await (await gh(`/repos/${repo}/commits/${meta.default_branch}`, 'application/vnd.github.sha')).text()).trim()
  const tree = (await (await gh(`/repos/${repo}/git/trees/${sha}?recursive=1`)).json()) as { tree: TreeEntry[] }
  const blobs = tree.tree.filter((e) => e.type === 'blob')

  // 3. attribution artifacts (MIT/Apache require preserving them)
  const licenseFile = blobs.find((e) => /^(LICENSE|LICENCE|COPYING)(\.\w+)?$/i.test(e.path))
  const noticeFile = blobs.find((e) => /^NOTICE(\.\w+)?$/i.test(e.path))
  const licenseText = licenseFile ? await rawText(repo, sha, licenseFile.path, 4096).catch(() => '') : ''
  const noticeText = noticeFile ? await rawText(repo, sha, noticeFile.path, 4096).catch(() => '') : ''
  const copyright = licenseText.split('\n').find((l) => /copyright/i.test(l))?.trim()

  // 4. random candidate files, fetched individually (no whole-repo download)
  const candidates = shuffle(blobs.filter((e) => langOf(e.path) && !SKIP.test(e.path) && (e.size ?? 0) < 60000)).slice(0, maxFiles)
  if (!candidates.length) throw new Error('No supported source files found in this repo.')

  const out: Snippet[] = []
  const settled = await Promise.allSettled(candidates.map((c) => rawText(repo, sha, c.path)))
  for (let i = 0; i < candidates.length && out.length < maxSnippets; i++) {
    const r = settled[i]
    const lang = langOf(candidates[i].path)
    if (r.status !== 'fulfilled' || !lang) continue
    const source: Source = { repo, sha: sha.slice(0, 7), path: candidates[i].path, license: spdx, copyright, notice: noticeText.slice(0, 600) || undefined }
    out.push(...(await extract(r.value, lang, source, 3)))
  }
  if (!out.length) throw new Error('No snippets passed the quality filter in this repo.')
  return out.slice(0, maxSnippets)
}
