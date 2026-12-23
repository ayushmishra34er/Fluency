import type { Card } from 'ts-fsrs'
import type { Snippet } from '../snippets'

export interface Item {
  id: string
  snippet: Snippet
  card: Card | null
  baseline?: number
}

export interface LogEntry {
  id: string
  rating: number
  at: number
  override?: boolean
  [key: string]: unknown
}

// One cached connection; opening per call leaks handles.
let dbPromise: Promise<IDBDatabase> | null = null

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('fluency', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('items', { keyPath: 'id' })
      req.result.createObjectStore('revlog', { autoIncrement: true })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      dbPromise = null
      reject(req.error)
    }
  })
  return dbPromise
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await db()
  return new Promise<T>((resolve, reject) => {
    const req = fn(database.transaction(store, mode).objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export const allItems = (): Promise<Item[]> => run<Item[]>('items', 'readonly', (s) => s.getAll())
export const allLogs = (): Promise<LogEntry[]> => run<LogEntry[]>('revlog', 'readonly', (s) => s.getAll())
export const putItem = (item: Item): Promise<IDBValidKey> => run('items', 'readwrite', (s) => s.put(item))
export const addLog = (entry: LogEntry): Promise<IDBValidKey> => run('revlog', 'readwrite', (s) => s.add(entry)) // append-only, for future FSRS fitting

export async function putItems(items: Item[]): Promise<void> {
  if (!items.length) return
  const database = await db()
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction('items', 'readwrite')
    for (const item of items) tx.objectStore('items').put(item)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export const deleteItem = (id: string): Promise<undefined> => run('items', 'readwrite', (st) => st.delete(id))

export async function exportAll(): Promise<{ items: Item[]; logs: LogEntry[] }> {
  return { items: await allItems(), logs: await allLogs() }
}

/** Replaces local progress with a snapshot (dates arrive as strings over JSON and are revived). */
export async function importAll(items: Item[], logs: LogEntry[]): Promise<void> {
  const database = await db()
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(['items', 'revlog'], 'readwrite')
    tx.objectStore('items').clear()
    tx.objectStore('revlog').clear()
    for (const item of items) {
      const card = item.card && {
        ...item.card,
        due: new Date(item.card.due),
        last_review: item.card.last_review ? new Date(item.card.last_review) : undefined,
      }
      tx.objectStore('items').put({ ...item, card })
    }
    for (const log of logs) tx.objectStore('revlog').add(log)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}
