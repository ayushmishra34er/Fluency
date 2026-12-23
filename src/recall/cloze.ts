import { withTree } from '../ingest/extract'
import type { Lang } from '../snippets'

const OPERATORS = /^(\?\?=?|=>|->|===?|!==?|<=|>=|&&|\|\||\+=|-=|\*\*|\+\+|--|\+|-|\*|\/|%|<|>|&|\.\.\.|:=)$/
const SENTINELS = new Set(['true', 'false', 'null', 'undefined', 'none'])
const WORDLIKE = /[A-Za-z0-9_]/

function rng(seed: string): () => number {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h += 0x6d2b79f5
    let t = Math.imul(h ^ (h >>> 15), 1 | h)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface ClozeResult {
  /** [start, end) in UTF-16 code units, exactly what tree-sitter reports and what JS strings index by. */
  masks: [number, number][]
  ratio: number
}

/**
 * Masks load-bearing tokens (keywords, operators, called functions/methods, semantic sentinels).
 * Arbitrary numeric/string literals are never masked: they can't be inferred from context.
 * Difficulty ramps with repetitions: ~20% on the first review up to 35% from the third.
 */
export async function cloze(code: string, lang: Lang, seed: string, reps = 0): Promise<ClozeResult> {
  const text = code.replace(/\r\n?/g, '\n')
  const target = Math.min(0.35, 0.2 + 0.075 * reps)

  return withTree(text, lang, (root) => {
    let total = 0
    const candidates: [number, number][] = []

    const walk = (n: Parser_Node): void => {
      if (n.type === 'comment') return
      if (n.childCount > 0) {
        for (const child of n.children) walk(child)
        return
      }
      if (!n.text.trim()) return
      if (WORDLIKE.test(n.text) || OPERATORS.test(n.type)) total++

      const parent = n.parent
      const keyword = !n.isNamed() && (/^[a-z]+$/.test(n.type) || OPERATORS.test(n.type))
      const method =
        (n.type === 'property_identifier' && parent?.type === 'member_expression') ||
        (n.type === 'identifier' && parent?.type === 'attribute' && parent.lastNamedChild?.startIndex === n.startIndex && parent.parent?.type === 'call')
      const callee =
        n.type === 'identifier' && (parent?.type === 'call' || parent?.type === 'call_expression') && parent.firstNamedChild?.startIndex === n.startIndex
      if (keyword || method || callee || SENTINELS.has(n.type)) candidates.push([n.startIndex, n.endIndex])
    }
    walk(root)

    const r = rng(seed)
    const pool = [...candidates]
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1))
      ;[pool[i], pool[j]] = [pool[j], pool[i]]
    }
    const k = Math.min(pool.length, Math.max(1, Math.round(total * target)))
    return { masks: pool.slice(0, k).sort((a, b) => a[0] - b[0]), ratio: total ? k / total : 0 }
  })
}

type Parser_Node = import('web-tree-sitter').SyntaxNode
