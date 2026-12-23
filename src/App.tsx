import { useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Rating, type Card, type Grade } from "ts-fsrs";
import { SNIPPETS, type Lang, type Snippet } from "./snippets";
import { TypingEngine, type Stats as RunStats } from "./TypingEngine";
import { extract, langOf } from "./ingest/extract";
import { importRepo } from "./ingest/github";
import { cloze } from "./recall/cloze";
import {
  addLog,
  allItems,
  allLogs,
  deleteItem,
  exportAll,
  importAll,
  putItem,
  putItems,
  type Item,
  type LogEntry,
} from "./recall/db";
import { GRADES, LABEL, grade, review } from "./recall/srs";
import { backendStatus, pullSnapshot, pushSnapshot } from "./api";
import {
  downloadCloudSnapshot,
  mergeSnapshots,
  onAuthChange,
  uploadCloudSnapshot,
} from "./lib/supabase";
import { supportsStage3 } from "./sandbox/run";
import { warmPython } from "./sandbox/python";
import { Predict, type Outcome } from "./stages/Predict";
import { Account } from "./views/Account";
import { Library, sourceLabel } from "./views/Library";
import { Stats } from "./views/Stats";
import { Sync } from "./views/Sync";

const NEW_PER_DAY = 5;
const AGAIN_GAP = 4; // a lapsed card returns after three other cards

type Tab = "practice" | "library" | "stats" | "sync";
type Phase = "load" | "type" | "cloze" | "predict" | "result" | "idle";

interface Pending {
  rating: Grade;
  stats: RunStats;
}
interface Result {
  rating: Grade;
  prevCard: Card | null;
  due: Date;
  stats: RunStats;
  prediction?: Outcome;
}

const EMPTY_STATS: RunStats = {
  ms: 0,
  typed: 0,
  correct: 0,
  wrong: 0,
  hints: 0,
  msPerChar: 0,
  typoCost: 0,
  symbols: {},
};
const sameDay = (at: number): boolean =>
  new Date(at).toDateString() === new Date().toDateString();
const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** Never put two cards from the same file (or, when possible, language) back to back. */
function interleave(ids: string[], items: Map<string, Item>): string[] {
  const out: string[] = [];
  const left = [...ids];
  const key = (id: string) => {
    const s = items.get(id)?.snippet;
    return { lang: s?.lang ?? "", path: s?.source?.path ?? s?.id ?? "" };
  };
  while (left.length) {
    const prev = out.length ? key(out[out.length - 1]) : null;
    let k = left.findIndex(
      (id) =>
        !prev || (key(id).path !== prev.path && key(id).lang !== prev.lang),
    );
    if (k < 0) k = left.findIndex((id) => !prev || key(id).path !== prev.path);
    out.push(left.splice(Math.max(0, k), 1)[0]);
  }
  return out;
}

function buildQueue(
  items: Map<string, Item>,
  introducedToday: number,
  prefer: string[] = [],
): string[] {
  const now = new Date();
  const all = [...items.values()];
  const due = all.filter((i) => i.card && i.card.due <= now).map((i) => i.id);
  const fresh = [...new Set([...prefer, ...all.map((i) => i.id)])]
    .filter((id) => !items.get(id)?.card)
    .slice(0, Math.max(0, NEW_PER_DAY - introducedToday));
  return interleave([...due, ...fresh], items);
}

