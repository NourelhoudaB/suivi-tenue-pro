import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS } from '../lib/constants';
import { formatDateTime } from '../lib/format';
import type { CommandeNote } from '../lib/types';
import { useToast } from './Toast';

/** Enregistre une mise à jour précise côté base (date/heure, auteur, rôle, résumé). */
export async function recordLastUpdate(
  commandeId: string | null | undefined,
  tacheId: string | null | undefined,
  summary: string,
) {
  if (!navigator.onLine || (!commandeId && !tacheId) || !summary.trim()) return;
  try {
    await supabase.rpc('record_last_update', {
      p_commande_id: commandeId ?? null,
      p_tache_id: tacheId ?? null,
      p_summary: summary.trim(),
    });
  } catch {
    // non bloquant si la migration 030 n'est pas encore appliquée
  }
}

/** Bandeau "Mis à jour" précis visible par tous les rôles. */
export function LastUpdateBadge({
  at,
  by,
  role,
  summary,
  fallbackAt,
}: {
  at?: string | null;
  by?: string | null;
  role?: string | null;
  summary?: string | null;
  fallbackAt?: string | null;
}) {
  const ts = at || fallbackAt;
  if (!ts && !summary) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
      <span className="font-bold text-slate-900">🕒 Mis à jour :</span>
      {ts && <span className="font-semibold text-slate-800">{formatDateTime(ts)}</span>}
      {(by || role) && (
        <span className="text-slate-600">
          par <strong className="text-slate-900">{by || role}</strong>
          {by && role ? ` (${role})` : ''}
        </span>
      )}
      {summary && (
        <span className="rounded bg-white px-1.5 py-0.5 font-medium text-ink ring-1 ring-slate-200">
          {summary}
        </span>
      )}
    </div>
  );
}

/** Bloc Notes très visible en haut des cartes commande / tâche, partagé entre tous les rôles. */
export function HighlightedNotesBlock({
  commandeId,
  tacheId,
  legacyNote,
  allowAdd = true,
}: {
  commandeId?: string | null;
  tacheId?: string | null;
  legacyNote?: string | null;
  allowAdd?: boolean;
}) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  const enabled = Boolean(commandeId || tacheId);
  const { data: notes = [] } = useQuery({
    queryKey: ['commande_notes', commandeId ?? '', tacheId ?? ''],
    enabled,
    queryFn: async () => {
      let q = supabase
        .from('commande_notes')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30);
      if (commandeId && tacheId) {
        q = q.or(`commande_id.eq.${commandeId},tache_id.eq.${tacheId}`);
      } else if (commandeId) {
        q = q.eq('commande_id', commandeId);
      } else if (tacheId) {
        q = q.eq('tache_id', tacheId);
      }
      const { data, error } = await q;
      if (error) return [] as CommandeNote[];
      return (data ?? []) as CommandeNote[];
    },
  });

  const addNote = useMutation({
    mutationFn: async () => {
      const txt = draft.trim();
      if (!txt) throw new Error('Saisissez une note');
      const { error } = await supabase.from('commande_notes').insert({
        commande_id: commandeId ?? null,
        tache_id: tacheId ?? null,
        contenu: txt,
        auteur_nom: profile?.full_name ?? '',
        auteur_role: profile ? ROLE_LABELS[profile.role] : '',
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commande_notes'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      setDraft('');
      setAdding(false);
      toast('Note ajoutée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const hasLegacy = Boolean(legacyNote && legacyNote.trim());
  const hasAny = notes.length > 0 || hasLegacy;

  if (!hasAny && !allowAdd) return null;

  return (
    <div
      className={`flex flex-col gap-2 rounded-lg border-2 p-3 ${
        hasAny
          ? 'border-amber-400 bg-amber-50/95 shadow-sm'
          : 'border-dashed border-amber-300/70 bg-amber-50/40'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-bold text-amber-950">
          <span className="text-base" aria-hidden="true">📌</span>
          <span>Notes &amp; Consignes ({notes.length + (hasLegacy ? 1 : 0)})</span>
        </div>
        {allowAdd && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="min-h-[30px] rounded border border-amber-500 bg-white px-2.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
          >
            {adding ? 'Annuler' : '+ Ajouter une note'}
          </button>
        )}
      </div>

      {adding && (
        <div className="flex flex-col gap-2 rounded border border-amber-300 bg-white p-2">
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Écrire une note visible par tous les rôles suivants…"
            className="w-full rounded border border-gray-300 p-2 text-sm text-ink focus:border-brand focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={addNote.isPending || !draft.trim()}
              onClick={() => addNote.mutate()}
              className="min-h-[34px] rounded bg-amber-600 px-3 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-40"
            >
              {addNote.isPending ? 'Envoi…' : '✔ Enregistrer la note'}
            </button>
          </div>
        </div>
      )}

      {hasLegacy && (
        <div className="rounded-md border border-amber-300 bg-white/90 px-3 py-2">
          <div className="text-[11px] font-bold text-amber-900">Note commande / instructions</div>
          <p className="mt-0.5 text-sm font-medium text-ink">{legacyNote}</p>
        </div>
      )}

      {notes.map((n) => (
        <div key={n.id} className="rounded-md border border-amber-300 bg-white px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
            <span className="font-bold text-amber-950">
              👤 {n.auteur_nom || 'Utilisateur'}
              {n.auteur_role && (
                <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                  {n.auteur_role}
                </span>
              )}
            </span>
            <span className="font-medium text-gray-500">{formatDateTime(n.created_at)}</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap text-sm font-semibold text-ink">{n.contenu}</p>
        </div>
      ))}
    </div>
  );
}
