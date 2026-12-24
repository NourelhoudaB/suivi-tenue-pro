import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { DESTINATION_LABELS, isRdOrExpress } from '../lib/constants';
import { useCommandeImages } from '../lib/planJour';
import { formatDate, formatDateTime } from '../lib/format';
import {
  buildActivePriorityLookup,
  computeResteNonProduitCoupe,
  extractCoupeEntriesForCommande,
  getCommandePriorityMission,
  matchCoupeQtyForLine,
  rankActiveMissions,
  sortRdExpressCommandes,
  type ActivePriorityEntry,
  type CoupeReceivedEntry,
  type CoupeTaskLite,
} from '../lib/rdExpress';
import type { SemiFiniMouvement, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { ClearArticleImages, type PickedImage } from '../components/ImagePicker';
import { PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge } from '../components/CommandeNotesAndUpdate';
import { useActiveMissionsJour } from '../components/MissionDuJourBanner';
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
  notes?: string | null;
  last_update_at?: string | null;
  last_update_by?: string | null;
  last_update_role?: string | null;
  last_update_summary?: string | null;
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

function QtyStepper({
  label,
  value,
  max,
  accent,
  allLabel = 'Tout',
  onChange,
  onAll,
}: {
  label: string;
  value: number;
  max: number;
  accent: 'blue' | 'emerald' | 'green';
  allLabel?: string;
  onChange: (next: number) => void;
  onAll: () => void;
}) {
  const isFull = value >= max && max > 0;
  const activeAllCls =
    accent === 'green'
      ? 'border-green-600 bg-green-600 text-white'
      : accent === 'blue'
        ? 'border-blue-600 bg-blue-600 text-white'
        : 'border-emerald-600 bg-emerald-600 text-white';

  return (
    <div className="flex flex-col gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{label}</span>
        <span className="text-[11px] font-bold text-ink">
          {value} <span className="font-normal text-gray-400">/ {max}</span>
        </span>
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(value - 1)}
          disabled={value <= 0}
          aria-label={`Diminuer ${label}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-200 bg-surface text-sm font-bold text-ink hover:border-gray-400 disabled:opacity-35"
        >
          −
        </button>
        <input
          type="number"
          min={0}
          max={max}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-8 w-full min-w-[44px] rounded border border-gray-200 bg-white px-1 text-center text-xs font-bold text-ink focus:border-brand focus:outline-none"
        />
        <button
          type="button"
          onClick={() => onChange(value + 1)}
          disabled={value >= max}
          aria-label={`Augmenter ${label}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-200 bg-surface text-sm font-bold text-ink hover:border-gray-400 disabled:opacity-35"
        >
          +
        </button>
        <button
          type="button"
          onClick={onAll}
          className={`h-8 shrink-0 rounded border px-2 text-[11px] font-bold transition-colors ${
            isFull ? activeAllCls : 'border-gray-200 bg-surface text-ink hover:border-gray-400'
          }`}
        >
          {allLabel}
        </button>
      </div>
    </div>
  );
}

function CommandeRdCard({
  commande,
  priorityEntry,
  coupeEntries,
  pauseTargetOptions,
  images,
  onSaved,
}: {
  commande: RdExpressCommande;
  priorityEntry: ActivePriorityEntry | null;
  coupeEntries: CoupeReceivedEntry[];
  pauseTargetOptions: PauseTargetOption[];
  images: PickedImage[];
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

  // Formulaire inline de mise en pause sur un article précis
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
  const resteCoupeTotal = lines.reduce(
    (s, l) => s + computeResteNonProduitCoupe(drafts[l.id]?.recue ?? 0, drafts[l.id]?.faite ?? 0),
    0,
  );
  const donePct = totalPcs > 0 ? Math.round((donePcs / totalPcs) * 100) : 0;
  const finPct = totalPcs > 0 ? Math.round((finPcs / totalPcs) * 100) : 0;

  const pausedLines = lines.filter((l) => l.rd_express_en_pause);
  const pausedResteCoupe = pausedLines.reduce(
    (s, l) => s + computeResteNonProduitCoupe(Number(l.rd_express_qte_recue ?? 0), Number(l.rd_express_qte_faite ?? 0)),
    0,
  );

  const totalCoupeEntriesPcs = useMemo(() => {
    const sumCoupe = coupeEntries.filter((e) => e.source === 'coupe').reduce((s, e) => s + e.quantite, 0);
    const sumEtiq = coupeEntries.filter((e) => e.source === 'etiquetage').reduce((s, e) => s + e.quantite, 0);
    return Math.max(sumCoupe, sumEtiq);
  }, [coupeEntries]);

  const allDone = totalPcs > 0 ? donePcs >= totalPcs : Boolean(commande.rd_express_travail_fait);
  const allFin = totalPcs > 0 ? finPcs >= totalPcs : Boolean(commande.rd_express_finition);
  const partialFin = !allFin && finPcs > 0;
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
          ? '✔ Commande complète descendue à la finition — Ordo notifié !'
          : increasedFin
            ? '✔ Envoi partiel à la finition enregistré — Ordo notifié !'
            : 'Avancement enregistré ✔',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const confirmPause = useMutation({
    mutationFn: async (line: RdExpressLigne) => {
      const qRec = Math.max(0, Math.round(pauseRecue));
      const qFin = Math.max(0, Math.round(pauseFinie));
      if (qFin > qRec) {
        throw new Error('La quantité finie/produite ne peut pas dépasser la quantité reçue.');
      }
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

      // Clôturer une éventuelle pause précédente active avant d'enregistrer la nouvelle situation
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

      return { qRec, qFin, reste: computeResteNonProduitCoupe(qRec, qFin) };
    },
    onSuccess: ({ reste }) => {
      setPauseLineId(null);
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['rd_express_pauses'] });
      onSaved(`⏸ Article mis en pause · ${reste} pcs restantes simplement coupées (Ordo notifié)`);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const resumeLine = useMutation({
    mutationFn: async (line: RdExpressLigne) => {
      const nowIso = new Date().toISOString();
      const { error: lineErr } = await supabase
        .from('commande_lignes')
        .update({
          rd_express_en_pause: false,
        })
        .eq('id', line.id);
      if (lineErr) throw new Error(lineErr.message);

      await supabase
        .from('rd_express_pauses')
        .update({
          statut: 'reprise',
          resumed_at: nowIso,
          resumed_by: profile?.id ?? null,
        })
        .eq('commande_ligne_id', line.id)
        .eq('statut', 'en_pause');
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['rd_express_pauses'] });
      onSaved('▶ Travail repris sur cet article ✔');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const markAllReceived = () => {
    const next: Record<string, LineDraft> = {};
    for (const l of lines) {
      const cur = drafts[l.id] ?? { recue: 0, faite: 0, finition: 0 };
      const coupeHint = matchCoupeQtyForLine(
        { article: l.modeles?.nom ?? '', taille: l.taille, couleur: l.couleur },
        coupeEntries,
      );
      const targetRec = Math.max(cur.recue, coupeHint > 0 ? Math.min(coupeHint, l.quantite) : l.quantite);
      next[l.id] = { ...cur, recue: targetRec };
    }
    setDrafts(next);
    saveProgress.mutate(next);
  };

  const markAllDone = () => {
    if (!window.confirm(`Marquer les ${totalPcs} pièces comme FINIES / PRODUITES pour ${commande.reference} ?`)) return;
    const next: Record<string, LineDraft> = {};
    for (const l of lines) {
      const cur = drafts[l.id] ?? { recue: 0, faite: 0, finition: 0 };
      next[l.id] = { recue: Math.max(cur.recue, l.quantite), faite: l.quantite, finition: cur.finition };
    }
    setDrafts(next);
    saveProgress.mutate(next);
  };

  const markAllFinition = () => {
    if (!window.confirm(`Descendre toutes les ${totalPcs} pièces à la FINITION pour ${commande.reference} (Ordo sera notifié) ?`)) return;
    const next: Record<string, LineDraft> = {};
    for (const l of lines) {
      next[l.id] = { recue: Math.max(drafts[l.id]?.recue ?? 0, l.quantite), faite: l.quantite, finition: l.quantite };
    }
    setDrafts(next);
    saveProgress.mutate(next);
  };

  const resetAllToZero = () => {
    if (!window.confirm(`Remettre à 0 toutes les quantités (reçu, fini, finition) de ${commande.reference} ?`)) return;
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
      : priorityEntry || commande.est_urgent
        ? 'border-l-red-600'
        : partialFin
          ? 'border-l-blue-600'
          : 'border-l-brand';

  return (
    <Card
      id={`fiche-rd-${commande.id}`}
      className={`fiche-card overflow-hidden !p-0 border-l-4 ${borderCls}`}
    >
      {/* ZONE 1 : En-tête commande + priorité + coupe + progression */}
      <div className="flex flex-col gap-3 border-b border-gray-200 bg-surface/50 px-4 py-3.5">
        <LastUpdateBadge
          at={commande.last_update_at}
          by={commande.last_update_by}
          role={commande.last_update_role}
          summary={commande.last_update_summary}
        />
        <HighlightedNotesBlock commandeId={commande.id} legacyNote={commande.notes} />

        {/* Bandeau Priorité active avec gros numéro 1, 2, 3… */}
        {(priorityEntry || commande.est_urgent) && !allFin && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs">
            <div className="flex items-center gap-2.5">
              {priorityEntry ? (
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sm font-black text-white shadow-sm ${
                    priorityEntry.ordre === 1
                      ? 'bg-brand'
                      : priorityEntry.ordre === 2
                        ? 'bg-amber-500'
                        : 'bg-ink'
                  }`}
                >
                  {priorityEntry.ordre}
                </span>
              ) : (
                <span className="rounded bg-brand px-2 py-0.5 text-[11px] font-black uppercase text-white">
                  Urgent
                </span>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-extrabold text-red-950">
                  {priorityEntry ? `Priorité n°${priorityEntry.ordre}` : 'Commande urgente'}
                </span>
                {priorityEntry?.mission.objectif && (
                  <span className="text-red-900">— {priorityEntry.mission.objectif}</span>
                )}
              </div>
            </div>
            {commande.date_livraison && (
              <span className="text-[11px] font-bold text-red-800">
                Livraison : {formatDate(commande.date_livraison)}
              </span>
            )}
          </div>
        )}

        {/* Bandeau résumé Pause si un ou plusieurs articles sont en pause */}
        {pausedLines.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            <span className="font-bold">
              ⏸ {pausedLines.length} article{pausedLines.length > 1 ? 's' : ''} en pause
            </span>
            <span className="rounded-full bg-amber-200/80 px-2.5 py-0.5 text-[11px] font-bold text-amber-950">
              {pausedResteCoupe} pcs restantes non produites (simplement coupées)
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-serif text-lg font-bold text-ink">{commande.clients?.nom || 'Client'}</h3>
              <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">
                {destLabel}
              </span>
              {totalCoupeEntriesPcs > 0 && (
                <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-900">
                  ✂️ Coupe : {totalCoupeEntriesPcs} pcs
                </span>
              )}
              {allFin ? (
                <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-[11px] font-bold text-green-800">
                  ✔ Tout en finition
                </span>
              ) : partialFin ? (
                <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-blue-900">
                  Partiel en finition
                </span>
              ) : allDone ? (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                  ✔ Fait · En attente finition
                </span>
              ) : (
                <span className="rounded-full bg-gray-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-gray-700">
                  En cours
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500">
              <span className="font-mono font-medium text-gray-700">{commande.reference}</span>
              <span>· {totalPcs} pcs ({lines.length} article{lines.length > 1 ? 's' : ''})</span>
              {commande.date_livraison && (
                <span>· Livraison : <strong className="text-ink">{formatDate(commande.date_livraison)}</strong></span>
              )}
            </div>
          </div>

          <div className="no-print flex shrink-0 items-center gap-1.5">
            {coupeEntries.length > 0 && (
              <button
                type="button"
                onClick={() => setShowCoupeDetails((v) => !v)}
                className="min-h-[34px] rounded border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-bold text-blue-900 hover:bg-blue-100"
              >
                ✂️ Lots Coupe ({coupeEntries.length}) {showCoupeDetails ? '▴' : '▾'}
              </button>
            )}
            <PrintFicheBtn cardId={`fiche-rd-${commande.id}`} label="🖨 Imprimer" />
          </div>
        </div>

        {/* Détail des lots reçus d'après Coupe (repliable) */}
        {showCoupeDetails && coupeEntries.length > 0 && (
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-2.5 text-xs">
            <div className="mb-1.5 font-bold text-blue-950">
              ✂️ Articles coupés / envoyés vers Chaîne Express
            </div>
            <div className="flex flex-col gap-1">
              {coupeEntries.map((e) => (
                <div
                  key={e.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-100 bg-white px-2.5 py-1.5"
                >
                  <div>
                    <strong className="text-ink">{e.quantite} pcs</strong> · {e.article}
                    {e.couleur ? ` · ${e.couleur}` : ''}
                    {e.taille ? ` · T.${e.taille}` : ''}
                  </div>
                  <span className="text-[11px] text-gray-500">
                    {formatDate(e.date)} · {e.source === 'coupe' ? 'Coupe' : 'Étiquetage'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {images.length > 0 && (
          <ClearArticleImages
            images={images}
            title={`${commande.reference} — ${commande.clients?.nom || 'Client'} (${destLabel})`}
            label="🖼 Photos de l’article (haute clarté · imprimables)"
            printable
          />
        )}

        {/* Barre de progression & résumé chiffré clair */}
        {totalPcs > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] font-semibold">
              <span className="text-blue-800">
                Reçu coupe : <strong>{recPcs}/{totalPcs}</strong>
              </span>
              <span className="text-gray-700">
                Fini / produit : <strong className="text-ink">{donePcs}/{totalPcs}</strong> ({donePct}%)
              </span>
              {resteCoupeTotal > 0 && (
                <span className="text-amber-800">
                  Reste coupé : <strong>{resteCoupeTotal} pcs</strong>
                </span>
              )}
              <span className="text-green-700">
                Finition : <strong>{finPcs}/{totalPcs}</strong> ({finPct}%)
              </span>
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-gray-200">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-amber-400 transition-all duration-300"
                style={{ width: `${donePct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-green-600 transition-all duration-300"
                style={{ width: `${finPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* ZONE 2 : Liste structurée des articles */}
      {lines.length > 0 && (
        <div className="divide-y divide-gray-100 bg-white">
          {lines.map((l) => {
            const d = drafts[l.id] ?? { recue: 0, faite: 0, finition: 0 };
            const coupeHint = matchCoupeQtyForLine(
              { article: l.modeles?.nom ?? '', taille: l.taille, couleur: l.couleur },
              coupeEntries,
            );
            const resteNonProduit = computeResteNonProduitCoupe(d.recue, d.faite);
            const lineAllFin = d.finition >= l.quantite;
            const linePartialFin = d.finition > 0 && d.finition < l.quantite;
            const lineAllDone = d.faite >= l.quantite;
            const isPaused = Boolean(l.rd_express_en_pause);
            const isPauseFormOpen = pauseLineId === l.id;
            const pauseResteLive = computeResteNonProduitCoupe(pauseRecue, pauseFinie);

            return (
              <div
                key={l.id}
                className={`flex flex-col gap-2.5 px-4 py-3 ${
                  isPaused
                    ? 'bg-amber-50/50'
                    : lineAllFin
                      ? 'bg-green-50/35'
                      : linePartialFin
                        ? 'bg-blue-50/25'
                        : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded bg-ink px-1.5 text-xs font-bold text-white">
                      {l.quantite}×
                    </span>
                    <span className="text-sm font-semibold text-ink">{l.modeles?.nom ?? 'Article'}</span>
                    <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-medium text-gray-700">
                      T. {l.taille}
                    </span>
                    {l.couleur && (
                      <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-medium text-gray-700">
                        {l.couleur}
                      </span>
                    )}
                    {coupeHint > 0 && (
                      <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-800">
                        ✂️ Coupé : {coupeHint} pcs
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {isPaused ? (
                      <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-bold text-white">
                        ⏸ EN PAUSE · {resteNonProduit} coupées restantes
                      </span>
                    ) : (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          lineAllFin
                            ? 'bg-green-100 text-green-800'
                            : linePartialFin
                              ? 'bg-blue-100 text-blue-900'
                              : lineAllDone
                                ? 'bg-amber-100 text-amber-900'
                                : d.recue > 0
                                  ? 'bg-blue-50 text-blue-800'
                                  : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        {lineAllFin
                          ? '✔ Tout en finition'
                          : linePartialFin
                            ? `${d.finition}/${l.quantite} en finition`
                            : lineAllDone
                              ? '✔ Fait'
                              : d.faite > 0
                                ? `${d.faite}/${l.quantite} faites`
                                : d.recue > 0
                                  ? `Reçu ${d.recue} · ${resteNonProduit} à produire`
                                  : 'À faire'}
                      </span>
                    )}

                    {!lineAllFin && !isPaused && !isPauseFormOpen && (
                      <button
                        type="button"
                        onClick={() => openPauseForm(l, coupeHint)}
                        className="no-print min-h-[28px] rounded border border-amber-400 bg-amber-50 px-2.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                      >
                        ⏸ Mettre en pause
                      </button>
                    )}
                  </div>
                </div>

                {/* Encadré Pause active sur cet article */}
                {isPaused && !isPauseFormOpen && (
                  <div className="flex flex-col gap-2 rounded-lg border-2 border-amber-400 bg-white p-3 text-xs shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-amber-950">
                        ⏸ Travail en pause
                        {l.rd_express_pause_at ? ` · depuis ${formatDateTime(l.rd_express_pause_at)}` : ''}
                      </div>
                      <div className="no-print flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openPauseForm(l, coupeHint)}
                          className="min-h-[30px] rounded border border-gray-300 bg-surface px-2.5 text-[11px] font-semibold text-ink hover:border-gray-500"
                        >
                          ✎ Modifier
                        </button>
                        <button
                          type="button"
                          disabled={resumeLine.isPending}
                          onClick={() => resumeLine.mutate(l)}
                          className="min-h-[30px] rounded bg-emerald-600 px-3 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
                        >
                          ▶ Reprendre
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded border border-blue-200 bg-blue-50/50 px-2.5 py-1.5 text-center">
                        <div className="text-[10px] font-semibold uppercase text-blue-800">Reçu (coupe)</div>
                        <div className="text-base font-bold text-blue-950">{d.recue} pcs</div>
                      </div>
                      <div className="rounded border border-emerald-200 bg-emerald-50/50 px-2.5 py-1.5 text-center">
                        <div className="text-[10px] font-semibold uppercase text-emerald-800">Fini &amp; produit</div>
                        <div className="text-base font-bold text-emerald-950">{d.faite} pcs</div>
                      </div>
                      <div className="rounded border-2 border-amber-400 bg-amber-100/70 px-2.5 py-1.5 text-center">
                        <div className="text-[10px] font-bold uppercase text-amber-950">Reste coupé</div>
                        <div className="text-base font-extrabold text-amber-950">{resteNonProduit} pcs</div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-700">
                      {l.rd_express_pause_pour_ref && (
                        <span>
                          Priorité donnée à : <strong className="text-ink">{l.rd_express_pause_pour_ref}</strong>
                        </span>
                      )}
                      {l.rd_express_pause_motif && (
                        <span>Motif : <em>{l.rd_express_pause_motif}</em></span>
                      )}
                    </div>
                  </div>
                )}

                {/* Formulaire inline de mise en pause */}
                {isPauseFormOpen && (
                  <div className="no-print flex flex-col gap-2.5 rounded-lg border-2 border-amber-400 bg-amber-50/70 p-3 text-xs">
                    <div className="font-bold text-amber-950">
                      ⏸ Mettre en pause pour donner la priorité à un autre article
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-gray-700">
                          Quantité reçue d&apos;après coupe
                        </label>
                        <Input
                          type="number"
                          min={0}
                          value={pauseRecue}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            setPauseRecue(v);
                            if (pauseFinie > v) setPauseFinie(v);
                          }}
                          className="!min-h-[38px] bg-white text-sm font-bold"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-gray-700">
                          Quantité finie &amp; produite
                        </label>
                        <Input
                          type="number"
                          min={0}
                          max={pauseRecue}
                          value={pauseFinie}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            setPauseFinie(Math.min(v, pauseRecue));
                          }}
                          className="!min-h-[38px] bg-white text-sm font-bold"
                        />
                      </div>
                    </div>

                    {/* Calcul automatique mis en avant */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2">
                      <span className="font-semibold text-gray-700">
                        Reste non produit (encore simplement coupé) :
                      </span>
                      <span className="rounded-full bg-amber-500 px-3 py-0.5 text-sm font-extrabold text-white">
                        {pauseResteLive} pcs
                      </span>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-gray-700">
                          Priorité donnée à (commande / article)
                        </label>
                        {pauseTargetOptions.length > 0 ? (
                          <Select
                            value={pausePourRef}
                            onChange={(e) => setPausePourRef(e.target.value)}
                            className="!min-h-[38px] bg-white text-xs"
                          >
                            <option value="">— Choisir une commande prioritaire —</option>
                            {pauseTargetOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <Input
                            value={pausePourRef}
                            onChange={(e) => setPausePourRef(e.target.value)}
                            placeholder="Ex: CMD-245 · Client X"
                            className="!min-h-[38px] bg-white text-xs"
                          />
                        )}
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-gray-700">
                          Note / motif
                        </label>
                        <Input
                          value={pauseMotif}
                          onChange={(e) => setPauseMotif(e.target.value)}
                          placeholder="Priorité donnée à un autre article"
                          className="!min-h-[38px] bg-white text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setPauseLineId(null)}
                        className="min-h-[36px] rounded border border-gray-300 bg-white px-3 text-xs font-semibold text-gray-700"
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        disabled={confirmPause.isPending}
                        onClick={() => confirmPause.mutate(l)}
                        className="min-h-[36px] rounded bg-amber-600 px-4 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-40"
                      >
                        {confirmPause.isPending ? 'Enregistrement…' : '⏸ Confirmer la pause'}
                      </button>
                    </div>
                  </div>
                )}

                {/* 3 compteurs clairs : Reçu (après coupe) · Fini / Produit · Descendu finition */}
                <div className="grid gap-2 sm:grid-cols-3">
                  <QtyStepper
                    label="Reçu (coupe)"
                    value={d.recue}
                    max={Math.max(l.quantite, coupeHint)}
                    accent="blue"
                    allLabel={coupeHint > 0 && coupeHint !== l.quantite ? `Coupé (${coupeHint})` : 'Tout'}
                    onChange={(v) => updateLineDraft(l, { recue: v })}
                    onAll={() => updateLineDraft(l, { recue: coupeHint > 0 ? coupeHint : l.quantite })}
                  />
                  <QtyStepper
                    label="Fini / produit"
                    value={d.faite}
                    max={l.quantite}
                    accent="emerald"
                    onChange={(v) => updateLineDraft(l, { faite: v })}
                    onAll={() => updateLineDraft(l, { faite: l.quantite })}
                  />
                  <QtyStepper
                    label="Descendu finition"
                    value={d.finition}
                    max={l.quantite}
                    accent="green"
                    onChange={(v) => updateLineDraft(l, { finition: v })}
                    onAll={() => updateLineDraft(l, { faite: l.quantite, finition: l.quantite })}
                  />
                </div>

                {/* Bandeau discret de reste non produit quand reçu > fini */}
                {!isPaused && d.recue > 0 && resteNonProduit > 0 && (
                  <div className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1 text-[11px] text-gray-700">
                    <span>Encore simplement coupé (non produit) :</span>
                    <strong className="text-amber-800">{resteNonProduit} pcs</strong>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ZONE 3 : Pied de carte — Raccourcis globaux + Enregistrement */}
      {lines.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-surface/40 px-4 py-2.5">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={saveProgress.isPending || recPcs >= totalPcs}
              onClick={markAllReceived}
              className="min-h-[34px] rounded border border-blue-300 bg-white px-2.5 text-xs font-semibold text-blue-900 hover:bg-blue-50 disabled:opacity-40"
            >
              ✂️ Tout reçu coupe
            </button>
            <button
              type="button"
              disabled={saveProgress.isPending || allDone}
              onClick={markAllDone}
              className="min-h-[34px] rounded border border-gray-300 bg-white px-2.5 text-xs font-semibold text-ink hover:border-emerald-500 hover:text-emerald-800 disabled:opacity-40"
            >
              Tout marquer fait
            </button>
            <button
              type="button"
              disabled={saveProgress.isPending || allFin}
              onClick={markAllFinition}
              className="min-h-[34px] rounded border border-green-600 bg-green-600 px-2.5 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-40"
            >
              ✔ Tout descendre en finition
            </button>
            {(recPcs > 0 || donePcs > 0 || finPcs > 0) && (
              <button
                type="button"
                disabled={saveProgress.isPending}
                onClick={resetAllToZero}
                className="min-h-[34px] rounded border border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-brand hover:bg-brand hover:text-white disabled:opacity-40"
                title="Annuler une erreur de saisie et remettre les quantités à 0"
              >
                ↺ Remettre à 0
              </button>
            )}
          </div>

          {dirty ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDrafts(initialDrafts)}
                className="min-h-[36px] rounded border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-600 hover:bg-surface"
              >
                Annuler
              </button>
              <Btn
                type="button"
                disabled={saveProgress.isPending}
                onClick={() => saveProgress.mutate(drafts)}
                className="!min-h-[36px] text-xs"
              >
                {saveProgress.isPending ? 'Enregistrement…' : 'Enregistrer & notifier'}
              </Btn>
            </div>
          ) : (
            <span className="text-[11px] font-medium text-gray-400">✔ À jour</span>
          )}
        </div>
      )}
    </Card>
  );
}

export default function RdExpress() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [destFilter, setDestFilter] = useState<'all' | 'chaine_express' | 'rd'>('all');
  const [stateFilter, setStateFilter] = useState<
    'a_valider' | 'priorites' | 'recus_coupe' | 'en_pause' | 'partiel' | 'finition' | 'all'
  >('a_valider');

  const { data: activeMissions = [] } = useActiveMissionsJour();
  const priorityLookup = useMemo(() => buildActivePriorityLookup(activeMissions), [activeMissions]);

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'rd_express'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select(
          'id, reference, date_commande, date_livraison, est_urgent, chaine_production, rd_express_travail_fait, rd_express_finition, notes, last_update_at, last_update_by, last_update_role, last_update_summary, clients(nom), commande_lignes(id, taille, couleur, quantite, expedie, rd_express_qte_recue, rd_express_qte_faite, rd_express_qte_finition, rd_express_en_pause, rd_express_pause_at, rd_express_pause_motif, rd_express_pause_pour_ref, modeles(nom))',
        )
        .in('chaine_production', ['rd', 'chaine_express'])
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as RdExpressCommande[];
    },
  });

  const cmdIds = useMemo(() => commandes.map((c) => c.id), [commandes]);

  // Lots coupés / envoyés d'après Coupe & Étiquetage pour ces commandes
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
    mutationFn: async ({
      task,
      patch,
    }: {
      task: TacheJour;
      patch: Record<string, string>;
    }) => {
      const prevExtras = task.tache_details?.extras ?? {};
      const nextExtras = { ...prevExtras, ...patch };
      const { error } = await supabase
        .from('tache_details')
        .update({ extras: nextExtras })
        .eq('tache_id', task.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast('Statut mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // Tri automatique par priorité (#1, #2, #3…, urgent, livraison la plus proche)
  const sortedCommandes = useMemo(
    () => sortRdExpressCommandes(commandes, priorityLookup),
    [commandes, priorityLookup],
  );

  // Index des lots reçus d'après Coupe par commande
  const coupeEntriesByCmd = useMemo(() => {
    const map = new Map<string, CoupeReceivedEntry[]>();
    for (const c of sortedCommandes) {
      map.set(c.id, extractCoupeEntriesForCommande(c.id, coupeMouvements, coupeTasks));
    }
    return map;
  }, [sortedCommandes, coupeMouvements, coupeTasks]);

  // Options pour le sélecteur "Priorité donnée à" lors d'une mise en pause
  const pauseTargetOptionsByCmd = useMemo(() => {
    const allOptions: { cmdId: string | null; value: string; label: string }[] = [];
    const seenVal = new Set<string>();

    for (const { mission: m, ordre } of rankActiveMissions(activeMissions)) {
      const val = [m.commande_ref, m.client_nom].filter(Boolean).join(' · ') || `Priorité n°${ordre}`;
      if (seenVal.has(val)) continue;
      seenVal.add(val);
      allOptions.push({
        cmdId: m.commande_id,
        value: val,
        label: `[${ordre}] ${val}`,
      });
    }

    for (const c of sortedCommandes) {
      const val = `${c.reference} · ${c.clients?.nom ?? 'Client'}`;
      if (seenVal.has(val)) continue;
      seenVal.add(val);
      allOptions.push({
        cmdId: c.id,
        value: val,
        label: `${c.est_urgent ? '🔥 ' : ''}${val}`,
      });
    }

    return allOptions;
  }, [activeMissions, sortedCommandes]);

  // KPIs & compteurs en direct
  const stats = useMemo(() => {
    let aValider = 0;
    let priorites = 0;
    let recusCoupe = 0;
    let enPauseCmds = 0;
    let pausedArticles = 0;
    let pausedResteCoupe = 0;
    let partiel = 0;
    let finition = 0;
    let totalPcs = 0;
    let recPcs = 0;
    let donePcs = 0;
    let finPcs = 0;

    for (const c of sortedCommandes) {
      if (destFilter !== 'all' && c.chaine_production !== destFilter) continue;
      const lines = c.commande_lignes ?? [];
      const tot = lines.reduce((s, l) => s + l.quantite, 0);
      const rc = lines.reduce((s, l) => s + Number(l.rd_express_qte_recue ?? 0), 0);
      const dn = lines.reduce((s, l) => s + Number(l.rd_express_qte_faite ?? 0), 0);
      const fn = lines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
      totalPcs += tot;
      recPcs += rc;
      donePcs += dn;
      finPcs += fn;

      const isFullFin = tot > 0 ? fn >= tot : Boolean(c.rd_express_finition);
      const isPartial = !isFullFin && fn > 0;
      const hasPrio = !isFullFin && (Boolean(getCommandePriorityMission(c, priorityLookup)) || Boolean(c.est_urgent));
      const hasCoupe = (coupeEntriesByCmd.get(c.id)?.length ?? 0) > 0 || rc > 0;
      const cmdPausedLines = lines.filter((l) => l.rd_express_en_pause);

      if (hasPrio) priorites += 1;
      if (hasCoupe && !isFullFin) recusCoupe += 1;
      if (cmdPausedLines.length > 0) {
        enPauseCmds += 1;
        pausedArticles += cmdPausedLines.length;
        pausedResteCoupe += cmdPausedLines.reduce(
          (s, l) => s + computeResteNonProduitCoupe(Number(l.rd_express_qte_recue ?? 0), Number(l.rd_express_qte_faite ?? 0)),
          0,
        );
      }

      if (isFullFin) finition += 1;
      else {
        aValider += 1;
        if (isPartial) partiel += 1;
      }
    }

    return {
      aValider,
      priorites,
      recusCoupe,
      enPauseCmds,
      pausedArticles,
      pausedResteCoupe,
      partiel,
      finition,
      all: aValider + finition,
      totalPcs,
      recPcs,
      donePcs,
      finPcs,
    };
  }, [sortedCommandes, destFilter, priorityLookup, coupeEntriesByCmd]);

  const filteredCmds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedCommandes.filter((c) => {
      if (destFilter !== 'all' && c.chaine_production !== destFilter) return false;
      const lines = c.commande_lignes ?? [];
      const total = lines.reduce((s, l) => s + l.quantite, 0);
      const rec = lines.reduce((s, l) => s + Number(l.rd_express_qte_recue ?? 0), 0);
      const fin = lines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
      const isFullFin = total > 0 ? fin >= total : Boolean(c.rd_express_finition);
      const isPartial = !isFullFin && fin > 0;
      const hasPrio = !isFullFin && (Boolean(getCommandePriorityMission(c, priorityLookup)) || Boolean(c.est_urgent));
      const hasCoupe = (coupeEntriesByCmd.get(c.id)?.length ?? 0) > 0 || rec > 0;
      const hasPause = lines.some((l) => l.rd_express_en_pause);

      if (stateFilter === 'finition' && !isFullFin) return false;
      if (stateFilter === 'partiel' && !isPartial) return false;
      if (stateFilter === 'a_valider' && isFullFin) return false;
      if (stateFilter === 'priorites' && !hasPrio) return false;
      if (stateFilter === 'recus_coupe' && (!hasCoupe || isFullFin)) return false;
      if (stateFilter === 'en_pause' && !hasPause) return false;

      if (!q) return true;
      const hay = `${c.reference} ${c.clients?.nom ?? ''} ${lines.map((l) => `${l.modeles?.nom ?? ''} ${l.couleur} ${l.taille}`).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [sortedCommandes, search, destFilter, stateFilter, priorityLookup, coupeEntriesByCmd]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return etiqTasks.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      const dest = ex.etiquetage_destination;
      const fin = ex.rd_express_finition === '1';
      if (destFilter !== 'all' && dest !== destFilter) return false;
      if (stateFilter === 'finition' && !fin) return false;
      if (stateFilter === 'partiel' || stateFilter === 'en_pause' || stateFilter === 'priorites') return false;
      if (stateFilter === 'a_valider' && fin) return false;
      if (stateFilter === 'recus_coupe' && fin) return false;
      if (!q) return true;
      return `${t.titre} ${t.modele} ${ex.etiquetage_operateur ?? ''}`.toLowerCase().includes(q);
    });
  }, [etiqTasks, search, destFilter, stateFilter]);

  const isLoading = loadingCmds || loadingTasks;
  const totalCount = filteredCmds.length + filteredTasks.length;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Poste R&amp;D &amp; Chaîne Express</PageTitle>

      {/* Bandeau KPIs — 4 indicateurs essentiels */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => setStateFilter('priorites')}
          className="rounded-lg border border-red-200 bg-red-50/40 p-3 text-left transition-colors hover:border-red-400"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-red-800">🔥 Priorités</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-red-700">{stats.priorites}</span>
            <span className="text-xs text-red-700/75">cmd{stats.priorites > 1 ? 's' : ''}</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStateFilter('recus_coupe')}
          className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 text-left transition-colors hover:border-blue-400"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-800">✂️ Reçus Coupe</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-blue-900">{stats.recPcs}</span>
            <span className="text-xs text-blue-800/75">/ {stats.totalPcs} pcs</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStateFilter('en_pause')}
          className={`rounded-lg border p-3 text-left transition-colors ${
            stats.pausedArticles > 0
              ? 'border-amber-400 bg-amber-50 hover:border-amber-500'
              : 'border-gray-200 bg-white hover:border-gray-400'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-900">⏸ En pause</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-amber-800">{stats.pausedArticles}</span>
            <span className="text-xs font-semibold text-amber-900/80">
              {stats.pausedResteCoupe > 0 ? `(${stats.pausedResteCoupe} coupées)` : 'article'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStateFilter('finition')}
          className="rounded-lg border border-green-200 bg-green-50/40 p-3 text-left transition-colors hover:border-green-400"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-green-800">✔ En finition</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-green-700">{stats.finPcs}</span>
            <span className="text-xs text-green-700/75">/ {stats.totalPcs}</span>
          </div>
        </button>
      </div>

      {/* Barre de filtres propre */}
      <Card className="flex flex-col gap-2.5 p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            type="search"
            placeholder="Rechercher client, référence, article…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!min-h-[40px] flex-1 text-xs"
          />
          <div className="inline-flex rounded-lg border border-gray-200 bg-surface p-0.5">
            {([
              ['all', 'Toutes'],
              ['chaine_express', 'Chaîne Express'],
              ['rd', 'R&D'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setDestFilter(v)}
                className={`min-h-[34px] rounded-md px-3 text-xs font-semibold transition-colors ${
                  destFilter === v ? 'bg-brand text-white shadow-sm' : 'text-ink hover:bg-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-gray-100 pt-2">
          {([
            ['a_valider', `À traiter (${stats.aValider})`],
            ['priorites', `🔥 Priorités (${stats.priorites})`],
            ['recus_coupe', `✂️ Reçus Coupe (${stats.recusCoupe})`],
            ['en_pause', `⏸ En pause (${stats.enPauseCmds})`],
            ['partiel', `Partiel finition (${stats.partiel})`],
            ['finition', `✔ Tout finition (${stats.finition})`],
            ['all', `Toutes (${stats.all})`],
          ] as const).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              onClick={() => setStateFilter(v)}
              className={`min-h-[32px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                stateFilter === v
                  ? 'border-ink bg-ink text-white'
                  : v === 'en_pause' && stats.enPauseCmds > 0
                    ? 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100'
                    : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </Card>

      {isLoading ? (
        <Spinner />
      ) : totalCount === 0 ? (
        <Empty text="Aucune commande dans cette vue." />
      ) : (
        <div className="flex flex-col gap-4">
          {filteredCmds.map((c) => (
            <CommandeRdCard
              key={c.id}
              commande={c}
              priorityEntry={getCommandePriorityMission(c, priorityLookup)}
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
              onSaved={(msg) => toast(msg, 'ok')}
            />
          ))}

          {filteredTasks.map((t) => {
            const ex = t.tache_details?.extras ?? {};
            const dest = ex.etiquetage_destination ?? '';
            const destLabel = DESTINATION_LABELS[dest] ?? dest;
            const fait = ex.rd_express_travail_fait === '1';
            const fin = ex.rd_express_finition === '1';
            const done = fait && fin;
            const qteTotal = Number(ex.qte_etiquetee || t.tache_details?.quantite_prevue || 0);
            const imgs = t.task_images ?? [];
            return (
              <Card
                key={t.id}
                id={`fiche-rd-task-${t.id}`}
                className={`fiche-card flex flex-col gap-3 border-l-4 ${done ? 'border-l-green-600 bg-green-50/20' : 'border-l-brand'}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base font-bold text-ink">{t.titre}</span>
                      <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                        {destLabel}
                      </span>
                      {done && (
                        <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-[11px] font-bold text-green-800">
                          ✔ Descendu en finition
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-gray-500">
                      Lot étiquetage · {formatDate(t.date)}
                      {qteTotal > 0 ? ` · ${qteTotal} pcs` : ''}
                      {ex.etiquetage_operateur ? ` · Étiqueté par ${ex.etiquetage_operateur}` : ''}
                    </div>
                  </div>
                  <div className="no-print shrink-0">
                    <PrintFicheBtn cardId={`fiche-rd-task-${t.id}`} label="🖨 Imprimer" />
                  </div>
                </div>

                {imgs.length > 0 && (
                  <ClearArticleImages
                    images={imgs.map((im) => ({
                      source: im.source,
                      url: im.url,
                      titre: im.titre,
                      produit_url: im.produit_url,
                    }))}
                    title={`${t.titre} (${destLabel})`}
                    label="🖼 Photos de l’article (haute clarté · imprimables)"
                    printable
                  />
                )}

                <div className="grid gap-2 border-t border-gray-200 pt-3 sm:grid-cols-2">
                  <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                    fait ? 'border-emerald-400 bg-emerald-50 text-emerald-900' : 'border-gray-200 bg-surface text-ink'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={toggleStandaloneTask.isPending}
                      checked={fait}
                      onChange={(e) =>
                        toggleStandaloneTask.mutate({
                          task: t,
                          patch: { rd_express_travail_fait: e.target.checked ? '1' : '' },
                        })
                      }
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span>Travail terminé</span>
                  </label>

                  <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                    fin ? 'border-green-500 bg-green-50 text-green-900' : 'border-gray-200 bg-surface text-ink'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={toggleStandaloneTask.isPending}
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
                    <span>Pièce descendue à la finition</span>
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