export function App() {
  const [tab, setTab] = useState<Tab>("practice");
  const [items, setItems] = useState<Map<string, Item>>(() => new Map());
  const itemsRef = useRef(items);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [queue, setQueue] = useState<string[]>([]);
  const [pos, setPos] = useState(0);
  const posRef = useRef(0);
  const [phase, setPhase] = useState<Phase>("load");
  const [masks, setMasks] = useState<[number, number][]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [introduced, setIntroduced] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState("");
  const [backend, setBackend] = useState({ up: false, githubToken: false });
  const [syncCode, setSyncCode] = useState<string>(() => {
    const saved = localStorage.getItem("fluency.sync");
    if (saved) return saved;
    const fresh = crypto.randomUUID().replace(/-/g, "");
    localStorage.setItem("fluency.sync", fresh);
    return fresh;
  });
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [cloudMsg, setCloudMsg] = useState("");

  const current = items.get(queue[pos]);
  const snippet = current?.snippet;

  // ---------- cloud sync helpers ----------
  function autoUpload(): void {
    const uid = sessionRef.current?.user.id;
    if (uid) void exportAll().then((snap) => uploadCloudSnapshot(uid, snap));
  }

  async function syncCloud(userId: string): Promise<void> {
    setCloudMsg("Syncing with cloud…");
    try {
      const local = await exportAll();
      const remote = await downloadCloudSnapshot(userId);
      if (remote) {
        const merged = mergeSnapshots(local, remote);
        await importAll(merged.items, merged.logs);
        await uploadCloudSnapshot(userId, merged);
        await loadAll();
        setCloudMsg(
          `Synced ${merged.items.length} snippets and ${merged.logs.length} reviews.`,
        );
      } else {
        await uploadCloudSnapshot(userId, local);
        setCloudMsg(
          `Backed up ${local.items.length} snippets and ${local.logs.length} reviews.`,
        );
      }
    } catch (e) {
      setCloudMsg("⚠ Cloud sync failed: " + errText(e));
    }
  }

  // ---------- persistence helpers ----------
  async function commit(item: Item): Promise<void> {
    itemsRef.current = new Map(itemsRef.current).set(item.id, item); // immutable update
    setItems(itemsRef.current);
    await putItem(item);
  }

  async function loadAll(): Promise<void> {
    const loaded = new Map(
      (await allItems()).map((i): [string, Item] => [i.id, i]),
    );
    const seeds = SNIPPETS.filter((s) => !loaded.has(s.id)).map(
      (s): Item => ({ id: s.id, snippet: s, card: null }),
    );
    await putItems(seeds);
    seeds.forEach((i) => loaded.set(i.id, i));
    const logList = await allLogs();
    const firstSeen = new Map<string, number>();
    for (const l of logList)
      if (!l.override)
        firstSeen.set(l.id, Math.min(firstSeen.get(l.id) ?? Infinity, l.at));
    const today = new Set(
      [...firstSeen].filter(([, at]) => sameDay(at)).map(([id]) => id),
    );
    itemsRef.current = loaded;
    setItems(loaded);
    setLogs(logList);
    setIntroduced(today);
    begin(buildQueue(loaded, today.size), 0);
  }

  useEffect(() => {
    void loadAll();
    void backendStatus().then(setBackend);
    return onAuthChange((s) => {
      const prevId = sessionRef.current?.user.id;
      sessionRef.current = s;
      setSession(s);
      if (s && s.user.id !== prevId) void syncCloud(s.user.id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (snippet && snippet.lang === "python" && supportsStage3(snippet))
      warmPython(); // load Pyodide while the learner types
  }, [snippet]);

  // ---------- session flow: Stage 1 type -> Stage 2 recall -> Stage 3 predict -> grade ----------
  function begin(q: string[], p: number): void {
    setQueue(q);
    setPos(p);
    posRef.current = p;
    setResult(null);
    setPending(null);
    const item = itemsRef.current.get(q[p]);
    if (!item) {
      setPhase("idle");
      return;
    }
    if (item.card) void prepare(item);
    else setPhase("type");
  }

  async function prepare(item: Item): Promise<void> {
    const reps = item.card?.reps ?? 0;
    const c = await cloze(
      item.snippet.code,
      item.snippet.lang,
      `${item.id}:${reps}`,
      reps,
    );
    if (c.masks.length === 0) {
      await afterRecall(item, Rating.Good, EMPTY_STATS); // nothing maskable: don't hang or punish
      return;
    }
    setMasks(c.masks);
    setPhase("cloze");
  }

  async function afterRecall(
    item: Item,
    rating: Grade,
    stats: RunStats,
  ): Promise<void> {
    if (supportsStage3(item.snippet)) {
      setPending({ rating, stats });
      setPhase("predict");
    } else {
      await finishReview(item, rating, stats, item.card);
    }
  }

  async function finishReview(
    item: Item,
    rating: Grade,
    stats: RunStats,
    prevCard: Card | null,
    override = false,
    prediction?: Outcome,
  ): Promise<void> {
    const out = review(prevCard, rating);
    await commit({ ...item, card: out.card });
    const entry: LogEntry = {
      id: item.id,
      rating,
      at: Date.now(),
      override,
      prediction,
      ms: stats.ms,
      hints: stats.hints,
      correct: stats.correct,
      wrong: stats.wrong,
      typoCost: stats.typoCost,
      state: out.log.state,
    };
    await addLog(entry);
    setLogs((l) => [...l, entry]);
    if (!prevCard && !override)
      setIntroduced((prev) => new Set(prev).add(item.id));
    setResult({ rating, prevCard, due: out.card.due, stats, prediction });
    setPhase("result");
    autoUpload();
    if (!override && rating === Rating.Again) {
      setQueue((q) => {
        const copy = [...q];
        copy.splice(
          Math.min(copy.length, posRef.current + AGAIN_GAP),
          0,
          item.id,
        ); // enforced delay, same session
        return copy;
      });
    }
  }

  async function doneType(stats: RunStats): Promise<void> {
    if (!current) return;
    const next = { ...current, baseline: stats.msPerChar };
    await commit(next);
    await prepare(next);
  }

  async function doneCloze(stats: RunStats): Promise<void> {
    if (current)
      await afterRecall(current, grade(stats, current.baseline), stats);
  }

  function donePredict(outcome: Outcome): void {
    if (!current || !pending) return;
    const final = (
      outcome === "wrong"
        ? Math.min(pending.rating, Rating.Hard)
        : pending.rating
    ) as Grade; // a wrong prediction caps the grade at Hard
    void finishReview(
      current,
      final,
      pending.stats,
      current.card,
      false,
      outcome,
    );
  }

  async function overrideGrade(r: Grade): Promise<void> {
    if (!current || !result) return;
    const wasAgain = result.rating === Rating.Again;
    await finishReview(
      current,
      r,
      result.stats,
      result.prevCard,
      true,
      result.prediction,
    );
    setQueue((q) => {
      const copy = [...q];
      const at = copy.indexOf(current.id, posRef.current + 1);
      if (wasAgain && r !== Rating.Again && at >= 0) copy.splice(at, 1);
      if (!wasAgain && r === Rating.Again)
        copy.splice(
          Math.min(copy.length, posRef.current + AGAIN_GAP),
          0,
          current.id,
        );
      return copy;
    });
  }

  // ---------- library ----------
  async function ingest(
    load: () => Promise<Snippet[]>,
    label: string,
  ): Promise<void> {
    setMsg(`${label}…`);
    try {
      const snippets = await load();
      if (!snippets.length)
        throw new Error("No snippets passed the quality filter");
      const fresh = snippets
        .filter((s) => !itemsRef.current.has(s.id))
        .map((s): Item => ({ id: s.id, snippet: s, card: null }));
      await putItems(fresh);
      const merged = new Map(itemsRef.current);
      fresh.forEach((i) => merged.set(i.id, i));
      itemsRef.current = merged;
      setItems(merged);
      const q = buildQueue(
        merged,
        introduced.size,
        snippets.map((s) => s.id),
      );
      setMsg(
        `Added ${fresh.length} new snippets (${snippets.length} found)${q.length === 0 ? ". Daily new-card limit reached, so they unlock tomorrow." : "."}`,
      );
      begin(q, 0);
      autoUpload();
    } catch (e) {
      setMsg("⚠ " + errText(e));
    }
  }

  function onFiles(files: FileList | null): void {
    void ingest(async () => {
      const out: Snippet[] = [];
      for (const f of Array.from(files ?? [])) {
        const lang = langOf(f.name);
        if (lang)
          out.push(
            ...(await extract(
              await f.text(),
              lang,
              { path: f.name, license: "local (private)" },
              6,
            )),
          );
      }
      return out;
    }, "Extracting");
  }

  async function remove(id: string): Promise<void> {
    await deleteItem(id);
    const m = new Map(itemsRef.current);
    m.delete(id);
    itemsRef.current = m;
    setItems(m);
    begin(buildQueue(m, introduced.size), 0);
    autoUpload();
  }

  // ---------- sync ----------
  async function push(): Promise<string> {
    const snap = await exportAll();
    await pushSnapshot(syncCode, snap);
    return `Uploaded ${snap.items.length} snippets and ${snap.logs.length} reviews.`;
  }
  async function pull(): Promise<string> {
    const snap = await pullSnapshot(syncCode);
    await importAll(snap.items, snap.logs);
    await loadAll();
    return `Downloaded ${snap.items.length} snippets and ${snap.logs.length} reviews.`;
  }

  // ---------- render ----------
  const dueCount = [...items.values()].filter(
    (i) => i.card && i.card.due <= new Date(),
  ).length;
  const isNew = Boolean(current && !current.card);
  const steps: { key: Phase; label: string }[] = [
    ...(isNew ? [{ key: "type" as Phase, label: "Type" }] : []),
    { key: "cloze", label: "Recall" },
    ...(snippet && supportsStage3(snippet)
      ? [{ key: "predict" as Phase, label: "Predict" }]
      : []),
  ];
  const src = snippet?.source;

  return (
    <>
      <header className="top">
        <div className="brand">⌨ Fluency</div>
        <nav>
          {(["practice", "library", "stats", "sync"] as Tab[]).map((t) => (
            <button
              key={t}
              className={tab === t ? "tab active" : "tab"}
              onClick={() => setTab(t)}
            >
              {t[0].toUpperCase() + t.slice(1)}
              {t === "practice" && dueCount > 0 && (
                <span className="badge">{dueCount}</span>
              )}
            </button>
          ))}
        </nav>
      </header>

      <main className="wrap">
        {tab === "practice" && (
          <div className="stack">
            {phase !== "idle" && phase !== "load" && snippet && (
              <div className="row between">
                <ol className="steps">
                  {steps.map((s) => (
                    <li key={s.key} className={phase === s.key ? "active" : ""}>
                      {s.label}
                    </li>
                  ))}
                </ol>
                <div className="muted small">
                  card {pos + 1}/{queue.length} · new today {introduced.size}/
                  {NEW_PER_DAY}
                </div>
              </div>
            )}
            {phase === "load" && <div className="card muted">Loading…</div>}
            {phase === "type" && snippet && (
              <TypingEngine
                key={snippet.id + "t"}
                snippet={snippet}
                onDone={(s) => void doneType(s)}
              />
            )}
            {phase === "cloze" && snippet && (
              <TypingEngine
                key={snippet.id + "c" + (current?.card?.reps ?? 0)}
                snippet={snippet}
                masks={masks}
                onDone={(s) => void doneCloze(s)}
              />
            )}
            {phase === "predict" && snippet && (
              <Predict
                key={snippet.id + "p"}
                snippet={snippet}
                onDone={donePredict}
              />
            )}
            {phase === "result" && result && (
              <div className="card stack">
                <div className="row between">
                  <h2 className={`grade g${result.rating}`}>
                    {LABEL[result.rating]}
                  </h2>
                  <span className="muted small">
                    next review {result.due.toLocaleString()}
                  </span>
                </div>
                <div className="muted">
                  {Math.round(
                    (100 * result.stats.correct) /
                      Math.max(
                        1,
                        result.stats.correct +
                          result.stats.wrong +
                          result.stats.hints,
                      ),
                  )}
                  % recall accuracy · {result.stats.hints} hints
                  {result.prediction &&
                    ` · output prediction ${result.prediction}`}
                </div>
                <div className="row small muted">
                  Wrong grade?
                  {GRADES.map((g) => (
                    <button
                      key={g}
                      className={
                        g === result.rating ? "btn small selected" : "btn small"
                      }
                      onClick={() => void overrideGrade(g)}
                    >
                      {LABEL[g]}
                    </button>
                  ))}
                </div>
                <div>
                  <button
                    className="btn primary"
                    autoFocus
                    onClick={() => begin(queue, pos + 1)}
                  >
                    {pos + 1 < queue.length ? "Next card" : "Finish session"}
                  </button>
                </div>
              </div>
            )}
            {phase === "idle" && (
              <div className="card stack center">
                <h2>All caught up</h2>
                <p className="muted">
                  Nothing else is due. Add more code to learn, or come back when
                  cards are due.
                </p>
                <div>
                  <button
                    className="btn primary"
                    onClick={() => setTab("library")}
                  >
                    Add code
                  </button>
                </div>
              </div>
            )}
            {snippet && phase !== "idle" && phase !== "load" && (
              <div className="muted small">
                <span className="chip">{snippet.lang}</span>
                {sourceLabel(snippet)}
                {src && ` · ${src.license}`}
                {src?.copyright && ` · ${src.copyright}`}
                {src?.sha && ` · @${src.sha}`}
                {src?.notice && (
                  <div title={src.notice}>
                    NOTICE: {src.notice.slice(0, 140)}…
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {tab === "library" && (
          <Library
            items={[...items.values()]}
            msg={msg}
            onRepo={(u) => void ingest(() => importRepo(u), "Fetching repo")}
            onFiles={onFiles}
            onPaste={(code, lang: Lang, p) =>
              void ingest(
                () =>
                  extract(
                    code,
                    lang,
                    { path: p, license: "local (private)" },
                    6,
                  ),
                "Extracting",
              )
            }
            onDelete={(id) => void remove(id)}
            onPractice={() => setTab("practice")}
          />
        )}
        {tab === "stats" && <Stats items={[...items.values()]} logs={logs} />}
        {tab === "sync" && (
          <div className="stack">
            <Account
              session={session}
              syncMsg={cloudMsg}
              onSyncNow={async () => {
                if (session) await syncCloud(session.user.id);
              }}
            />
            <Sync
              backendUp={backend.up}
              githubToken={backend.githubToken}
              code={syncCode}
              onCode={(c) => {
                setSyncCode(c);
                localStorage.setItem("fluency.sync", c);
              }}
              onPush={push}
              onPull={pull}
            />
          </div>
        )}
      </main>
    </>
  );
}
