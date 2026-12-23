import type { Snippet } from '../snippets'
import { runJs, type RunResult } from './js'
import { runPython } from './python'

export type { RunResult }

export const supportsStage3 = (s: Snippet): boolean => Boolean(s.stage3) && (s.lang === 'javascript' || s.lang === 'python')

/** Only curated harnesses are ever executed; imported repo code is never run. */
export function runStage3(s: Snippet): Promise<RunResult> {
  const program = `${s.code}\n${s.stage3?.harness ?? ''}`
  return s.lang === 'python' ? runPython(program) : runJs(program)
}

export const normalizeOutput = (s: string): string => s.replace(/\s+/g, '')
