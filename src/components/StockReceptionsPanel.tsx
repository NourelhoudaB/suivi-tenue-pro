import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import type { SemiFiniMouvement, StockReception, StockReceptionHistorique } from '../lib/types';
import { Input } from './ui';
import { useToast } from './Toast';

interface LigneRef {
  id: string;
  taille: string;
  couleur: string;
  quantite: number;
  modeles?: { nom: string } | null;
}

/**
 * Panneau Responsable Stock : Reçu (saisie manuelle + historique des corrections)
 * vs Envoyé en production, par article (couleur, taille), avec mise en évidence des écarts.
 * Saisie/modification réservée à Responsable Stock et Ordo ; lecture seule pour les autres rôles.
 */
export function StockReceptionsPanel({
  commandeId,
  lignes,
}: {
  commandeId: string;
  lignes: LigneRef[];
}) {
  const { hasAnyRole } = useAuth();
  const canEdit = hasAnyRole(['responsable_stock', 'ordo']);
  const qc = useQueryClient();
  const toast = useToast();

  const [openAddLineId, setOpenAddLineId] = useState<string | null>(null);
  const [addQte, setAddQte] = useState('');
  const [addNote, setAddNote] = useState('');

  const [editingRecId, setEditingRecId] = useState<string | null>(null);
  const [editQte, setEditQte] = useState('');
  const [editNote, setEditNote] = useState('');
  const [showHisto, setShowHisto] = useState(false);

  const { data: receptions = [] } = useQuery({
    queryKey: ['stock_receptions', commandeId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('stock_receptions')
        .select('*, auteur:profiles!stock_receptions_created_by_fkey(full_name)')
        .eq('commande_id', commandeId)
        .order('created_at', { ascending: false });
      if (error) return [] as StockReception[];
      return (data ?? []) as unknown as StockReception[];
    },
  });

  const { data: historique = [] } = useQuery({
    queryKey: ['stock_receptions_historique', commandeId],
    enabled: showHisto,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('stock_receptions_historique')
        .select('*, auteur:profiles!stock_receptions_historique_changed_by_fkey(full_name)')
        .eq('commande_id', commandeId)
        .order('changed_at', { ascending: false })
        .limit(50);
      if (error) return [] as StockReceptionHistorique[];
      return (data ?? []) as unknown as StockReceptionHistorique[];
    },
  });

  const { data: prodMouvements = [] } = useQuery({
    queryKey: ['semi_fini_mouvements', 'prod_cmd', commandeId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_mouvements')
        .select('*')
        .eq('commande_id', commandeId)
        .eq('type_mouvement', 'production');
      if (error) return [] as SemiFiniMouvement[];
      return (data ?? []) as SemiFiniMouvement[];
    },
  });

  const addReception = useMutation({
    mutationFn: async (ln: LigneRef) => {
      const q = parseInt(addQte, 10);
      if (!Number.isFinite(q) || q <= 0) throw new Error('Indiquez une quantité reçue > 0');
      const { error } = await supabase.from('stock_receptions').insert({
        commande_id: commandeId,
        commande_ligne_id: ln.id,
        article: ln.modeles?.nom ?? 'Article',
        couleur: ln.couleur ?? '',
        taille: ln.taille ?? '',
        quantite: q,
        note: addNote.trim(),
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock_receptions', commandeId] });
      qc.invalidateQueries({ queryKey: ['stock_receptions_historique', commandeId] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      setOpenAddLineId(null);
      setAddQte('');
      setAddNote('');
      toast('Réception enregistrée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateReception = useMutation({
    mutationFn: async (recId: string) => {
      const q = parseInt(editQte, 10);
      if (!Number.isFinite(q) || q < 0) throw new Error('Quantité invalide');
      const { error } = await supabase
        .from('stock_receptions')
        .update({ quantite: q, note: editNote.trim() })
        .eq('id', recId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock_receptions', commandeId] });
      qc.invalidateQueries({ queryKey: ['stock_receptions_historique', commandeId] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      setEditingRecId(null);
      toast('Réception corrigée (historique conservé) ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const rows = useMemo(() => {
    return lignes.map((ln) => {
      const art = (ln.modeles?.nom ?? 'Article').trim();
      const artLow = art.toLowerCase();
      const colLow = (ln.couleur ?? '').trim().toLowerCase();
      const tLow = (ln.taille ?? '').trim().toLowerCase();

      const lineReceptions = receptions.filter(
        (r) =>
          r.commande_ligne_id === ln.id ||
          (!r.commande_ligne_id &&
            r.article.trim().toLowerCase() === artLow &&
            r.couleur.trim().toLowerCase() === colLow &&
            r.taille.trim().toLowerCase() === tLow),
      );
      const qteRecue = lineReceptions.reduce((s, r) => s + r.quantite, 0);

      // Quantité envoyée en production correspondante (par article/couleur/taille ou globale si 1 seul article)
      const matchedProd = prodMouvements.filter((m) => {
        const mArt = m.article.trim().toLowerCase();
        const artMatch = mArt === artLow || mArt.includes(artLow) || artLow.includes(mArt);
        const colMatch = !m.couleur || !colLow || m.couleur.trim().toLowerCase() === colLow;
        const tMatch = !m.taille || !tLow || m.taille.trim().toLowerCase() === tLow;
        return artMatch && colMatch && tMatch;
      });
      const qteProd =
        matchedProd.length > 0
          ? matchedProd.reduce((s, m) => s + m.quantite, 0)
          : lignes.length === 1
            ? prodMouvements.reduce((s, m) => s + m.quantite, 0)
            : 0;

      const diff = qteRecue - qteProd;
      const hasMismatch = (qteRecue > 0 || qteProd > 0) && qteRecue !== qteProd;

      return { ln, art, lineReceptions, qteRecue, qteProd, diff, hasMismatch };
    });
  }, [lignes, receptions, prodMouvements]);

  const anyMismatch = rows.some((r) => r.hasMismatch);

  if (!lignes.length) return null;

  return (
    <div
      className={`flex flex-col gap-2 rounded-lg border p-3 text-xs ${
        anyMismatch ? 'border-brand bg-red-50/40' : 'border-gray-200 bg-surface/60'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-ink">
          <span>📦 Suivi Stock : Reçu vs Production</span>
          {anyMismatch && (
            <span className="rounded bg-brand px-2 py-0.5 text-[10px] font-bold text-white">
              ⚠ Écart à vérifier
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowHisto((v) => !v)}
          className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-700 hover:border-brand hover:text-brand"
        >
          {showHisto ? 'Masquer historique' : '📜 Historique corrections'}
        </button>
      </div>

      <div className="flex flex-col gap-2">
        {rows.map(({ ln, art, lineReceptions, qteRecue, qteProd, diff, hasMismatch }) => (
          <div
            key={ln.id}
            className={`flex flex-col gap-1.5 rounded border p-2.5 ${
              hasMismatch ? 'border-2 border-brand bg-white' : 'border-gray-200 bg-white'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-ink">
                {art}{' '}
                <span className="font-normal text-gray-500">
                  · {ln.couleur || '—'} · T. {ln.taille}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="rounded bg-gray-100 px-2 py-0.5 font-semibold text-gray-700">
                  Cmd : <strong>{ln.quantite}</strong>
                </span>
                <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-900">
                  Envoyé prod : <strong>{qteProd}</strong>
                </span>
                <span className="rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-900">
                  Reçu : <strong>{qteRecue}</strong>
                </span>
                <span
                  className={`rounded px-2 py-0.5 font-bold ${
                    hasMismatch
                      ? 'bg-brand text-white'
                      : 'bg-green-100 text-green-800'
                  }`}
                >
                  Écart : {diff > 0 ? `+${diff}` : diff}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenAddLineId(openAddLineId === ln.id ? null : ln.id);
                      setAddQte('');
                      setAddNote('');
                    }}
                    className="rounded border border-brand bg-red-50 px-2 py-0.5 font-bold text-brand hover:bg-brand hover:text-white"
                  >
                    + Saisir reçu
                  </button>
                )}
              </div>
            </div>

            {canEdit && openAddLineId === ln.id && (
              <div className="flex flex-wrap items-center gap-2 rounded border border-brand/30 bg-surface p-2">
                <Input
                  type="number"
                  min={1}
                  placeholder="Qté reçue"
                  value={addQte}
                  onChange={(e) => setAddQte(e.target.value)}
                  className="!min-h-[34px] w-24 text-xs font-bold"
                />
                <Input
                  placeholder="Note optionnelle (ex: lot 1, retour finition…)"
                  value={addNote}
                  onChange={(e) => setAddNote(e.target.value)}
                  className="!min-h-[34px] flex-1 text-xs"
                />
                <button
                  type="button"
                  disabled={addReception.isPending}
                  onClick={() => addReception.mutate(ln)}
                  className="min-h-[34px] rounded bg-green-600 px-3 text-xs font-bold text-white hover:bg-green-700 disabled:opacity-40"
                >
                  ✔ Enregistrer
                </button>
              </div>
            )}

            {lineReceptions.length > 0 && (
              <div className="flex flex-col gap-1 border-t border-gray-100 pt-1.5">
                {lineReceptions.map((rec) => {
                  const isEditing = editingRecId === rec.id;
                  return (
                    <div key={rec.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-surface/70 px-2 py-1 text-[11px]">
                      {isEditing ? (
                        <div className="flex w-full flex-wrap items-center gap-1.5">
                          <Input
                            type="number"
                            min={0}
                            value={editQte}
                            onChange={(e) => setEditQte(e.target.value)}
                            className="!min-h-[30px] w-20 text-xs font-bold"
                          />
                          <Input
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            placeholder="Motif / note correction"
                            className="!min-h-[30px] flex-1 text-xs"
                          />
                          <button
                            type="button"
                            disabled={updateReception.isPending}
                            onClick={() => updateReception.mutate(rec.id)}
                            className="rounded bg-green-600 px-2 py-1 font-bold text-white"
                          >
                            ✔ Valider
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRecId(null)}
                            className="rounded border bg-white px-2 py-1 text-gray-600"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-emerald-800">+{rec.quantite} pcs</span>
                            <span className="text-gray-500">· {formatDateTime(rec.created_at)}</span>
                            <span className="text-gray-700">· 👤 {rec.auteur?.full_name ?? 'Stock'}</span>
                            {rec.note && <span className="italic text-gray-600">« {rec.note} »</span>}
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRecId(rec.id);
                                setEditQte(String(rec.quantite));
                                setEditNote(rec.note ?? '');
                              }}
                              className="text-[11px] font-semibold text-blue-700 hover:underline"
                            >
                              Corriger
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>

      {showHisto && (
        <div className="flex flex-col gap-1 rounded border border-gray-200 bg-white p-2.5">
          <div className="font-bold text-ink">Historique des saisies et corrections</div>
          {!historique.length ? (
            <div className="text-gray-400">Aucun mouvement enregistré.</div>
          ) : (
            historique.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-1 border-b border-gray-100 py-1 text-[11px] last:border-0">
                <div>
                  <span className="font-bold capitalize text-ink">{h.action}</span>
                  {' · '}
                  {h.action === 'modification' ? (
                    <span>
                      Qté : <strong>{h.ancienne_quantite ?? 0} → {h.nouvelle_quantite ?? 0}</strong>
                    </span>
                  ) : (
                    <span>
                      Qté : <strong>{h.nouvelle_quantite ?? h.ancienne_quantite ?? 0}</strong>
                    </span>
                  )}
                  {(h.nouvelle_note || h.ancienne_note) && (
                    <span className="ml-1 italic text-gray-600">
                      ({h.nouvelle_note || h.ancienne_note})
                    </span>
                  )}
                </div>
                <span className="text-gray-500">
                  👤 {h.auteur?.full_name ?? 'Utilisateur'} · {formatDateTime(h.changed_at)}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
