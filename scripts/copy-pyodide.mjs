// Self-host the Pyodide runtime (no CDN dependency, works offline). Runs on `npm install`.
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const from = join(root, 'node_modules', 'pyodide')
const to = join(root, 'public', 'pyodide')
if (!existsSync(from)) {
  console.warn('[fluency] pyodide not installed yet; skipping copy')
  process.exit(0)
}
mkdirSync(to, { recursive: true })
for (const f of ['pyodide.js', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
  cpSync(join(from, f), join(to, f))
}
console.log('[fluency] Pyodide runtime copied to public/pyodide')
