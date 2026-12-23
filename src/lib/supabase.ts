import { createClient, type Session } from '@supabase/supabase-js'
import type { Item, LogEntry } from '../recall/db'

export interface Snapshot {
  items: Item[]
  logs: LogEntry[]
}

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

export const supabase = url && key ? createClient(url, key) : null

export async function signInWithGoogle(): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin },
  })
  if (error) throw error
}

export async function signInWithMagicLink(email: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: window.location.origin },
  })
  if (error) throw error
}

export async function signOut(): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export function onAuthChange(cb: (session: Session | null) => void): () => void {
  if (!supabase) return () => {}
  void supabase.auth.getSession().then(({ data }) => cb(data.session))
  const { data } = supabase.auth.onAuthStateChange((_event, session) => cb(session))
  return () => data.subscription.unsubscribe()
}

function hydrateItem(item: Item): Item {
  if (!item.card) return item
  return {
    ...item,
    card: {
      ...item.card,
      due: new Date(item.card.due),
      last_review: item.card.last_review ? new Date(item.card.last_review) : undefined,
    },
  }
}

export function mergeSnapshots(local: Snapshot, remote: Snapshot): Snapshot {
  const byId = new Map<string, Item>()
  for (const raw of remote.items) byId.set(raw.id, hydrateItem(raw))
  for (const loc of local.items) {
    const rem = byId.get(loc.id)
    if (!rem || (loc.card?.reps ?? -1) > (rem.card?.reps ?? -1)) byId.set(loc.id, loc)
  }
  const logMap = new Map<string, LogEntry>()
  for (const l of [...remote.logs, ...local.logs]) logMap.set(`${l.id}:${l.at}`, l)
  const logs = [...logMap.values()].sort((a, b) => a.at - b.at)
  return { items: [...byId.values()], logs }
}

export async function uploadCloudSnapshot(userId: string, snapshot: Snapshot): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.from('user_progress').upsert({
    user_id: userId,
    snapshot,
    updated_at: new Date().toISOString(),
  })
  if (error) throw error
}

export async function downloadCloudSnapshot(userId: string): Promise<Snapshot | null> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase
    .from('user_progress')
    .select('snapshot')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  const snap = data?.snapshot as Partial<Snapshot> | undefined
  if (!snap || !Array.isArray(snap.items) || !Array.isArray(snap.logs)) return null
  return { items: snap.items.map(hydrateItem), logs: snap.logs }
}
