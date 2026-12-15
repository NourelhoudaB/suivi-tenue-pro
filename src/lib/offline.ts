import { useSyncExternalStore } from 'react';
import { supabase } from './supabase';

/** File d'attente hors-ligne pour les mises à jour simples (statuts, plis, expédié…). */
interface Op { id: string; table: string; rowId: string; patch: Record<string, unknown>; ts: number }

const KEY = 'stp_offline_queue';
let ops: Op[] = (() => {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') as Op[]; } catch { return []; }
})();
const listeners = new Set<() => void>();
let snapshot = ops;

function commit(next: Op[]) {
  ops = next;
  snapshot = [...next];
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

export function usePendingOps(): Op[] { return useSyncExternalStore(subscribe, () => snapshot); }

/** Applique les modifications en attente par-dessus une ligne (affichage optimiste). */
export function usePatched<T extends { id: string }>(table: string, row: T): T {
  const all = usePendingOps();
  const mine = all.filter((o) => o.table === table && o.rowId === row.id);
  if (!mine.length) return row;
  return Object.assign({}, row, ...mine.map((o) => o.patch));
}

const isNetworkError = (msg: string) => /failed to fetch|network|load failed|timeout/i.test(msg);

function enqueue(table: string, rowId: string, patch: Record<string, unknown>) {
  commit([...ops, { id: crypto.randomUUID(), table, rowId, patch, ts: Date.now() }]);
}

export async function updateRow(table: string, rowId: string, patch: Record<string, unknown>): Promise<{ queued: boolean }> {
  if (!navigator.onLine) { enqueue(table, rowId, patch); return { queued: true }; }
  const { error } = await supabase.from(table).update(patch).eq('id', rowId);
  if (error) {
    if (isNetworkError(error.message)) { enqueue(table, rowId, patch); return { queued: true }; }
    throw new Error(error.message);
  }
  return { queued: false };
}

let flushing = false;
/** Rejoue la file dans l'ordre. Renvoie la liste des erreurs serveur (opérations abandonnées). */
export async function flushQueue(): Promise<string[]> {
  if (flushing || !ops.length || !navigator.onLine) return [];
  flushing = true;
  const errors: string[] = [];
  try {
    for (const op of [...ops]) {
      const { error } = await supabase.from(op.table).update(op.patch).eq('id', op.rowId);
      if (error && isNetworkError(error.message)) break;
      if (error) errors.push(error.message);
      commit(ops.filter((o) => o.id !== op.id));
    }
  } finally { flushing = false; }
  return errors;
}
