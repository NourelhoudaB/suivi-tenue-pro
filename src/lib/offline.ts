import { useSyncExternalStore } from 'react';
import { supabase } from './supabase';

/** File d'attente hors-ligne pour les mises à jour et insertions (statuts, plis, expédié, comptes rendus…). */
export interface Op {
  id: string;
  action?: 'update' | 'insert';
  table: string;
  rowId: string;
  patch: Record<string, unknown>;
  ts: number;
}

const KEY = 'stp_offline_queue';
let ops: Op[] = (() => {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') as Op[]; } catch { return []; }
})();
const listeners = new Set<() => void>();
let snapshot = ops;

function commit(next: Op[]) {
  ops = next;
  snapshot = [...next];
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore quota */ }
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

export function usePendingOps(): Op[] { return useSyncExternalStore(subscribe, () => snapshot); }

/** Vide la file d'attente hors-ligne (ex. à la déconnexion sur un poste partagé). */
export function clearOfflineQueue() {
  commit([]);
}

/** Applique les modifications en attente par-dessus une ligne (affichage optimiste). */
export function usePatched<T extends { id: string }>(table: string, row: T): T {
  const all = usePendingOps();
  const mine = all.filter((o) => (o.action ?? 'update') === 'update' && o.table === table && o.rowId === row.id);
  if (!mine.length) return row;
  return Object.assign({}, row, ...mine.map((o) => o.patch));
}

const isNetworkError = (msg: string) => /failed to fetch|network|load failed|timeout/i.test(msg);
const isTransientAuthError = (msg: string) => /jwt|token|expired|unauthorized|session/i.test(msg);

function enqueue(action: 'update' | 'insert', table: string, rowId: string, patch: Record<string, unknown>) {
  commit([...ops, { id: crypto.randomUUID(), action, table, rowId, patch, ts: Date.now() }]);
}

export async function updateRow(table: string, rowId: string, patch: Record<string, unknown>): Promise<{ queued: boolean }> {
  if (!navigator.onLine) { enqueue('update', table, rowId, patch); return { queued: true }; }
  const { error } = await supabase.from(table).update(patch).eq('id', rowId);
  if (error) {
    if (isNetworkError(error.message)) { enqueue('update', table, rowId, patch); return { queued: true }; }
    throw new Error(error.message);
  }
  return { queued: false };
}

export async function insertRow(table: string, payload: Record<string, unknown>): Promise<{ queued: boolean }> {
  if (!navigator.onLine) { enqueue('insert', table, '', payload); return { queued: true }; }
  const { error } = await supabase.from(table).insert(payload);
  if (error) {
    if (isNetworkError(error.message)) { enqueue('insert', table, '', payload); return { queued: true }; }
    throw new Error(error.message);
  }
  return { queued: false };
}

let flushing = false;
/** Rejoue la file dans l'ordre. Renvoie la liste des erreurs serveur (opérations abandonnées) et si des opérations ont été traitées. */
export async function flushQueue(): Promise<{ errors: string[]; processed: number }> {
  if (flushing || !ops.length || !navigator.onLine) return { errors: [], processed: 0 };
  flushing = true;
  const errors: string[] = [];
  let processed = 0;
  try {
    for (const op of [...ops]) {
      const res = (op.action ?? 'update') === 'insert'
        ? await supabase.from(op.table).insert(op.patch)
        : await supabase.from(op.table).update(op.patch).eq('id', op.rowId);
      if (res.error && (isNetworkError(res.error.message) || isTransientAuthError(res.error.message))) break;
      if (res.error) errors.push(res.error.message);
      processed += 1;
      commit(ops.filter((o) => o.id !== op.id));
    }
  } finally { flushing = false; }
  return { errors, processed };
}
