import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createHighlighterCore, type HighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import type { Lang, Snippet } from './snippets'

export interface Stats {
  ms: number
  typed: number
  correct: number
  wrong: number
  hints: number
  msPerChar: number
  typoCost: number
  symbols: Record<string, { hit: number; miss: number }>
}

interface Cell {
  ch: string
  color: string
  line: number
  col: number
  indent: boolean
  /** UTF-16 offset into the code string, the same unit tree-sitter uses. */
  u16: number
}

interface Live {
  idx: number
  start: number
  last: number
  compEnd: number
  typed: number
  correct: number
  bad: number
  hints: number
  streak: number
  cost: number
  cw: number
  lh: number
  composing: boolean
  done: boolean
  symbols: Record<string, { hit: number; miss: number }>
}

const HINT_MS = 4000

let highlighter: Promise<HighlighterCore> | null = null
function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= createHighlighterCore({
    themes: [import('shiki/themes/github-dark.mjs')],
    langs: [import('shiki/langs/python.mjs'), import('shiki/langs/javascript.mjs'), import('shiki/langs/c.mjs')],
    engine: createJavaScriptRegexEngine(),
  }).catch((err: unknown) => {
    highlighter = null
    throw err
  })
  return highlighter
}

async function toCells(code: string, lang: Lang): Promise<Cell[]> {
  const h = await getHighlighter()
  const { tokens } = h.codeToTokens(code, { lang, theme: 'github-dark' })
  const cells: Cell[] = []
  let offset = 0
  tokens.forEach((line, lineNo) => {
    let col = 0
    let leading = true
    for (const token of line) {
      for (const ch of token.content) {
        const blank = ch === ' ' || ch === '\t'
        cells.push({ ch, color: token.color ?? '#c9d1d9', line: lineNo, col, indent: leading && blank, u16: offset })
        offset += ch.length // 2 for astral characters
        if (!blank) leading = false
        col++
      }
    }
    if (lineNo < tokens.length - 1) {
      cells.push({ ch: '\n', color: '#484f58', line: lineNo, col, indent: false, u16: offset })
      offset += 1
    }
  })
  return cells
}

function buildMask(cells: Cell[], masks: [number, number][]): boolean[] {
  return cells.map((c) => masks.some(([s, e]) => c.u16 >= s && c.u16 < e))
}

const View = memo(function View({ cells, mask }: { cells: Cell[]; mask: boolean[] | null }) {
  return (
    <>
      {cells.map((c, i) => (
        <span key={i} data-i={i} data-state="untyped" data-mask={mask?.[i] ? 1 : undefined} style={{ color: c.color }}>
          {c.ch === '\n' ? '↵\n' : c.ch}
        </span>
      ))}
    </>
  )
})

interface Props {
  snippet: Snippet
  /** Present => Stage 2 (cloze recall). Absent => Stage 1 (guided typing). */
  masks?: [number, number][]
  onDone: (stats: Stats) => void
}

