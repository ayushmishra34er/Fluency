import type { RunResult } from './js'

type WorkerMsg =
  | { type: 'ready' }
  | { type: 'fatal'; error: string }
  | { type: 'result'; id: number; ok: boolean; output: string; error?: string }

interface Pending {
  resolve: (r: RunResult) => void
  timer: number
}

let worker: Worker | null = null
let ready: Promise<void> | null = null
let seq = 0
const pending = new Map<number, Pending>()

function reset(): void {
  worker?.terminate()
  worker = null
  ready = null
  for (const p of pending.values()) {
    window.clearTimeout(p.timer)
    p.resolve({ ok: false, output: '', error: 'Execution cancelled' })
  }
  pending.clear()
}

function spawn(): Promise<void> {
  const w = new Worker(`${import.meta.env.BASE_URL}py-worker.js`)
  worker = w
  ready = new Promise<void>((resolve, reject) => {
    const loadTimer = window.setTimeout(() => {
      reset()
      reject(new Error('The Python runtime took too long to load'))
    }, 90_000)
    w.onmessage = (e: MessageEvent<WorkerMsg>) => {
      const m = e.data
      if (m.type === 'ready') {
        window.clearTimeout(loadTimer)
        resolve()
      } else if (m.type === 'fatal') {
        window.clearTimeout(loadTimer)
        reset()
        reject(new Error(m.error))
      } else {
        const p = pending.get(m.id)
        if (p) {
          window.clearTimeout(p.timer)
          pending.delete(m.id)
          p.resolve({ ok: m.ok, output: m.output, error: m.error })
        }
      }
    }
    w.onerror = (e) => {
      window.clearTimeout(loadTimer)
      reset()
      reject(new Error(e.message || 'Python worker failed to start'))
    }
  })
  return ready
}

/** Start loading Pyodide in the background (call while the learner is on Stage 1/2). */
export function warmPython(): void {
  if (!worker) void spawn().catch(() => undefined)
}

export async function runPython(code: string, timeoutMs = 4000): Promise<RunResult> {
  await (ready ?? spawn())
  const w = worker
  if (!w) return { ok: false, output: '', error: 'Python runtime unavailable' }
  const id = ++seq
  return new Promise<RunResult>((resolve) => {
    const timer = window.setTimeout(() => {
      pending.delete(id)
      reset() // the only way to stop a runaway loop: kill the worker; the next run cold-starts a new one
      resolve({ ok: false, output: '', error: `Timed out after ${timeoutMs / 1000}s (possible infinite loop)` })
    }, timeoutMs)
    pending.set(id, { resolve, timer })
    w.postMessage({ id, code })
  })
}
