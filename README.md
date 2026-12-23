# Fluency

Learn to write code from memory. Fluency turns real functions (your own files, or permissively licensed GitHub repos) into a three-stage drill, then schedules reviews with spaced repetition (FSRS).

1. **Type** it with live syntax highlighting (new cards only).
2. **Recall** it: key tokens are blurred (keywords, operators, called methods) and you type just those.
3. **Predict** the output: the snippet runs in a sandbox and you guess what it prints (JavaScript and Python).

Grading is implicit (accuracy, hints, speed against your own typing baseline, plus the prediction result) and you can override it on the result screen.

## Run it

Requires **Node 20+**.

```bash
npm install        # also copies the Python runtime (Pyodide) into public/pyodide
npm run dev        # API on :8787 + Vite on :5173  ->  open http://localhost:5173
```

Production-style (one process serves the API and the built app):

```bash
npm run serve      # build + start  ->  http://localhost:8787
```

Optional environment variables (see `.env.example`; set them in your shell or hosting dashboard, `.env` is not loaded automatically):

| Variable | Purpose |
|---|---|
| `GITHUB_TOKEN` | Lifts GitHub repo import from 60 to 5000 requests/hour. A token with **no scopes** is enough. |
| `PORT`, `HOST` | Defaults `8787`, `127.0.0.1`. Hosts need `HOST=0.0.0.0`. |
| `DATA_DIR` | Where sync snapshots are stored (default `./data`). Mount a persistent volume here when deploying. |

## Architecture

```
src/                     React 18 + TypeScript (strict)
  TypingEngine.tsx       zero-reconciliation typing surface (refs + dataset, GPU caret, IME-safe)
  ingest/                tree-sitter function extraction + quality filters; GitHub import (Trees + raw)
  recall/                cloze masking, FSRS (ts-fsrs), IndexedDB (items + append-only review log)
  sandbox/               QuickJS-in-WASM (JS) and Pyodide-in-a-Worker (Python), with hard timeouts
  stages/Predict.tsx     Stage 3
  views/                 Library, Stats, Sync
server/index.mjs         Express: static app, GitHub proxy (token, cache, allowlist), sync snapshots
public/py-worker.js      Pyodide worker (killed on timeout)
```

All learning state lives in the browser (IndexedDB). The backend is optional: without it everything works except sync and the higher GitHub rate limit.

## Safety model (read before deploying publicly)

- **Imported repo code is never executed.** Only the curated `stage3.harness` snippets in `src/snippets.ts` run, and only in sandboxes (QuickJS: no DOM/network/Node APIs, 32 MB cap, 1.5 s deadline; Python: separate worker, 4 s kill-switch, fresh namespace per run).
- **Do not add a feature that runs arbitrary imported code on a server.** C has no Stage 3 for this reason.
- The sync code is a bearer secret, not an account system. Fine for a personal/portfolio deployment; add real auth before storing anything sensitive.
- GitHub import only accepts MIT, Apache-2.0, BSD-2/3, ISC, 0BSD, Unlicense, and shows license, commit, copyright line and NOTICE text under every snippet. Pasted/uploaded code stays local.

## Deploy

**Docker** (any host that runs containers): `docker build -t fluency . && docker run -p 8787:8787 -v fluency-data:/app/data -e GITHUB_TOKEN=... fluency`

**Render / Railway / Fly**: one Node web service. Build `npm install && npm run build`, start `npm start`, set `HOST=0.0.0.0`, add a persistent disk at `DATA_DIR` if you want sync to survive redeploys.

## Adding things

- **A language:** copy `tree-sitter-<lang>.wasm` from `node_modules/tree-sitter-wasms/out/` into `public/`, add an entry to `LANGS` in `src/ingest/extract.ts`, add the Shiki grammar in `src/TypingEngine.tsx`.
- **A Stage 3 snippet:** add `stage3: { harness: 'print(my_fn(3))' }` to a snippet in `src/snippets.ts`. The expected output is computed by actually running it, so there is nothing to keep in sync.

## Known limits

- Stage 3 only exists for the built-in curated snippets. Imported snippets get Stages 1 and 2.
- Python's first run downloads and starts a ~14 MB runtime (self-hosted, then cached); it is pre-warmed while you type.
- Grading thresholds are sensible defaults, not fitted to data. Every review is logged (`revlog`) so they can be tuned later.
- Not tested in Safari or on mobile keyboards.

## Third-party licenses

React, Express, Shiki, web-tree-sitter, tree-sitter-wasms, ts-fsrs, quickjs-emscripten: MIT. Pyodide: MPL-2.0. Check each package's license file before redistributing.
