import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import type { ChaineFinTache, SemiFiniMouvement, StockReception, StockReceptionHistorique } from '../lib/types';
import { Input } from './ui';
import { recordLastUpdate } from './CommandeNotesAndUpdate';
import { useToast } from './Toast';

interface LigneRef {
  id: string;
  taille: string;
  couleur: string;
  quantite: number;
  quantite_a_produire?: number | null;
  surplus_destination?: 'semi_fini' | 'stock_fini' | null;
  type_ligne?: string;
  statut_ligne?: string;
  qte_reservee?: number;
  reservation_id?: string | null;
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
  defaultOpen = false,
}: {
  commandeId: string;
  lignes: LigneRef[];
  defaultOpen?: boolean;
}) {
  const { hasAnyRole } = useAuth();
  const canEdit = hasAnyRole(['responsable_stock', 'ordo']);
  const qc = useQueryClient();
  const toast = useToast();

  const [open, setOpen] = useState(defaultOpen);
  const [openAddLineId, setOpenAddLineId] = useState<string | null>(null);
  const [addQte, setAddQte] = useState('');
  const [addNote, setAddNote] = useState('');
  const [addMotifSurplus, setAddMotifSurplus] = useState('');
  const [confirmSurplus, setConfirmSurplus] = useState(false);
  const [clientReqId, setClientReqId] = useState<string>('');

  // Accorder / Retirer des produits directement sur la commande
  const [allocLineId, setAllocLineId] = useState<string | null>(null);
  const [allocMode, setAllocMode] = useState<'accorder' | 'retirer'>('accorder');
  const [allocQte, setAllocQte] = useState('');

  const [editingRecId, setEditingRecId] = useState<string | null>(null);
  const [editQte, setEditQte] = useState('');
  const [editNote, setEditNote] = useState('');
  const [showHisto, setShowHisto] = useState(false);

  const { data: receptions = [] } = useQuery({
    queryKey: ['stock_receptions', commandeId],
    enabled: !!commandeId,
    staleTime: 30_000,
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
    enabled: !!commandeId && showHisto,
    staleTime: 30_000,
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
    enabled: !!commandeId,
    staleTime: 30_000,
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

  const { data: chaineFins = [] } = useQuery({
    queryKey: ['chaine_fins_taches', 'cmd', commandeId],
    enabled: !!commandeId,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chaine_fins_taches')
        .select('*')
        .eq('commande_id', commandeId)
        .order('created_at', { ascending: false });
      if (error) return [] as ChaineFinTache[];
      return (data ?? []) as ChaineFinTache[];
    },
  });

  const addReception = useMutation({
    mutationFn: async ({ ln, alreadyRecue }: { ln: LigneRef; alreadyRecue: number }) => {
      const q = parseInt(addQte, 10);
      if (!Number.isFinite(q) || q <= 0) throw new Error('Indiquez une quantité reçue > 0');
      const qtePrevue = Math.max(ln.quantite, ln.quantite_a_produire ?? ln.quantite);
      const willExceed = alreadyRecue + q > qtePrevue;
      if (willExceed && !confirmSurplus) {
        throw new Error('Veuillez confirmer le dépassement de la quantité à produire');
      }
      if (willExceed && !addMotifSurplus.trim()) {
        throw new Error('Un motif est obligatoire lorsque la quantité reçue dépasse la quantité à produire');
      }
      const finMatch = chaineFins.find((f) => f.commande_ligne_id === ln.id);
      const reqId = clientReqId || `rec-${commandeId}-${ln.id}-${Date.now()}`;
      const { error } = await supabase.rpc('enregistrer_reception_chaine_stock', {
        p_commande_id: commandeId,
        p_commande_ligne_id: ln.id,
        p_article: ln.modeles?.nom ?? 'Article',
        p_couleur: ln.couleur ?? '',
        p_taille: ln.taille ?? '',
        p_quantite: q,
        p_qte_prevue: qtePrevue,
        p_note: addNote.trim(),
        p_motif_ecart: willExceed ? addMotifSurplus.trim() : '',
        p_chaine_fin_id: finMatch?.id ?? null,
        p_client_request_id: reqId,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock_receptions', commandeId] });
      qc.invalidateQueries({ queryKey: ['stock_receptions_historique', commandeId] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      setOpenAddLineId(null);
      setAddQte('');
      setAddNote('');
      setAddMotifSurplus('');
      setConfirmSurplus(false);
      setClientReqId('');
      toast('Réception enregistrée ✔ (commande servie en priorité, surplus routé selon destination)', 'ok');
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
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      setEditingRecId(null);
      toast('Réception corrigée (historique conservé) ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateAllocation = useMutation({
    mutationFn: async ({ ln, mode, qte }: { ln: LigneRef; mode: 'accorder' | 'retirer'; qte: number }) => {
      const current = Number(ln.qte_reservee ?? 0);
      const artNom = ln.modeles?.nom ?? 'Article';
      const label = `${artNom}${ln.couleur ? ` ${ln.couleur}` : ''} T.${ln.taille}`;
      if (!Number.isFinite(qte) || qte <= 0) throw new Error('Indiquez une quantité > 0');

      if (mode === 'accorder') {
        const nextRes = Math.min(ln.quantite, current + qte);
        const added = nextRes - current;
        if (added <= 0) throw new Error('Toute la quantité est déjà accordée');
        const { error } = await supabase
          .from('commande_lignes')
          .update({
            qte_reservee: nextRes,
            qte_manquante: Math.max(0, ln.quantite - nextRes),
            statut_ligne: nextRes >= ln.quantite ? 'reserve' : 'en_rupture',
          })
          .eq('id', ln.id);
        if (error) throw new Error(error.message);
        await recordLastUpdate(commandeId, null, `Stock : +${added} pcs accordée(s) (${label})`);
        return { mode, delta: added };
      } else {
        const nextRes = Math.max(0, current - qte);
        const removed = current - nextRes;
        if (removed <= 0) throw new Error('Aucune pièce accordée à retirer');
        if (nextRes === 0 && ln.reservation_id) {
          const { error } = await supabase.rpc('reaffecter_reservation_stock', {
            p_reservation_id: ln.reservation_id,
            p_nouvelle_commande_id: null,
            p_note: 'Retiré depuis suivi commande',
          });
          if (error) throw new Error(error.message);
        } else {
          const { error } = await supabase
            .from('commande_lignes')
            .update({
              qte_reservee: nextRes,
              qte_manquante: nextRes === 0 ? 0 : Math.max(0, ln.quantite - nextRes),
              statut_ligne:
                nextRes === 0
                  ? ln.type_ligne === 'standard'
                    ? 'a_reserver'
                    : 'en_production'
                  : 'en_rupture',
            })
            .eq('id', ln.id);
          if (error) throw new Error(error.message);
        }
        await recordLastUpdate(commandeId, null, `Stock : −${removed} pcs retirée(s) (${label})`);
        return { mode, delta: removed };
      }
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['commande_lignes'] });
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      setAllocLineId(null);
      setAllocQte('');
      toast(
        res.mode === 'accorder'
          ? `✔ ${res.delta} pcs accordée(s) à la commande`
          : `↩ ${res.delta} pcs retirée(s) de la commande`,
        'ok',
      );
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
  const totalProd = rows.reduce((s, r) => s + r.qteProd, 0);
  const totalRecu = rows.reduce((s, r) => s + r.qteRecue, 0);
  const totalDiff = totalRecu - totalProd;

  const groupedByArticle = useMemo(() => {
    const map = new Map<string, typeof rows>();
    for (const r of rows) {
      const list = map.get(r.art);
      if (list) list.push(r);
      else map.set(r.art, [r]);
    }
    return [...map.entries()];
  }, [rows]);

  if (!lignes.length) return null;
  // Éviter toute redondance avec le tableau principal des articles quand aucune réception/prod n'existe
  if (!canEdit && totalProd === 0 && totalRecu === 0 && chaineFins.length === 0) return null;

  return (
    <div
      className={`overflow-hidden rounded-lg border text-xs ${
        anyMismatch ? 'border-brand bg-red-50/30' : 'border-gray-200 bg-surface/50'
      }`}
    >
      {/* Barre de synthèse compacte (1 ligne) — cliquable pour ouvrir/fermer */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex flex-1 flex-wrap items-center gap-2 text-left"
        >
          <span className="font-bold text-ink">🏭 Réceptions Chaîne → Stock fini</span>
          <span className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-900">
            Prod : <strong>{totalProd}</strong>
          </span>
          <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
            Reçu : <strong>{totalRecu}</strong>
          </span>
          {anyMismatch ? (
            <span className="rounded bg-brand px-2 py-0.5 text-[11px] font-bold text-white">
              ⚠ Écart : {totalDiff > 0 ? `+${totalDiff}` : totalDiff}
            </span>
          ) : (
            <span className="rounded bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">
              ✔ Écart : 0
            </span>
          )}
        </button>

        <div className="flex items-center gap-1.5">
          {open && (
            <button
              type="button"
              onClick={() => setShowHisto((v) => !v)}
              className="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] font-semibold text-gray-700 hover:border-brand hover:text-brand"
            >
              {showHisto ? 'Masquer histo' : '📜 Historique'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-bold text-ink hover:border-brand hover:text-brand"
          >
            {open ? '▲ Réduire' : canEdit ? '✎ Saisir / Détails ▾' : 'Détails ▾'}
          </button>
        </div>
      </div>

      {/* Tableau compact regroupé par article (visible uniquement quand ouvert) */}
      {open && (
        <div className="flex flex-col gap-2.5 border-t border-gray-200 bg-white p-3">
          {groupedByArticle.map(([artName, artRows]) => {
            const artCmd = artRows.reduce((s, r) => s + r.ln.quantite, 0);
            const artProd = artRows.reduce((s, r) => s + r.qteProd, 0);
            const artRecu = artRows.reduce((s, r) => s + r.qteRecue, 0);
            const artMismatch = artRows.some((r) => r.hasMismatch);
            return (
              <div
                key={artName}
                className={`overflow-hidden rounded-md border ${artMismatch ? 'border-brand' : 'border-gray-200'}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 bg-surface/70 px-3 py-1.5">
                  <span className="font-bold capitalize text-ink">{artName}</span>
                  <span className="text-[11px] text-gray-600">
                    Cmd <strong>{artCmd}</strong> · Prod <strong>{artProd}</strong> · Reçu <strong>{artRecu}</strong>
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-gray-100 bg-gray-50/70 text-[10px] font-bold uppercase text-gray-500">
                        <th className="px-3 py-1.5">Couleur · Taille</th>
                        <th className="px-2 py-1.5 text-center">Cmd</th>
                        <th className="px-2 py-1.5 text-center">Accordé</th>
                        <th className="px-2 py-1.5 text-center">Prod</th>
                        <th className="px-2 py-1.5 text-center">Reçu</th>
                        <th className="px-2 py-1.5 text-center">Écart</th>
                        {canEdit && <th className="px-3 py-1.5 text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {artRows.map(({ ln, lineReceptions, qteRecue, qteProd, diff, hasMismatch }) => (
                        <tr key={ln.id} className={hasMismatch ? 'bg-red-50/60' : ''}>
                          <td className="px-3 py-1.5 font-medium text-ink">
                            <span>{ln.couleur || '—'}</span>
                            <span className="mx-1 text-gray-400">·</span>
                            <strong className="rounded bg-surface px-1.5 py-0.5 text-[11px]">T. {ln.taille}</strong>
                            {lineReceptions.length > 0 && (
                              <div className="mt-1 flex flex-col gap-0.5">
                                {lineReceptions.map((rec) => {
                                  const isEditing = editingRecId === rec.id;
                                  return (
                                    <div key={rec.id} className="flex flex-wrap items-center gap-1.5 text-[10px] text-gray-600">
                                      {isEditing ? (
                                        <div className="flex flex-wrap items-center gap-1">
                                          <Input
                                            type="number"
                                            min={0}
                                            value={editQte}
                                            onChange={(e) => setEditQte(e.target.value)}
                                            className="!min-h-[26px] w-16 text-[11px] font-bold"
                                          />
                                          <Input
                                            value={editNote}
                                            onChange={(e) => setEditNote(e.target.value)}
                                            placeholder="Note"
                                            className="!min-h-[26px] w-32 text-[11px]"
                                          />
                                          <button
                                            type="button"
                                            disabled={updateReception.isPending}
                                            onClick={() => updateReception.mutate(rec.id)}
                                            className="rounded bg-green-600 px-1.5 py-0.5 font-bold text-white"
                                          >
                                            ✔
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setEditingRecId(null)}
                                            className="rounded border bg-white px-1.5 py-0.5 text-gray-600"
                                          >
                                            ✕
                                          </button>
                                        </div>
                                      ) : (
                                        <>
                                          <span className="font-bold text-emerald-700">+{rec.quantite}</span>
                                          <span>{formatDateTime(rec.created_at)}</span>
                                          <span>({rec.auteur?.full_name ?? 'Stock'})</span>
                                          {rec.note && <span className="italic">« {rec.note} »</span>}
                                          {canEdit && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingRecId(rec.id);
                                                setEditQte(String(rec.quantite));
                                                setEditNote(rec.note ?? '');
                                              }}
                                              className="font-semibold text-blue-700 hover:underline"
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
                            {canEdit && allocLineId === ln.id && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded border border-green-300 bg-green-50/50 p-1.5">
                                <span className="text-[11px] font-bold text-ink">
                                  {allocMode === 'accorder' ? 'Accorder :' : 'Retirer :'}
                                </span>
                                <Input
                                  type="number"
                                  min={1}
                                  max={allocMode === 'accorder' ? Math.max(1, ln.quantite - Number(ln.qte_reservee ?? 0)) : Math.max(1, Number(ln.qte_reservee ?? 0))}
                                  value={allocQte}
                                  onChange={(e) => setAllocQte(e.target.value)}
                                  className="!min-h-[30px] w-20 text-xs font-bold"
                                />
                                <button
                                  type="button"
                                  disabled={updateAllocation.isPending}
                                  onClick={() =>
                                    updateAllocation.mutate({
                                      ln,
                                      mode: allocMode,
                                      qte: parseInt(allocQte, 10) || 0,
                                    })
                                  }
                                  className={`min-h-[30px] rounded px-2.5 text-[11px] font-bold text-white disabled:opacity-40 ${
                                    allocMode === 'accorder' ? 'bg-green-600 hover:bg-green-700' : 'bg-amber-600 hover:bg-amber-700'
                                  }`}
                                >
                                  ✔ Valider
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAllocLineId(null)}
                                  className="min-h-[30px] px-1.5 text-[11px] text-gray-500 hover:text-ink"
                                >
                                  ✕
                                </button>
                              </div>
                            )}
                            {canEdit && openAddLineId === ln.id && (() => {
                              const entered = parseInt(addQte, 10) || 0;
                              const qtePrevue = Math.max(ln.quantite, ln.quantite_a_produire ?? ln.quantite);
                              const plannedSurplus = Math.max(0, (ln.quantite_a_produire ?? ln.quantite) - ln.quantite);
                              const totalAfter = qteRecue + entered;
                              const exceedsPlanned = entered > 0 && totalAfter > qtePrevue;
                              const surplusOver = totalAfter - qtePrevue;
                              const partCmdNow = Math.max(0, Math.min(entered, ln.quantite - qteRecue));
                              const partSurplusNow = Math.max(0, entered - partCmdNow);
                              const destLabel = ln.surplus_destination === 'semi_fini' ? 'Stock semi-fini' : 'Stock fini';
                              return (
                                <div className="mt-1.5 flex flex-col gap-2 rounded border border-brand/30 bg-surface p-2">
                                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-gray-600">
                                    <span>
                                      Cmd : <strong>{ln.quantite}</strong>
                                      {plannedSurplus > 0 && (
                                        <> · À prod. : <strong>{ln.quantite_a_produire}</strong> (surplus +{plannedSurplus} → {destLabel})</>
                                      )}
                                      {' · '}Déjà reçue : <strong>{qteRecue}</strong>
                                    </span>
                                    <span>Reste : <strong>{Math.max(0, qtePrevue - qteRecue)}</strong> (réception partielle possible)</span>
                                  </div>
                                  {entered > 0 && partSurplusNow > 0 && (
                                    <div className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] text-blue-900">
                                      Répartition réelle : <strong>{partCmdNow} pcs</strong> commande (Stock fini) + <strong>{partSurplusNow} pcs</strong> surplus → <strong>{destLabel}</strong>
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Input
                                      type="number"
                                      min={1}
                                      placeholder="Qté reçue"
                                      value={addQte}
                                      onChange={(e) => {
                                        setAddQte(e.target.value);
                                        setConfirmSurplus(false);
                                      }}
                                      className="!min-h-[34px] w-24 text-xs font-bold"
                                    />
                                    <Input
                                      placeholder="Note réception (optionnel)"
                                      value={addNote}
                                      onChange={(e) => setAddNote(e.target.value)}
                                      className="!min-h-[34px] min-w-[120px] flex-1 text-xs"
                                    />
                                  </div>

                                  {exceedsPlanned && (
                                    <div className="flex flex-col gap-1.5 rounded border border-amber-400 bg-amber-50 p-2 text-[11px] text-amber-950">
                                      <div className="font-bold">
                                        ⚠ Attention : la quantité totale reçue ({totalAfter} pcs) dépasse la quantité à produire ({qtePrevue} pcs) de +{surplusOver} pcs.
                                      </div>
                                      <Input
                                        value={addMotifSurplus}
                                        onChange={(e) => setAddMotifSurplus(e.target.value)}
                                        placeholder="Motif du dépassement (obligatoire)…"
                                        className="!min-h-[34px] bg-white text-xs"
                                      />
                                      <label className="flex items-center gap-2 font-semibold">
                                        <input
                                          type="checkbox"
                                          checked={confirmSurplus}
                                          onChange={(e) => setConfirmSurplus(e.target.checked)}
                                          className="h-4 w-4 accent-brand"
                                        />
                                        Je confirme vouloir ajouter ce dépassement au stock
                                      </label>
                                    </div>
                                  )}

                                  <div className="flex justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setOpenAddLineId(null)}
                                      className="min-h-[34px] rounded border border-gray-300 bg-white px-2.5 text-[11px] font-semibold text-gray-600"
                                    >
                                      Annuler
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        addReception.isPending ||
                                        entered <= 0 ||
                                        (exceedsPlanned && (!confirmSurplus || !addMotifSurplus.trim()))
                                      }
                                      onClick={() => addReception.mutate({ ln, alreadyRecue: qteRecue })}
                                      className="min-h-[34px] rounded bg-green-600 px-3 text-[11px] font-bold text-white hover:bg-green-700 disabled:opacity-40"
                                    >
                                      {addReception.isPending ? 'Enregistrement…' : '✔ Valider réception'}
                                    </button>
                                  </div>
                                </div>
                              );
                            })()}
                          </td>
                          <td className="px-2 py-1.5 text-center font-semibold text-gray-700">{ln.quantite}</td>
                          <td className="px-2 py-1.5 text-center">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-bold ${
                                Number(ln.qte_reservee ?? 0) >= ln.quantite
                                  ? 'bg-green-100 text-green-800'
                                  : Number(ln.qte_reservee ?? 0) > 0
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'text-gray-400'
                              }`}
                            >
                              {Number(ln.qte_reservee ?? 0)}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-center font-semibold text-blue-900">{qteProd}</td>
                          <td className="px-2 py-1.5 text-center font-bold text-emerald-800">{qteRecue}</td>
                          <td className="px-2 py-1.5 text-center">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-bold ${
                                hasMismatch ? 'bg-brand text-white' : 'bg-green-100 text-green-800'
                              }`}
                            >
                              {diff > 0 ? `+${diff}` : diff}
                            </span>
                          </td>
                          {canEdit && (
                            <td className="px-3 py-1.5 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1">
                                {Number(ln.qte_reservee ?? 0) < ln.quantite && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenAddLineId(null);
                                      setAllocMode('accorder');
                                      setAllocLineId(allocLineId === ln.id && allocMode === 'accorder' ? null : ln.id);
                                      setAllocQte(String(Math.max(1, ln.quantite - Number(ln.qte_reservee ?? 0))));
                                    }}
                                    className="rounded border border-green-500 bg-green-50 px-2 py-0.5 text-[11px] font-bold text-green-800 hover:bg-green-600 hover:text-white"
                                  >
                                    + Accorder
                                  </button>
                                )}
                                {Number(ln.qte_reservee ?? 0) > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenAddLineId(null);
                                      setAllocMode('retirer');
                                      setAllocLineId(allocLineId === ln.id && allocMode === 'retirer' ? null : ln.id);
                                      setAllocQte(String(Number(ln.qte_reservee ?? 0)));
                                    }}
                                    className="rounded border border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-900 hover:bg-amber-600 hover:text-white"
                                  >
                                    − Retirer
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAllocLineId(null);
                                    const opening = openAddLineId !== ln.id;
                                    setOpenAddLineId(opening ? ln.id : null);
                                    const restant = Math.max(1, Math.max(ln.quantite, ln.quantite_a_produire ?? ln.quantite) - qteRecue);
                                    setAddQte(opening ? String(restant) : '');
                                    setAddNote('');
                                    setAddMotifSurplus('');
                                    setConfirmSurplus(false);
                                    setClientReqId(opening ? `rec-${commandeId}-${ln.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` : '');
                                  }}
                                  className="rounded border border-brand bg-red-50 px-2 py-0.5 text-[11px] font-bold text-brand hover:bg-brand hover:text-white"
                                >
                                  {openAddLineId === ln.id ? '✕' : '+ Reçu'}
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

          {showHisto && (
            <div className="flex flex-col gap-1 rounded border border-gray-200 bg-surface/50 p-2.5">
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
      )}
    </div>
  );
}
