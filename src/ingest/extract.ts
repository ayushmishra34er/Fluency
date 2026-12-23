import Parser from 'web-tree-sitter'
import type { Lang, Snippet, Source } from '../snippets'

type SyntaxNode = Parser.SyntaxNode

interface LangConfig {
  ext: string[]
  fn: string[]
  branch: string[]
  calls: string[]
  comprehensions: string[]
  literals: string[]
}

// Adding a language = one grammar .wasm in /public + one entry here.
export const LANGS: Record<Lang, LangConfig> = {
  python: {
    ext: ['py'],
    fn: ['function_definition'],
    branch: ['if_statement', 'for_statement', 'while_statement', 'match_statement', 'conditional_expression', 'try_statement'],
    calls: ['call'],
    comprehensions: ['list_comprehension', 'dictionary_comprehension', 'set_comprehension', 'generator_expression'],
    literals: ['integer', 'float', 'string', 'true', 'false', 'none'],
  },
  javascript: {
    ext: ['js', 'mjs', 'jsx'],
    fn: ['function_declaration', 'method_definition', 'arrow_function'],
    branch: ['if_statement', 'for_statement', 'for_in_statement', 'while_statement', 'switch_statement', 'ternary_expression', 'try_statement'],
    calls: ['call_expression'],
    comprehensions: [],
    literals: ['number', 'string', 'template_string', 'true', 'false', 'null'],
  },
  c: {
    ext: ['c', 'h'],
    fn: ['function_definition'],
    branch: ['if_statement', 'for_statement', 'while_statement', 'do_statement', 'switch_statement', 'conditional_expression'],
    calls: ['call_expression'],
    comprehensions: [],
    literals: ['number_literal', 'string_literal', 'char_literal'],
  },
}

export function langOf(path: string): Lang | undefined {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return (Object.keys(LANGS) as Lang[]).find((l) => LANGS[l].ext.includes(ext))
}

export function fnv1a(text: string): string {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  }
  return (h >>> 0).toString(16)
}

// ---- parser lifecycle: one cached Parser per language, every tree freed ----
const BASE: string =
  (globalThis as { __WASM_BASE__?: string }).__WASM_BASE__ ?? import.meta.env?.BASE_URL ?? '/'

let runtime: Promise<void> | null = null
const parsers = new Map<Lang, Promise<Parser>>()

function getParser(lang: Lang): Promise<Parser> {
  let pending = parsers.get(lang)
  if (!pending) {
    runtime ??= Parser.init({ locateFile: () => BASE + 'tree-sitter.wasm' })
    pending = runtime.then(async () => {
      const parser = new Parser()
      parser.setLanguage(await Parser.Language.load(`${BASE}tree-sitter-${lang}.wasm`))
      return parser
    })
    parsers.set(lang, pending)
    // A transient fetch failure must not poison the cache forever.
    pending.catch(() => {
      parsers.delete(lang)
      runtime = null
    })
  }
  return pending
}

/** Parses, runs fn synchronously, then ALWAYS frees the WASM tree. Nodes must not escape fn. */
export async function withTree<T>(code: string, lang: Lang, fn: (root: SyntaxNode) => T): Promise<T> {
  const parser = await getParser(lang)
  const tree = parser.parse(code)
  try {
    return fn(tree.rootNode)
  } finally {
    tree.delete()
  }
}

// ---- AST helpers ----
function leaves(node: SyntaxNode, out: SyntaxNode[] = []): SyntaxNode[] {
  if (node.childCount === 0) {
    out.push(node)
    return out
  }
  for (const child of node.children) leaves(child, out)
  return out
}

function hasAncestor(node: SyntaxNode, types: Set<string>): boolean {
  for (let a = node.parent; a; a = a.parent) {
    if (types.has(a.type)) return true
  }
  return false
}

function branchDepth(node: SyntaxNode, branch: Set<string>): number {
  let deepest = 0
  for (const child of node.namedChildren) deepest = Math.max(deepest, branchDepth(child, branch))
  return deepest + (branch.has(node.type) ? 1 : 0)
}

function nameOf(fn: SyntaxNode, lang: Lang): string {
  if (fn.type === 'arrow_function') return fn.parent?.childForFieldName('name')?.text ?? 'arrow'
  if (lang === 'c') return fn.childForFieldName('declarator')?.descendantsOfType('identifier')[0]?.text ?? 'function'
  return fn.childForFieldName('name')?.text ?? 'snippet'
}

const expandTabs = (s: string): string => s.replace(/\t/g, '  ')

function dedent(text: string, linePrefix: string): string {
  const lines = text.split('\n').map((l) => expandTabs(l).replace(/\s+$/, ''))
  if (lines.length < 2) return lines[0] ?? ''
  const firstIndent = expandTabs(linePrefix.match(/^\s*/)?.[0] ?? '').length
  const indents = lines.slice(1).filter((l) => l.trim()).map((l) => l.length - l.trimStart().length)
  const cut = Math.min(firstIndent, ...indents)
  return [lines[0], ...lines.slice(1).map((l) => l.slice(Math.min(cut, l.length - l.trimStart().length)))].join('\n')
}

export async function extract(rawCode: string, lang: Lang, source: Source, max = 12): Promise<Snippet[]> {
  const code = rawCode.replace(/\r\n?/g, '\n')
  const sourceLines = code.split('\n')
  const cfg = LANGS[lang]
  const fnTypes = new Set(cfg.fn)
  const branchTypes = new Set(cfg.branch)

  return withTree(code, lang, (root) => {
    const out: Snippet[] = []
    const seen = new Set<string>()

    for (const fn of root.descendantsOfType(cfg.fn)) {
      if (out.length >= max) break
      if (hasAncestor(fn, fnTypes)) continue

      // `const f = () => {}`: take the whole declaration so the name is part of the snippet.
      const decl = fn.type === 'arrow_function' && fn.parent?.type === 'variable_declarator' && fn.parent.parent ? fn.parent.parent : fn
      const prefix = (sourceLines[decl.startPosition.row] ?? '').slice(0, decl.startPosition.column)
      const text = dedent(decl.text, prefix)
      const lines = text.split('\n').filter((l) => l.trim())

      if (lines.length < 5 || lines.length > 25) continue
      if (text.length < 80 || text.length > 700) continue
      if (Math.max(...lines.map((l) => l.length)) > 96) continue

      // Comment share by LINES SPANNED, so a long JSDoc block can't slip through.
      const commentLines = decl
        .descendantsOfType('comment')
        .reduce((n, c) => n + (c.endPosition.row - c.startPosition.row + 1), 0)
      if (commentLines / (decl.endPosition.row - decl.startPosition.row + 1) > 0.3) continue

      const leafCount = leaves(decl).filter((l) => l.type !== 'comment').length
      if (decl.descendantsOfType(cfg.literals).length / Math.max(1, leafCount) > 0.4) continue // lookup tables

      if (branchDepth(decl, branchTypes) > 4) continue
      const substance =
        decl.descendantsOfType(cfg.branch).length +
        decl.descendantsOfType(cfg.comprehensions).length +
        (decl.descendantsOfType(cfg.calls).length >= 2 ? 1 : 0)
      if (substance === 0) continue

      if (seen.has(text)) continue
      seen.add(text)
      out.push({
        id: `${source.repo ?? 'local'}:${source.path}:${fnv1a(text)}`,
        lang,
        title: `${nameOf(fn, lang)} — ${source.path.split('/').pop() ?? source.path}`,
        code: text,
        source,
      })
    }
    return out
  })
}
