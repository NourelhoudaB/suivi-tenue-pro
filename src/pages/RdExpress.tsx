import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { DESTINATION_LABELS, isRdOrExpress } from '../lib/constants';
import { useCommandeImages } from '../lib/planJour';
import { formatDate, formatDateTime } from '../lib/format';
import {
  computeResteNonProduitCoupe,
  extractCoupeEntriesForCommande,
  matchCoupeQtyForLine,
  sortRdExpressByOrdoOrder,
  type CoupeReceivedEntry,
  type CoupeTaskLite,
} from '../lib/rdExpress';
import type { SemiFiniMouvement, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { ClearArticleImages, type PickedImage } from '../components/ImagePicker';
import { PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock } from '../components/CommandeNotesAndUpdate';
import { useToast } from '../components/Toast';

interface RdExpressLigne {
  id: string;
  taille: string;
  couleur: string;
  quantite: number;
  expedie: boolean;
  rd_express_qte_recue: number;
  rd_express_qte_faite: number;
  rd_express_qte_finition: number;
  rd_express_en_pause: boolean;
  rd_express_pause_at: string | null;
  rd_express_pause_motif: string;
  rd_express_pause_pour_ref: string;
  modeles?: { nom: string } | null;
}

interface RdExpressCommande {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  est_urgent?: boolean;
  chaine_production: string | null;
  rd_express_travail_fait: boolean;
  rd_express_finition: boolean;
  rd_express_priorite_active: boolean;
  rd_express_ordre: number | null;
  rd_express_recu_at: string | null;
  rd_express_recu_by: string | null;
  notes?: string | null;
  clients?: { nom: string } | null;
  commande_lignes?: RdExpressLigne[];
}

interface LineDraft {
  recue: number;
  faite: number;
  finition: number;
}

interface PauseTargetOption {
  value: string;
  label: string;
}

function clampQty(val: number, max: number) {
  if (!Number.isFinite(val) || val < 0) return 0;
  return Math.min(Math.round(val), max);
}

function priorityColor(ordre: number): string {
  if (ordre === 1) return 'bg-brand text-white';
  if (ordre === 2) return 'bg-amber-500 text-white';
  return 'bg-ink text-white';
}

function CompactQtyField({
  label,
  value,
  max,
  tone,
  onChange,
  onMax,
}: {
  label: string;
  value: number;
  max: number;
  tone: 'blue' | 'emerald' | 'green';
  onChange: (v: number) => void;
  onMax: () => void;
}) {
  const isFull = max > 0 && value >= max;
  const fullCls =
    tone === 'green'
      ? 'bg-green-600 text-white border-green-600'
      : tone === 'blue'
        ? 'bg-blue-600 text-white border-blue-600'
        : 'bg-emerald-600 text-white border-emerald-600';

  return (
    <div className="flex items-center justify-between gap-1.5 rounded-lg border border-gray-200 bg-surface/50 px-2.5 py-1.5">
      <span className="text-[11px] font-semibold text-gray-600">{label}</span>
      <div className="flex items-center gap-1">
        <input
          type="number"
          min={0}
          max={max}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-7 w-14 rounded border border-gray-300 bg-white px-1 text-center text-xs font-bold text-ink focus:border-brand focus:outline-none"
        />
        <span className="text-[11px] text-gray-400">/{max}</span>
        <button
          type="button"
          onClick={onMax}
          title={`Mettre ${label} à ${max}`}
          className={`h-7 rounded border px-2 text-[11px] font-bold transition-colors ${
            isFull ? fullCls : 'border-gray-300 bg-white text-ink hover:border-ink'
          }`}
        >
          ✓
        </button>
      </div>
    </div>
  );
}

function CommandeRdCard({
  commande,
  priorityOrdre,
  canOrganizePriorities,
  canMoveUp,
  canMoveDown,
  onTogglePriority,
  onMovePriority,
  coupeEntries,
  pauseTargetOptions,
  images,
  expanded,
  onToggleExpand,
  onSaved,
}: {
  commande: RdExpressCommande;
  priorityOrdre: number | null;
  canOrganizePriorities: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onTogglePriority: () => void;
  onMovePriority: (dir: -1 | 1) => void;
  coupeEntries: CoupeReceivedEntry[];
  pauseTargetOptions: PauseTargetOption[];
  images: PickedImage[];
  expanded: boolean;
  onToggleExpand: () => void;
  onSaved: (msg: string) => void;
}) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const lines = commande.commande_lignes ?? [];

  const initialDrafts = useMemo(() => {
    const out: Record<string, LineDraft> = {};
    for (const l of lines) {
      out[l.id] = {
        recue: Number(l.rd_express_qte_recue ?? 0),
        faite: Number(l.rd_express_qte_faite ?? 0),
        finition: Number(l.rd_express_qte_finition ?? 0),
      };
    }
    return out;
  }, [lines]);

  const [drafts, setDrafts] = useState<Record<string, LineDraft>>(initialDrafts);
  const [showCoupeDetails, setShowCoupeDetails] = useState(false);

  const [pauseLineId, setPauseLineId] = useState<string | null>(null);
  const [pauseRecue, setPauseRecue] = useState(0);
  const [pauseFinie, setPauseFinie] = useState(0);
  const [pausePourRef, setPausePourRef] = useState('');
  const [pauseMotif, setPauseMotif] = useState('');

  useEffect(() => {
    setDrafts(initialDrafts);
  }, [initialDrafts]);

  const dirty = useMemo(() => {
    for (const l of lines) {
      const d = drafts[l.id];
      if (!d) continue;
      if (
        d.recue !== Number(l.rd_express_qte_recue ?? 0) ||
        d.faite !== Number(l.rd_express_qte_faite ?? 0) ||
        d.finition !== Number(l.rd_express_qte_finition ?? 0)
      ) {
        return true;
      }
    }
    return false;
  }, [lines, drafts]);

  const totalPcs = lines.reduce((s, l) => s + l.quantite, 0);
  const recPcs = lines.reduce((s, l) => s + (drafts[l.id]?.recue ?? 0), 0);
  const donePcs = lines.reduce((s, l) => s + (drafts[l.id]?.faite ?? 0), 0);
  const finPcs = lines.reduce((s, l) => s + (drafts[l.id]?.finition ?? 0), 0);

  const pausedLines = lines.filter((l) => l.rd_express_en_pause);
  const pausedResteCoupe = pausedLines.reduce(
    (s, l) => s + computeResteNonProduitCoupe(Number(l.rd_express_qte_recue ?? 0), Number(l.rd_express_qte_faite ?? 0)),
    0,
  );

  const totalCoupePcs = useMemo(() => {
    const sumCoupe = coupeEntries.filter((e) => e.source === 'coupe').reduce((s, e) => s + e.quantite, 0);
    const sumEtiq = coupeEntries.filter((e) => e.source === 'etiquetage').reduce((s, e) => s + e.quantite, 0);
    return Math.max(sumCoupe, sumEtiq);
  }, [coupeEntries]);

  const allFin = totalPcs > 0 ? finPcs >= totalPcs : Boolean(commande.rd_express_finition);
  const destLabel = commande.chaine_production
    ? (DESTINATION_LABELS[commande.chaine_production] ?? commande.chaine_production)
    : '';

  const updateLineDraft = (line: RdExpressLigne, patch: Partial<LineDraft>) => {
    setDrafts((prev) => {
      const cur = prev[line.id] ?? { recue: 0, faite: 0, finition: 0 };
      const maxVal = Math.max(line.quantite, cur.recue, patch.recue ?? 0);
      const nextFin = patch.finition !== undefined ? clampQty(patch.finition, line.quantite) : cur.finition;
      let nextFaite = patch.faite !== undefined ? clampQty(patch.faite, line.quantite) : cur.faite;
      if (nextFin > nextFaite) nextFaite = nextFin;
      const finalFin = Math.min(nextFin, nextFaite);
      let nextRecue = patch.recue !== undefined ? clampQty(patch.recue, maxVal) : cur.recue;
      if (nextFaite > nextRecue && patch.recue === undefined) nextRecue = nextFaite;
      return {
        ...prev,
        [line.id]: { recue: nextRecue, faite: nextFaite, finition: finalFin },
      };
    });
  };

  const openPauseForm = (line: RdExpressLigne, coupeHint: number) => {
    const d = drafts[line.id] ?? {
      recue: Number(line.rd_express_qte_recue ?? 0),
      faite: Number(line.rd_express_qte_faite ?? 0),
      finition: Number(line.rd_express_qte_finition ?? 0),
    };
    const defaultRecue = d.recue > 0 ? d.recue : (coupeHint > 0 ? coupeHint : line.quantite);
    setPauseLineId(line.id);
    setPauseRecue(defaultRecue);
    setPauseFinie(Math.min(d.faite, defaultRecue));
    setPausePourRef(line.rd_express_pause_pour_ref || pauseTargetOptions[0]?.value || '');
    setPauseMotif(line.rd_express_pause_motif || 'Priorité donnée à un autre article');
  };

  const saveProgress = useMutation({
    mutationFn: async (targetDrafts: Record<string, LineDraft>) => {
      let increasedFin = false;
      for (const l of lines) {
        const d = targetDrafts[l.id] ?? { recue: 0, faite: 0, finition: 0 };
        const prevRec = Number(l.rd_express_qte_recue ?? 0);
        const prevFaite = Number(l.rd_express_qte_faite ?? 0);
        const prevFin = Number(l.rd_express_qte_finition ?? 0);
        if (d.recue !== prevRec || d.faite !== prevFaite || d.finition !== prevFin) {
          if (d.finition > prevFin) increasedFin = true;
          const { error } = await supabase
            .from('commande_lignes')
            .update({
              rd_express_qte_recue: d.recue,
              rd_express_qte_faite: d.faite,
              rd_express_qte_finition: d.finition,
            })
            .eq('id', l.id);
          if (error) throw new Error(error.message);
        }
      }

      const nextAllDone = lines.length > 0
        ? lines.every((l) => (targetDrafts[l.id]?.faite ?? 0) >= l.quantite)
        : Boolean(commande.rd_express_travail_fait);
      const nextAllFin = lines.length > 0
        ? lines.every((l) => (targetDrafts[l.id]?.finition ?? 0) >= l.quantite)
        : Boolean(commande.rd_express_finition);

      const { error: cmdErr } = await supabase
        .from('commandes')
        .update({
          rd_express_travail_fait: nextAllDone,
          rd_express_finition: nextAllFin,
        })
        .eq('id', commande.id);
      if (cmdErr) throw new Error(cmdErr.message);

      return { increasedFin, nextAllFin };
    },
    onSuccess: ({ increasedFin, nextAllFin }) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      onSaved(
        nextAllFin
          ? '✔ Commande descendue en finition — Ordo notifié'
          : increasedFin
            ? '✔ Envoi finition enregistré — Ordo notifié'
            : 'Enregistré ✔',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const confirmPause = useMutation({
    mutationFn: async (line: RdExpressLigne) => {
      const qRec = Math.max(0, Math.round(pauseRecue));
      const qFin = Math.max(0, Math.round(pauseFinie));
      if (qFin > qRec) throw new Error('Le fini/produit ne peut pas dépasser le reçu.');
      const nowIso = new Date().toISOString();
      const motifClean = pauseMotif.trim() || 'Priorité donnée à un autre article';
      const pourClean = pausePourRef.trim();

      const { error: lineErr } = await supabase
        .from('commande_lignes')
        .update({
          rd_express_qte_recue: qRec,
          rd_express_qte_faite: qFin,
          rd_express_en_pause: true,
          rd_express_pause_at: nowIso,
          rd_express_pause_motif: motifClean,
          rd_express_pause_pour_ref: pourClean,
        })
        .eq('id', line.id);
      if (lineErr) throw new Error(lineErr.message);

      await supabase
        .from('rd_express_pauses')
        .update({ statut: 'reprise', resumed_at: nowIso, resumed_by: profile?.id ?? null })
        .eq('commande_ligne_id', line.id)
        .eq('statut', 'en_pause');

      const { error: logErr } = await supabase.from('rd_express_pauses').insert({
        commande_id: commande.id,
        commande_ligne_id: line.id,
        article: line.modeles?.nom ?? 'Article',
        couleur: line.couleur ?? '',
        taille: line.taille ?? '',
        qte_commandee: line.quantite,
        qte_recue: qRec,
        qte_finie: qFin,
        priorite_pour_ref: pourClean,
        motif: motifClean,
        statut: 'en_pause',
        paused_by_nom: profile?.full_name ?? 'Chaîne Express',
      });
      if (logErr) throw new Error(logErr.message);

      return { reste: computeResteNonProduitCoupe(qRec, qFin) };
    },
    onSuccess: ({ reste }) => {
      setPauseLineId(null);
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['rd_express_pauses'] });
      onSaved(`⏸ En pause · ${reste} pcs restantes simplement coupées`);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const resumeLine = useMutation({
    mutationFn: async (line: RdExpressLigne) => {
      const nowIso = new Date().toISOString();
      const { error: lineErr } = await supabase
        .from('commande_lignes')
        .update({ rd_express_en_pause: false })
        .eq('id', line.id);
      if (lineErr) throw new Error(lineErr.message);

      await supabase
        .from('rd_express_pauses')
        .update({ statut: 'reprise', resumed_at: nowIso, resumed_by: profile?.id ?? null })
        .eq('commande_ligne_id', line.id)
        .eq('statut', 'en_pause');
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['rd_express_pauses'] });
      onSaved('▶ Travail repris ✔');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const confirmReception = useMutation({
    mutationFn: async () => {
      const nowIso = new Date().toISOString();
      const { error: cmdErr } = await supabase
        .from('commandes')
        .update({
          rd_express_recu_at: nowIso,
          rd_express_recu_by: profile?.id ?? null,
        })
        .eq('id', commande.id);
      if (cmdErr) throw new Error(cmdErr.message);

      // Pré-remplir rd_express_qte_recue sur les lignes encore à 0
      for (const l of lines) {
        if (Number(l.rd_express_qte_recue ?? 0) > 0) continue;
        const coupeHint = matchCoupeQtyForLine(
          { article: l.modeles?.nom ?? '', taille: l.taille, couleur: l.couleur },
          coupeEntries,
        );
        const qteRec = coupeHint > 0 ? Math.min(coupeHint, l.quantite) : l.quantite;
        await supabase
          .from('commande_lignes')
          .update({ rd_express_qte_recue: qteRec })
          .eq('id', l.id);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      onSaved('📦 Réception confirmée par R&D / Chaîne Express ✔');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const markAllFinition = () => {
    if (!window.confirm(`Descendre les ${totalPcs} pcs à la finition (${commande.reference}) ?`)) return;
    const next: Record<string, LineDraft> = {};
    for (const l of lines) {
      next[l.id] = { recue: Math.max(drafts[l.id]?.recue ?? 0, l.quantite), faite: l.quantite, finition: l.quantite };
    }
    setDrafts(next);
    saveProgress.mutate(next);
  };

  const resetAllToZero = () => {
    if (!window.confirm(`Remettre à 0 les quantités de ${commande.reference} ?`)) return;
    const next: Record<string, LineDraft> = {};
    for (const l of lines) {
      next[l.id] = { recue: 0, faite: 0, finition: 0 };
    }
    setDrafts(next);
    saveProgress.mutate(next);
  };

  const borderCls = allFin
    ? 'border-l-green-600'
    : pausedLines.length > 0
      ? 'border-l-amber-500'
      : priorityOrdre !== null || commande.est_urgent
        ? 'border-l-brand'
        : 'border-l-gray-300';

  return (
    <Card id={`fiche-rd-${commande.id}`} className={`fiche-card overflow-hidden !p-0 border-l-4 ${borderCls}`}>
      {/* EN-TÊTE COMPACT CLIQUABLE (1 ligne propre) */}
      <div
        role="button"
        tabIndex={0}
        onClick={onToggleExpand}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggleExpand();
          }
        }}
        className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-gray-50/70"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {priorityOrdre !== null && !allFin && (
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-black ${priorityColor(priorityOrdre)}`}
              title={`Priorité n°${priorityOrdre} (définie par Ordo)`}
            >
              {priorityOrdre}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-serif text-base font-bold text-ink">{commande.clients?.nom || 'Client'}</span>
              <span className="font-mono text-xs font-semibold text-gray-500">{commande.reference}</span>
              <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-bold text-gray-600">{destLabel}</span>
              {commande.rd_express_recu_at && (
                <span
                  className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-900"
                  title={`Reçue le ${formatDateTime(commande.rd_express_recu_at)}`}
                >
                  ✔ Reçue
                </span>
              )}
              {pausedLines.length > 0 && (
                <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white">
                  ⏸ Pause · {pausedResteCoupe} coupées
                </span>
              )}
              {allFin && (
                <span className="rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-bold text-green-800">
                  ✔ Finition
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-gray-500">
              <span>{totalPcs} pcs</span>
              {totalCoupePcs > 0 && <span className="font-semibold text-blue-800">✂️ Coupé : {totalCoupePcs}</span>}
              <span>Reçu : <strong className="text-ink">{recPcs}/{totalPcs}</strong></span>
              <span>Fini : <strong className="text-ink">{donePcs}/{totalPcs}</strong></span>
              {commande.date_livraison && <span>Liv. <strong className="text-ink">{formatDate(commande.date_livraison)}</strong></span>}
            </div>
          </div>
        </div>

        {/* Actions rapides en-tête : Réception R&D/Express + Ordre priorité Ordo */}
        <div className="no-print flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {!commande.rd_express_recu_at && !allFin && (
            <button
              type="button"
              disabled={confirmReception.isPending}
              onClick={() => confirmReception.mutate()}
              className="min-h-[30px] rounded-md bg-blue-600 px-2.5 text-[11px] font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {confirmReception.isPending ? '…' : '📦 Confirmer réception'}
            </button>
          )}
          {canOrganizePriorities && !allFin && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onTogglePriority}
                className={`min-h-[30px] rounded-md border px-2 text-[11px] font-bold transition-colors ${
                  commande.rd_express_priorite_active
                    ? 'border-brand bg-brand text-white'
                    : 'border-gray-300 bg-white text-gray-700 hover:border-brand hover:text-brand'
                }`}
                title="Activer / désactiver cette commande dans les priorités R&D / Chaîne Express"
              >
                {commande.rd_express_priorite_active ? '🎯 Priorité ON' : '+ Priorité'}
              </button>
              {commande.rd_express_priorite_active && (
                <>
                  <button
                    type="button"
                    disabled={!canMoveUp}
                    onClick={() => onMovePriority(-1)}
                    className="flex h-7 w-7 items-center justify-center rounded border border-gray-300 bg-white text-[11px] font-bold text-ink hover:border-ink disabled:opacity-30"
                    title="Monter dans l'ordre de priorité"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    disabled={!canMoveDown}
                    onClick={() => onMovePriority(1)}
                    className="flex h-7 w-7 items-center justify-center rounded border border-gray-300 bg-white text-[11px] font-bold text-ink hover:border-ink disabled:opacity-30"
                    title="Descendre dans l'ordre de priorité"
                  >
                    ▼
                  </button>
                </>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={onToggleExpand}
            className="px-1 text-xs font-bold text-gray-500"
            aria-label={expanded ? 'Replier' : 'Déplier'}
          >
            {expanded ? '▴' : '▾'}
          </button>
        </div>
      </div>

      {/* CONTENU DÉPLIÉ : ÉPURÉ ET STRUCTURÉ */}
      {expanded && (
        <div className="border-t border-gray-100 bg-white">
          {/* Barre d'outils secondaire (notes, photos, lots coupe, imprimer) */}
          <div className="flex flex-col gap-2 border-b border-gray-100 bg-surface/40 px-4 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {commande.rd_express_recu_at && (
                  <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-900">
                    📦 Reçue le {formatDateTime(commande.rd_express_recu_at)}
                  </span>
                )}
                {priorityOrdre !== null && (
                  <span className="rounded bg-red-50 px-2 py-0.5 font-semibold text-brand">
                    🎯 Priorité Ordo n°{priorityOrdre}
                  </span>
                )}
                {coupeEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowCoupeDetails((v) => !v)}
                    className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-900 hover:bg-blue-100"
                  >
                    ✂️ Reçus Coupe ({coupeEntries.length}) {showCoupeDetails ? '▴' : '▾'}
                  </button>
                )}
              </div>
              <div className="no-print">
                <PrintFicheBtn cardId={`fiche-rd-${commande.id}`} label="🖨 Imprimer" />
              </div>
            </div>

            {showCoupeDetails && coupeEntries.length > 0 && (
              <div className="flex flex-col gap-1 rounded-lg border border-blue-200 bg-white p-2 text-xs">
                {coupeEntries.map((e) => (
                  <div key={e.key} className="flex flex-wrap justify-between gap-2 border-b border-gray-100 pb-1 last:border-0 last:pb-0">
                    <span>
                      <strong>{e.quantite} pcs</strong> · {e.article}
                      {e.couleur ? ` · ${e.couleur}` : ''}
                      {e.taille ? ` · T.${e.taille}` : ''}
                    </span>
                    <span className="text-[11px] text-gray-500">{formatDate(e.date)}</span>
                  </div>
                ))}
              </div>
            )}

            <HighlightedNotesBlock commandeId={commande.id} legacyNote={commande.notes} allowAdd={false} collapseLegacy />

            {images.length > 0 && (
              <ClearArticleImages
                images={images}
                title={`${commande.reference} — ${commande.clients?.nom || 'Client'}`}
                label="Photos"
                printable
                compact
              />
            )}
          </div>

          {/* LISTE DES ARTICLES (1 bloc compact par article) */}
          <div className="divide-y divide-gray-100">
            {lines.map((l) => {
              const d = drafts[l.id] ?? { recue: 0, faite: 0, finition: 0 };
              const coupeHint = matchCoupeQtyForLine(
                { article: l.modeles?.nom ?? '', taille: l.taille, couleur: l.couleur },
                coupeEntries,
              );
              const resteNonProduit = computeResteNonProduitCoupe(d.recue, d.faite);
              const lineAllFin = d.finition >= l.quantite;
              const isPaused = Boolean(l.rd_express_en_pause);
              const isPauseFormOpen = pauseLineId === l.id;
              const pauseResteLive = computeResteNonProduitCoupe(pauseRecue, pauseFinie);

              return (
                <div key={l.id} className={`flex flex-col gap-2 px-4 py-3 ${isPaused ? 'bg-amber-50/40' : ''}`}>
                  {/* Titre article + Reste coupé + bouton Pause */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="rounded bg-ink px-1.5 py-0.5 font-bold text-white">{l.quantite}×</span>
                      <span className="text-sm font-bold text-ink">{l.modeles?.nom ?? 'Article'}</span>
                      <span className="text-gray-600">· T.{l.taille}</span>
                      {l.couleur && <span className="text-gray-600">· {l.couleur}</span>}
                      {coupeHint > 0 && (
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-bold text-blue-800">
                          ✂️ Coupé: {coupeHint}
                        </span>
                      )}
                      {d.recue > 0 && resteNonProduit > 0 && !isPaused && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">
                          Reste coupé : {resteNonProduit}
                        </span>
                      )}
                    </div>

                    {!lineAllFin && !isPaused && !isPauseFormOpen && (
                      <button
                        type="button"
                        onClick={() => openPauseForm(l, coupeHint)}
                        className="no-print rounded border border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                      >
                        ⏸ Pause
                      </button>
                    )}
                  </div>

                  {/* Encadré Pause actif (simple & clair) */}
                  {isPaused && !isPauseFormOpen && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-extrabold text-amber-950">⏸ EN PAUSE</span>
                        <span>Reçu : <strong>{d.recue}</strong></span>
                        <span>Fini : <strong>{d.faite}</strong></span>
                        <span className="rounded bg-amber-500 px-2 py-0.5 font-extrabold text-white">
                          Reste coupé : {resteNonProduit} pcs
                        </span>
                        {l.rd_express_pause_pour_ref && (
                          <span className="text-gray-700">Priorité → <strong>{l.rd_express_pause_pour_ref}</strong></span>
                        )}
                        {l.rd_express_pause_at && (
                          <span className="text-[11px] text-gray-500">({formatDateTime(l.rd_express_pause_at)})</span>
                        )}
                      </div>
                      <div className="no-print flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openPauseForm(l, coupeHint)}
                          className="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] font-semibold text-ink"
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          disabled={resumeLine.isPending}
                          onClick={() => resumeLine.mutate(l)}
                          className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
                        >
                          ▶ Reprendre
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Formulaire inline Pause */}
                  {isPauseFormOpen && (
                    <div className="no-print flex flex-col gap-2 rounded-lg border border-amber-400 bg-amber-50/80 p-3 text-xs">
                      <div className="grid gap-2 sm:grid-cols-3">
                        <div>
                          <label className="mb-0.5 block text-[11px] font-semibold text-gray-700">Reçu (coupe)</label>
                          <Input
                            type="number"
                            min={0}
                            value={pauseRecue}
                            onChange={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              setPauseRecue(v);
                              if (pauseFinie > v) setPauseFinie(v);
                            }}
                            className="!min-h-[34px] bg-white text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[11px] font-semibold text-gray-700">Fini &amp; produit</label>
                          <Input
                            type="number"
                            min={0}
                            max={pauseRecue}
                            value={pauseFinie}
                            onChange={(e) => setPauseFinie(Math.min(Math.max(0, Number(e.target.value) || 0), pauseRecue))}
                            className="!min-h-[34px] bg-white text-xs font-bold"
                          />
                        </div>
                        <div className="flex flex-col justify-end">
                          <div className="flex min-h-[34px] items-center justify-between rounded border border-amber-300 bg-white px-2.5 font-bold text-amber-950">
                            <span>Reste coupé :</span>
                            <span className="text-sm text-brand">{pauseResteLive} pcs</span>
                          </div>
                        </div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        {pauseTargetOptions.length > 0 ? (
                          <Select
                            value={pausePourRef}
                            onChange={(e) => setPausePourRef(e.target.value)}
                            className="!min-h-[34px] bg-white text-xs"
                          >
                            <option value="">Priorité donnée à…</option>
                            {pauseTargetOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </Select>
                        ) : (
                          <Input
                            value={pausePourRef}
                            onChange={(e) => setPausePourRef(e.target.value)}
                            placeholder="Priorité donnée à (réf / client)"
                            className="!min-h-[34px] bg-white text-xs"
                          />
                        )}
                        <Input
                          value={pauseMotif}
                          onChange={(e) => setPauseMotif(e.target.value)}
                          placeholder="Motif"
                          className="!min-h-[34px] bg-white text-xs"
                        />
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setPauseLineId(null)}
                          className="rounded border border-gray-300 bg-white px-3 py-1 text-xs font-semibold text-gray-700"
                        >
                          Annuler
                        </button>
                        <button
                          type="button"
                          disabled={confirmPause.isPending}
                          onClick={() => confirmPause.mutate(l)}
                          className="rounded bg-amber-600 px-3 py-1 text-xs font-bold text-white hover:bg-amber-700"
                        >
                          ⏸ Confirmer pause
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 3 champs compacts sur 1 seule ligne */}
                  <div className="grid gap-2 sm:grid-cols-3">
                    <CompactQtyField
                      label="Reçu"
                      value={d.recue}
                      max={Math.max(l.quantite, coupeHint)}
                      tone="blue"
                      onChange={(v) => updateLineDraft(l, { recue: v })}
                      onMax={() => updateLineDraft(l, { recue: coupeHint > 0 ? coupeHint : l.quantite })}
                    />
                    <CompactQtyField
                      label="Fini"
                      value={d.faite}
                      max={l.quantite}
                      tone="emerald"
                      onChange={(v) => updateLineDraft(l, { faite: v })}
                      onMax={() => updateLineDraft(l, { faite: l.quantite })}
                    />
                    <CompactQtyField
                      label="Finition"
                      value={d.finition}
                      max={l.quantite}
                      tone="green"
                      onChange={(v) => updateLineDraft(l, { finition: v })}
                      onMax={() => updateLineDraft(l, { faite: l.quantite, finition: l.quantite })}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* PIED DE CARTE MINIMALISTE */}
          {lines.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 bg-surface/40 px-4 py-2">
              <div className="flex items-center gap-2">
                {!allFin && (
                  <button
                    type="button"
                    disabled={saveProgress.isPending}
                    onClick={markAllFinition}
                    className="min-h-[32px] rounded bg-green-600 px-3 text-xs font-bold text-white hover:bg-green-700 disabled:opacity-40"
                  >
                    ✔ Tout en finition
                  </button>
                )}
                {(recPcs > 0 || donePcs > 0 || finPcs > 0) && (
                  <button
                    type="button"
                    disabled={saveProgress.isPending}
                    onClick={resetAllToZero}
                    className="min-h-[32px] rounded border border-gray-300 bg-white px-2.5 text-xs font-semibold text-gray-600 hover:border-brand hover:text-brand"
                  >
                    ↺ Remettre à 0
                  </button>
                )}
              </div>

              {dirty ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDrafts(initialDrafts)}
                    className="min-h-[32px] rounded border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-600"
                  >
                    Annuler
                  </button>
                  <Btn
                    type="button"
                    disabled={saveProgress.isPending}
                    onClick={() => saveProgress.mutate(drafts)}
                    className="!min-h-[32px] px-3 text-xs"
                  >
                    {saveProgress.isPending ? '…' : 'Enregistrer'}
                  </Btn>
                </div>
              ) : (
                <span className="text-[11px] text-gray-400">✔ À jour</span>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

export default function RdExpress() {
  const { hasAnyRole } = useAuth();
  const canOrganizePriorities = hasAnyRole(['ordo', 'responsable']);
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [destFilter, setDestFilter] = useState<'all' | 'chaine_express' | 'rd'>('all');
  const [stateFilter, setStateFilter] = useState<'a_valider' | 'priorites' | 'en_pause' | 'finition'>('a_valider');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  function toggleExpand(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'rd_express'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select(
          'id, reference, date_commande, date_livraison, est_urgent, chaine_production, rd_express_travail_fait, rd_express_finition, rd_express_priorite_active, rd_express_ordre, rd_express_recu_at, rd_express_recu_by, notes, clients(nom), commande_lignes(id, taille, couleur, quantite, expedie, rd_express_qte_recue, rd_express_qte_faite, rd_express_qte_finition, rd_express_en_pause, rd_express_pause_at, rd_express_pause_motif, rd_express_pause_pour_ref, modeles(nom))',
        )
        .in('chaine_production', ['rd', 'chaine_express'])
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as RdExpressCommande[];
    },
  });

  const cmdIds = useMemo(() => commandes.map((c) => c.id), [commandes]);

  const { data: coupeMouvements = [] } = useQuery({
    queryKey: ['semi_fini_mouvements', 'rd_express', cmdIds.join(',')],
    enabled: cmdIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_mouvements')
        .select('*')
        .in('commande_id', cmdIds)
        .in('type_mouvement', ['ajout', 'production', 'etiquete', 'remise_etiquetage'])
        .order('date_mouvement', { ascending: false })
        .limit(500);
      if (error) return [] as SemiFiniMouvement[];
      return (data ?? []) as SemiFiniMouvement[];
    },
  });

  const { data: coupeTasks = [] } = useQuery({
    queryKey: ['taches_jour', 'rd_express_coupe', cmdIds.join(',')],
    enabled: cmdIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, commande_id, statut, modele, date, tache_details(quantite_prevue, tissu_couleur, extras)')
        .eq('role_cible', 'coupe')
        .in('commande_id', cmdIds)
        .limit(300);
      if (error) return [] as CoupeTaskLite[];
      return (data ?? []) as unknown as CoupeTaskLite[];
    },
  });

  const { data: etiqTasks = [], isLoading: loadingTasks } = useQuery({
    queryKey: ['taches_jour', 'rd_express_standalone'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, date, titre, modele, statut, commande_id, tache_details(*), task_images(*)')
        .eq('role_cible', 'etiquetage')
        .is('commande_id', null)
        .order('date', { ascending: false })
        .limit(100);
      if (error) return [] as TacheJour[];
      return ((data ?? []) as unknown as TacheJour[]).filter((t) =>
        isRdOrExpress(t.tache_details?.extras?.etiquetage_destination),
      );
    },
  });

  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const toggleStandaloneTask = useMutation({
    mutationFn: async ({ task, patch }: { task: TacheJour; patch: Record<string, string> }) => {
      const nextExtras = { ...(task.tache_details?.extras ?? {}), ...patch };
      const { error } = await supabase.from('tache_details').update({ extras: nextExtras }).eq('tache_id', task.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast('Statut mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const sortedCommandes = useMemo(() => sortRdExpressByOrdoOrder(commandes), [commandes]);

  // Liste ordonnée des commandes prioritaires actives (cliquées par Ordo) : rang séquentiel strict 1, 2, 3…
  const activePriorityList = useMemo(
    () =>
      sortedCommandes.filter((c) => {
        const lines = c.commande_lignes ?? [];
        const tot = lines.reduce((s, l) => s + l.quantite, 0);
        const fn = lines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
        const isFullFin = tot > 0 ? fn >= tot : Boolean(c.rd_express_finition);
        return !isFullFin && Boolean(c.rd_express_priorite_active);
      }),
    [sortedCommandes],
  );

  const priorityOrderById = useMemo(() => {
    const map = new Map<string, number>();
    activePriorityList.forEach((c, idx) => map.set(c.id, idx + 1));
    return map;
  }, [activePriorityList]);

  const toggleOrdoPriority = useMutation({
    mutationFn: async (cmd: RdExpressCommande) => {
      const nextActive = !cmd.rd_express_priorite_active;
      const nextOrdre = nextActive ? activePriorityList.length + 1 : null;
      const { error } = await supabase
        .from('commandes')
        .update({
          rd_express_priorite_active: nextActive,
          rd_express_ordre: nextOrdre,
        })
        .eq('id', cmd.id);
      if (error) throw new Error(error.message);
      return nextActive;
    },
    onSuccess: (nextActive) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast(
        nextActive
          ? '🎯 Commande ajoutée aux priorités R&D / Chaîne Express ✔'
          : 'Retirée des priorités R&D / Chaîne Express',
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const moveOrdoPriority = useMutation({
    mutationFn: async ({ cmdId, dir }: { cmdId: string; dir: -1 | 1 }) => {
      const idx = activePriorityList.findIndex((c) => c.id === cmdId);
      const targetIdx = idx + dir;
      if (idx < 0 || targetIdx < 0 || targetIdx >= activePriorityList.length) return;
      const reordered = [...activePriorityList];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(targetIdx, 0, moved);
      for (let i = 0; i < reordered.length; i++) {
        const { error } = await supabase
          .from('commandes')
          .update({ rd_express_ordre: i + 1 })
          .eq('id', reordered[i].id);
        if (error) throw new Error(error.message);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast('Ordre de priorité mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const coupeEntriesByCmd = useMemo(() => {
    const map = new Map<string, CoupeReceivedEntry[]>();
    for (const c of sortedCommandes) {
      map.set(c.id, extractCoupeEntriesForCommande(c.id, coupeMouvements, coupeTasks));
    }
    return map;
  }, [sortedCommandes, coupeMouvements, coupeTasks]);

  const pauseTargetOptionsByCmd = useMemo(() => {
    const allOptions: { cmdId: string | null; value: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const c of sortedCommandes) {
      const val = `${c.reference} · ${c.clients?.nom ?? 'Client'}`;
      if (seen.has(val)) continue;
      seen.add(val);
      const ord = priorityOrderById.get(c.id);
      allOptions.push({ cmdId: c.id, value: val, label: ord ? `[${ord}] ${val}` : val });
    }
    return allOptions;
  }, [sortedCommandes, priorityOrderById]);

  const stats = useMemo(() => {
    let aValider = 0;
    let priorites = 0;
    let enPauseCmds = 0;
    let pausedResteCoupe = 0;
    let finition = 0;

    for (const c of sortedCommandes) {
      if (destFilter !== 'all' && c.chaine_production !== destFilter) continue;
      const lines = c.commande_lignes ?? [];
      const tot = lines.reduce((s, l) => s + l.quantite, 0);
      const fn = lines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
      const isFullFin = tot > 0 ? fn >= tot : Boolean(c.rd_express_finition);
      const hasPrio = !isFullFin && Boolean(c.rd_express_priorite_active);
      const cmdPaused = lines.filter((l) => l.rd_express_en_pause);

      if (hasPrio) priorites += 1;
      if (cmdPaused.length > 0) {
        enPauseCmds += 1;
        pausedResteCoupe += cmdPaused.reduce(
          (s, l) => s + computeResteNonProduitCoupe(Number(l.rd_express_qte_recue ?? 0), Number(l.rd_express_qte_faite ?? 0)),
          0,
        );
      }
      if (isFullFin) finition += 1;
      else aValider += 1;
    }

    return { aValider, priorites, enPauseCmds, pausedResteCoupe, finition };
  }, [sortedCommandes, destFilter]);

  const filteredCmds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedCommandes.filter((c) => {
      if (destFilter !== 'all' && c.chaine_production !== destFilter) return false;
      const lines = c.commande_lignes ?? [];
      const total = lines.reduce((s, l) => s + l.quantite, 0);
      const fin = lines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
      const isFullFin = total > 0 ? fin >= total : Boolean(c.rd_express_finition);
      const hasPrio = !isFullFin && Boolean(c.rd_express_priorite_active);
      const hasPause = lines.some((l) => l.rd_express_en_pause);

      if (stateFilter === 'finition' && !isFullFin) return false;
      if (stateFilter === 'a_valider' && isFullFin) return false;
      if (stateFilter === 'priorites' && !hasPrio) return false;
      if (stateFilter === 'en_pause' && !hasPause) return false;

      if (!q) return true;
      const hay = `${c.reference} ${c.clients?.nom ?? ''} ${lines.map((l) => `${l.modeles?.nom ?? ''} ${l.couleur} ${l.taille}`).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [sortedCommandes, search, destFilter, stateFilter]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return etiqTasks.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      const dest = ex.etiquetage_destination;
      const fin = ex.rd_express_finition === '1';
      if (destFilter !== 'all' && dest !== destFilter) return false;
      if (stateFilter === 'finition' && !fin) return false;
      if (stateFilter === 'en_pause' || stateFilter === 'priorites') return false;
      if (stateFilter === 'a_valider' && fin) return false;
      if (!q) return true;
      return `${t.titre} ${t.modele}`.toLowerCase().includes(q);
    });
  }, [etiqTasks, search, destFilter, stateFilter]);

  const isLoading = loadingCmds || loadingTasks;
  const totalCount = filteredCmds.length + filteredTasks.length;

  return (
    <div className="flex flex-col gap-3">
      <PageTitle>Chaîne Express &amp; R&amp;D</PageTitle>

      {/* Barre unique recherche + 4 onglets essentiels */}
      <div className="flex flex-col gap-2 rounded-xl border border-gray-200 bg-white p-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            type="search"
            placeholder="Rechercher client, réf, article…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!min-h-[36px] flex-1 text-xs"
          />
          <div className="inline-flex rounded-lg border border-gray-200 bg-surface p-0.5">
            {([
              ['all', 'Toutes'],
              ['chaine_express', 'Express'],
              ['rd', 'R&D'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setDestFilter(v)}
                className={`min-h-[30px] rounded-md px-2.5 text-xs font-semibold ${
                  destFilter === v ? 'bg-brand text-white' : 'text-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {([
            ['a_valider', `À traiter (${stats.aValider})`],
            ['priorites', `Priorités (${stats.priorites})`],
            ['en_pause', `⏸ En pause (${stats.enPauseCmds}${stats.pausedResteCoupe > 0 ? ` · ${stats.pausedResteCoupe} coupées` : ''})`],
            ['finition', `✔ Terminées (${stats.finition})`],
          ] as const).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              onClick={() => setStateFilter(v)}
              className={`min-h-[30px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                stateFilter === v
                  ? 'border-ink bg-ink text-white'
                  : v === 'en_pause' && stats.enPauseCmds > 0
                    ? 'border-amber-400 bg-amber-50 text-amber-950'
                    : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Spinner />
      ) : totalCount === 0 ? (
        <Empty text="Aucune commande dans cette vue." />
      ) : (
        <div className="flex flex-col gap-2.5">
          {filteredCmds.map((c) => {
            const ord = priorityOrderById.get(c.id) ?? null;
            return (
              <CommandeRdCard
                key={c.id}
                commande={c}
                priorityOrdre={ord}
                canOrganizePriorities={canOrganizePriorities}
                canMoveUp={ord !== null && ord > 1}
                canMoveDown={ord !== null && ord < activePriorityList.length}
                onTogglePriority={() => toggleOrdoPriority.mutate(c)}
                onMovePriority={(dir) => moveOrdoPriority.mutate({ cmdId: c.id, dir })}
                coupeEntries={coupeEntriesByCmd.get(c.id) ?? []}
                pauseTargetOptions={pauseTargetOptionsByCmd
                  .filter((opt) => opt.cmdId !== c.id)
                  .map(({ value, label }) => ({ value, label }))}
                images={(imagesByCmd?.[c.id] ?? []).map((im) => ({
                  source: im.source,
                  url: im.url,
                  titre: im.titre,
                  produit_url: im.produit_url,
                }))}
                expanded={expandedIds.has(c.id)}
                onToggleExpand={() => toggleExpand(c.id)}
                onSaved={(msg) => toast(msg, 'ok')}
              />
            );
          })}

          {filteredTasks.map((t) => {
            const ex = t.tache_details?.extras ?? {};
            const dest = ex.etiquetage_destination ?? '';
            const destLabel = DESTINATION_LABELS[dest] ?? dest;
            const fait = ex.rd_express_travail_fait === '1';
            const fin = ex.rd_express_finition === '1';
            const qteTotal = Number(ex.qte_etiquetee || t.tache_details?.quantite_prevue || 0);
            return (
              <Card key={t.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                <div>
                  <span className="font-bold text-ink">{t.titre}</span>
                  <span className="ml-2 rounded bg-surface px-1.5 py-0.5 text-[10px] font-bold text-gray-600">{destLabel}</span>
                  <span className="ml-2 text-gray-500">{formatDate(t.date)}{qteTotal > 0 ? ` · ${qteTotal} pcs` : ''}</span>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={fait}
                      onChange={(e) => toggleStandaloneTask.mutate({ task: t, patch: { rd_express_travail_fait: e.target.checked ? '1' : '' } })}
                      className="h-4 w-4 accent-emerald-600"
                    />
                    Fait
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-green-800">
                    <input
                      type="checkbox"
                      checked={fin}
                      onChange={(e) =>
                        toggleStandaloneTask.mutate({
                          task: t,
                          patch: {
                            rd_express_finition: e.target.checked ? '1' : '',
                            ...(e.target.checked ? { rd_express_travail_fait: '1' } : {}),
                          },
                        })
                      }
                      className="h-4 w-4 accent-green-600"
                    />
                    Finition
                  </label>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