export function TypingEngine({ snippet, masks, onDone }: Props) {
  const [cells, setCells] = useState<Cell[] | null>(null)
  const [focused, setFocused] = useState(true)
  const code = useMemo(() => snippet.code.replace(/\r\n?/g, '\n'), [snippet.code])
  const mask = useMemo(() => (cells && masks ? buildMask(cells, masks) : null), [cells, masks])
  const cs: Cell[] = cells ?? []

  const box = useRef<HTMLPreElement>(null)
  const caret = useRef<HTMLDivElement>(null)
  const ta = useRef<HTMLTextAreaElement>(null)
  const hud = useRef<HTMLDivElement>(null)
  const probe = useRef<HTMLSpanElement>(null)
  const spans = useRef<HTMLElement[]>([])
  const timers = useRef<number[]>([])
  const focusedRef = useRef(true)
  const doneRef = useRef(onDone)
  doneRef.current = onDone
  const live = useRef<Live>({
    idx: 0, start: 0, last: 0, compEnd: 0, typed: 0, correct: 0, bad: 0, hints: 0,
    streak: 0, cost: 0, cw: 9, lh: 22, composing: false, done: false, symbols: {},
  })

  useEffect(() => {
    let alive = true
    void toCells(code, snippet.lang).then((c) => {
      if (alive) setCells(c)
    })
    return () => {
      alive = false
    }
  }, [code, snippet.lang])

  const setState = (i: number, value: string): void => {
    const el = spans.current[i]
    if (el) el.dataset.state = value
  }
  const setHud = (text: string): void => {
    if (hud.current) hud.current.textContent = text
  }
  const later = (fn: () => void, ms: number): void => {
    timers.current.push(window.setTimeout(fn, ms))
  }
  const accuracy = (): number => {
    const x = live.current
    return x.typed ? Math.round((100 * x.correct) / x.typed) : 100
  }

  function measure(): void {
    const rect = probe.current?.getBoundingClientRect()
    if (!rect || !rect.width) return
    live.current.cw = rect.width / 10
    live.current.lh = rect.height
  }

  function place(): void {
    const x = live.current
    const last = cs.length - 1
    const c = cs[Math.min(x.idx, last)]
    if (!c) return
    const col = x.idx > last ? c.col + 1 : c.col // caret sits after the final character at the end
    const transform = `translate3d(${col * x.cw}px,${c.line * x.lh}px,0)`
    if (caret.current) caret.current.style.transform = transform
    if (ta.current) ta.current.style.transform = transform // keep the IME popup at the caret
  }

  function advance(): void {
    const x = live.current
    if (!mask) return
    while (x.idx < cs.length && !mask[x.idx]) {
      setState(x.idx, 'given')
      x.idx++
    }
  }

  function record(symbol: string, ok: boolean): void {
    if (/[A-Za-z0-9\s]/.test(symbol)) return
    const s = (live.current.symbols[symbol] ??= { hit: 0, miss: 0 })
    if (ok) s.hit++
    else s.miss++
  }

  function finish(): void {
    const x = live.current
    if (x.done) return
    x.done = true
    const ms = x.start ? performance.now() - x.start : 0
    const n = mask ? mask.filter(Boolean).length : x.correct
    setHud(`${hud.current?.textContent ?? ''} · done ✓`)
    later(() => {
      doneRef.current({
        ms, typed: x.typed, correct: x.correct, wrong: x.bad, hints: x.hints,
        msPerChar: ms / Math.max(1, n), typoCost: x.cost, symbols: x.symbols,
      })
    }, 700)
  }

  function hint(): void {
    const x = live.current
    if (x.done || !mask || x.idx >= cs.length) return
    setState(x.idx, 'hint')
    x.hints++
    x.idx++
    x.last = performance.now()
    advance()
    place()
    if (x.idx >= cs.length) finish()
  }

  function type(ch: string): void {
    const x = live.current
    if (x.done || x.idx >= cs.length) return
    const now = performance.now()
    x.last = now
    if (x.start === 0) x.start = now // Stage 2 timing starts at the first keystroke, not at mount
    const want = cs[x.idx].ch

    if (mask) {
      x.typed++
      if (ch === want) {
        x.correct++
        record(want, true)
        setState(x.idx, 'correct')
        x.idx++
        advance()
      } else {
        x.bad++
        record(want, false)
        const i = x.idx
        setState(i, 'error')
        later(() => {
          if (spans.current[i]?.dataset.state === 'error') setState(i, 'untyped')
        }, 180)
      }
      place()
      if (x.idx >= cs.length) finish()
      return
    }

    if (x.streak >= 3) return // bounded forced correction
    const ok = ch === want && x.streak === 0
    x.typed++
    if (ok) {
      x.correct++
      setState(x.idx, 'correct')
    } else {
      x.bad++
      x.streak++
      x.cost++ // collateral keystroke typed past an error
      setState(x.idx, 'error')
    }
    record(want, ok)
    x.idx++
    if (ok && ch === '\n') {
      while (x.idx < cs.length && cs[x.idx].indent) {
        setState(x.idx, 'auto') // auto-indent is excluded from WPM and accuracy
        x.idx++
      }
    }
    place()
    if (x.idx >= cs.length && x.streak === 0) finish() // can't finish with uncorrected errors
  }

  function back(): void {
    const x = live.current
    if (mask || x.idx === 0 || x.done) return
    x.cost++ // backspaces spent recovering
    let i = x.idx - 1
    while (i > 0 && spans.current[i]?.dataset.state === 'auto') {
      setState(i, 'untyped') // roll back auto-indent atomically, then the newline before it
      i--
    }
    const state = spans.current[i]?.dataset.state
    if (state === 'correct') x.correct--
    if (state === 'error') x.streak = Math.max(0, x.streak - 1)
    setState(i, 'untyped')
    x.idx = i
    place()
  }

  function tab(): void {
    const x = live.current
    if (mask) {
      hint()
      return
    }
    while (x.idx < cs.length && cs[x.idx].indent && x.streak === 0) {
      setState(x.idx, 'auto')
      x.idx++
    }
    place()
  }

  function tick(): void {
    const x = live.current
    if (x.start === 0 || x.done) return
    const now = performance.now()
    if (mask) {
      if (focusedRef.current && document.hasFocus() && now - x.last > HINT_MS) hint()
      setHud(`recall · ${accuracy()}% acc · ${x.hints} hints`)
      return
    }
    const minutes = Math.max(now - x.start, 500) / 60000 // avoid the first-tick WPM spike
    setHud(`${Math.round(x.correct / 5 / minutes)} WPM · ${accuracy()}% acc · typo cost ${x.cost}`)
  }

  useEffect(() => {
    if (!cells || !box.current) return
    spans.current = Array.from(box.current.querySelectorAll<HTMLElement>('[data-i]')) // cached once; never queried per keystroke
    measure()
    advance()
    place()
    if (mask && live.current.idx >= cells.length) finish() // nothing to recall
    ta.current?.focus()
    const observer = new ResizeObserver(() => {
      measure()
      place()
    })
    observer.observe(box.current)
    void document.fonts.ready.then(() => {
      measure()
      place()
    })
    const interval = window.setInterval(tick, 250)
    const pending = timers.current
    return () => {
      observer.disconnect()
      window.clearInterval(interval)
      pending.forEach((t) => window.clearTimeout(t))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cells, mask])

  if (!cells) return <div>Loading highlighter…</div>

  return (
    <div onClick={() => ta.current?.focus()}>
      <style>{`
        pre[data-mode="guided"] [data-state="untyped"] { opacity: .45; }
        [data-state="error"] { background: #f8514966; border-radius: 2px; }
        [data-mask] { display: inline-block; user-select: none; }
        [data-mask][data-state="untyped"] { filter: blur(5px); background: #30363d; border-radius: 2px; }
        [data-mask][data-state="correct"] { background: #23863633; }
        [data-state="hint"] { background: #d2992244; }
      `}</style>
      <div ref={hud} style={{ font: '14px ui-monospace', marginBottom: 8, opacity: 0.8 }}>
        {mask ? 'Stage 2 · recall the blurred tokens (Tab = hint)' : 'Stage 1 · type it'} — {snippet.title}
      </div>
      <div style={{ position: 'relative', background: '#161b22', padding: 16, borderRadius: 8, overflow: 'auto' }}>
        <span ref={probe} style={{ position: 'absolute', visibility: 'hidden', font: '16px/22px ui-monospace,monospace' }}>
          {'x'.repeat(10)}
        </span>
        <div
          ref={caret}
          style={{ position: 'absolute', top: 16, left: 16, width: 2, height: 22, background: '#58a6ff', transition: 'transform 60ms ease-out', willChange: 'transform' }}
        />
        <pre ref={box} data-mode={mask ? 'cloze' : 'guided'} style={{ margin: 0, font: '16px/22px ui-monospace,monospace', fontVariantLigatures: 'none', tabSize: 2 }}>
          <View cells={cells} mask={mask} />
        </pre>
        <textarea
          ref={ta}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          style={{ position: 'absolute', top: 16, left: 16, opacity: 0, width: 1, height: 22, border: 0, padding: 0, resize: 'none' }}
          onFocus={() => {
            focusedRef.current = true
            setFocused(true)
            live.current.last = performance.now()
          }}
          onBlur={() => {
            focusedRef.current = false
            setFocused(false)
          }}
          onPaste={(e) => e.preventDefault()}
          onCompositionStart={() => {
            live.current.composing = true
          }}
          onCompositionEnd={(e) => {
            live.current.composing = false
            live.current.compEnd = performance.now()
            for (const ch of e.data ?? '') type(ch)
            e.currentTarget.value = ''
          }}
          onInput={(e) => {
            const t = e.currentTarget
            const x = live.current
            if (x.composing || performance.now() - x.compEnd < 20) {
              t.value = '' // Safari fires input after compositionend: already handled there
              return
            }
            for (const ch of t.value) type(ch)
            t.value = ''
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Tab') {
              e.preventDefault()
              tab()
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (performance.now() - live.current.compEnd > 30) type('\n') // ignore Safari's phantom Enter
            } else if (e.key === 'Backspace') {
              e.preventDefault()
              back()
            }
          }}
        />
        {!focused && (
          <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: '#0d1117cc', font: '14px system-ui' }}>
            Click to focus
          </div>
        )}
      </div>
    </div>
  )
}
