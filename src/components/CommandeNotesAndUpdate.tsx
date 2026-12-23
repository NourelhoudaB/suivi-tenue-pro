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
  minimal = false,
}: {
  at?: string | null;
  by?: string | null;
  role?: string | null;
  summary?: string | null;
  fallbackAt?: string | null;
  minimal?: boolean;
}) {
  const ts = at || fallbackAt;
  if (!ts && !summary) return null;
  if (minimal) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-gray-100 bg-gray-50/70 px-4 py-2 text-[11px] text-gray-500">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="font-semibold text-gray-600">Dernière activité :</span>
          {ts && <span>{formatDateTime(ts)}</span>}
          {(by || role) && (
            <span>
              · <strong className="font-semibold text-gray-700">{by || role}</strong>
              {by && role ? ` (${role})` : ''}
            </span>
          )}
        </div>
        {summary && (
          <span className="max-w-full truncate font-medium text-gray-600" title={summary}>
            {summary}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-gray-200/80 bg-gray-50/80 px-3 py-1.5 text-[11px] text-gray-600">
      <span className="font-semibold text-ink">Mis à jour :</span>
      {ts && <span className="font-medium text-gray-800">{formatDateTime(ts)}</span>}
      {(by || role) && (
        <span>
          par <strong className="text-ink">{by || role}</strong>
          {by && role ? ` (${role})` : ''}
        </span>
      )}
      {summary && (
        <span className="rounded-md bg-white px-2 py-0.5 font-medium text-ink ring-1 ring-gray-200/90">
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
  collapseLegacy = false,
}: {
  commandeId?: string | null;
  tacheId?: string | null;
  legacyNote?: string | null;
  allowAdd?: boolean;
  collapseLegacy?: boolean;
}) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [legacyOpen, setLegacyOpen] = useState(!collapseLegacy);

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
  const legacySegments = hasLegacy
    ? legacyNote!
        .split(' | ')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const isLongLegacy = hasLegacy && (legacyNote!.length > 160 || legacySegments.length > 1);
  const hasAny = notes.length > 0 || hasLegacy;

  if (!hasAny && !allowAdd) return null;

  return (
    <div
      className={`flex flex-col gap-2.5 rounded-xl border px-3.5 py-3 ${
        hasAny
          ? 'border-amber-300 border-l-4 border-l-amber-500 bg-amber-50/90 shadow-sm'
          : 'border-dashed border-gray-300 bg-surface/70'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-amber-950">
          <span>📝 Notes &amp; consignes</span>
          <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-extrabold text-amber-950">
            {notes.length + (hasLegacy ? 1 : 0)}
          </span>
          {hasLegacy && (collapseLegacy || isLongLegacy) && (
            <button
              type="button"
              onClick={() => setLegacyOpen((v) => !v)}
              className="normal-case text-xs font-bold text-amber-900 underline decoration-amber-500 underline-offset-2 hover:text-amber-950"
            >
              {legacyOpen ? 'Masquer instructions' : `Voir instructions (${legacySegments.length})`}
            </button>
          )}
        </div>
        {allowAdd && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="min-h-[32px] rounded-lg border border-amber-400 bg-white px-3 text-xs font-bold text-amber-950 shadow-sm transition-colors hover:bg-amber-100"
          >
            {adding ? 'Annuler' : '+ Ajouter une note'}
          </button>
        )}
      </div>

      {adding && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-white p-2.5">
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Écrire une note visible par tous les rôles suivants…"
            className="w-full rounded-lg border border-gray-300 p-2.5 text-sm font-medium text-ink focus:border-brand focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={addNote.isPending || !draft.trim()}
              onClick={() => addNote.mutate()}
              className="min-h-[36px] rounded-lg bg-amber-600 px-4 text-xs font-bold text-white shadow-sm hover:bg-amber-700 disabled:opacity-40"
            >
              {addNote.isPending ? 'Envoi…' : '✔ Enregistrer la note'}
            </button>
          </div>
        </div>
      )}

      {hasLegacy && legacyOpen && (
        <div className="rounded-lg border border-amber-300/90 bg-white px-3.5 py-2.5 text-sm text-ink shadow-sm">
          <div className="mb-1.5 text-xs font-extrabold uppercase tracking-wide text-amber-900">
            Instructions de commande
          </div>
          {legacySegments.length > 1 ? (
            <ul className="flex flex-col gap-1.5">
              {legacySegments.map((seg, idx) => {
                const m = seg.match(/^([^(]+?)\s*\((.+)\)$/);
                return (
                  <li key={idx} className="flex items-start gap-2 leading-relaxed">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>
                      {m ? (
                        <>
                          <strong className="font-bold text-ink">{m[1].trim()}</strong>
                          <span className="text-gray-700"> — {m[2].trim()}</span>
                        </>
                      ) : (
                        seg
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="font-medium leading-relaxed text-ink">{legacyNote}</p>
          )}
        </div>
      )}

      {notes.map((n) => (
        <div key={n.id} className="rounded-lg border border-amber-300 bg-white px-3.5 py-2.5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
            <span className="font-bold text-amber-950">
              {n.auteur_nom || 'Utilisateur'}
              {n.auteur_role && (
                <span className="ml-1.5 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                  {n.auteur_role}
                </span>
              )}
            </span>
            <span className="font-medium text-gray-500">{formatDateTime(n.created_at)}</span>
          </div>
          <p className="mt-1.5 whitespace-pre-wrap text-sm font-medium leading-relaxed text-ink">{n.contenu}</p>
        </div>
      ))}
    </div>
  );
}
