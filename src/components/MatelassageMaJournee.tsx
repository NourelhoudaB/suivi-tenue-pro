import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { updateRow, usePatched } from '../lib/offline';
import { formatTailles, mergeTaskAndCommandeImages, parsePltFiles, todayDateStr, useCommandeImages } from '../lib/planJour';
import {
  formatWorkshopTime,
  getTaskPlannedDate,
  groupMatelassageTasks,
  useMatelassageMaJourneeTasks,
} from '../lib/matelassageJournee';
import { DateOrPeriodPicker, type DateFilterMode } from './DateOrPeriodPicker';
import { STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import {
  calcDurationMinutes,
  formatDate,
  formatDateTime,
  formatMinutes,
  matchesOrderSearch,
} from '../lib/format';
import type { StatutTacheJour, TacheJour, TaskImage } from '../lib/types';
import { Btn, Empty, Input, PageTitle, Spinner } from './ui';
import { ImageLightbox, ImageThumbs } from './ImagePicker';
import { HighlightedNotesBlock, LastUpdateBadge } from './CommandeNotesAndUpdate';
import { PrintFicheBtn } from './FicheTenuePro';
import { useToast } from './Toast';

function getOrderRef(task: TacheJour): string | null {
  const ex = task.tache_details?.extras ?? {};
  return ex.commande_ref || task.commandes?.reference || null;
}

function getNbPlis(task: TacheJour): number | null {
  const d = task.tache_details;
  const ex = d?.extras ?? {};
  if (d?.nb_plis != null) return d.nb_plis;
  if ((ex.nb_plis_trace ?? '').trim() !== '') {
    const n = Number(ex.nb_plis_trace);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function getFabricLabel(task: TacheJour): string | null {
  const d = task.tache_details;
  const parts = [d?.tissu_ref?.trim(), d?.tissu_couleur?.trim()].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

function getDueDateLabel(task: TacheJour): string | null {
  const ex = task.tache_details?.extras ?? {};
  if (ex.date_max?.trim()) return ex.date_max.trim();
  if (task.echeance) return formatDate(task.echeance);
  return null;
}

/** Compte les notes liées aux tâches/commandes affichées en une seule requête légère. */
function useNotesCountMap(tasks: TacheJour[]) {
  const tacheIds = useMemo(() => [...new Set(tasks.map((t) => t.id))].sort(), [tasks]);
  const cmdIds = useMemo(
    () => [...new Set(tasks.map((t) => t.commande_id).filter(Boolean) as string[])].sort(),
    [tasks],
  );

  const { data: rows = [] } = useQuery({
    queryKey: ['commande_notes', 'counts', tacheIds.join(','), cmdIds.join(',')],
    enabled: tacheIds.length > 0,
    queryFn: async () => {
      const filters: string[] = [];
      if (tacheIds.length > 0) filters.push(`tache_id.in.(${tacheIds.join(',')})`);
      if (cmdIds.length > 0) filters.push(`commande_id.in.(${cmdIds.join(',')})`);
      if (!filters.length) return [] as { id: string; tache_id: string | null; commande_id: string | null }[];
      const { data, error } = await supabase
        .from('commande_notes')
        .select('id, tache_id, commande_id')
        .or(filters.join(','))
        .limit(500);
      if (error) return [] as { id: string; tache_id: string | null; commande_id: string | null }[];
      return (data ?? []) as { id: string; tache_id: string | null; commande_id: string | null }[];
    },
  });

  return useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tasks) {
      const seen = new Set<string>();
      for (const r of rows) {
        if (r.tache_id === t.id || (t.commande_id && r.commande_id === t.commande_id)) {
          seen.add(r.id);
        }
      }
      const hasInstr = Boolean(t.instructions && t.instructions.trim());
      map.set(t.id, seen.size + (hasInstr ? 1 : 0));
    }
    return map;
  }, [tasks, rows]);
}

function DetailsDrawer({
  task,
  cmdImages,
  onOpenCr,
  onZoomImage,
}: {
  task: TacheJour;
  cmdImages?: TaskImage[];
  onOpenCr: (task: TacheJour, targetStatut: StatutTacheJour) => void;
  onZoomImage: (url: string) => void;
}) {
  const d = task.tache_details;
  const ex = d?.extras ?? {};
  const isDone = task.statut === 'termine';
  const pltFiles = parsePltFiles(ex);
  const traceUrl = ex.fichier_trace_url;
  const images = mergeTaskAndCommandeImages(task.task_images, cmdImages);

  return (
    <div className="mt-3 flex flex-col gap-3 rounded-xl border border-gray-200 bg-surface p-3 text-sm text-gray-800">
      {/* Notes & instructions de commande (sans répétition) */}
      <HighlightedNotesBlock
        commandeId={task.commande_id}
        tacheId={task.id}
        legacyNote={task.instructions}
      />

      {/* Fichiers DXF / PLT / HPGL */}
      {(pltFiles.length > 0 || traceUrl) && (
        <div className="flex flex-wrap gap-2">
          {pltFiles.map((pf) => (
            <a
              key={pf.url}
              href={pf.url}
              target="_blank"
              rel="noreferrer"
              download={pf.nom || undefined}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-900 hover:bg-blue-100"
            >
              📄 {pf.nom || 'Fichier .PLT'}
            </a>
          ))}
          {traceUrl && (
            <a
              href={traceUrl}
              target="_blank"
              rel="noreferrer"
              download={ex.fichier_trace_nom || undefined}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-bold text-brand hover:bg-red-100"
            >
              📐 {ex.fichier_trace_nom || 'Fichier tracé (DXF)'}
            </a>
          )}
        </div>
      )}

      {/* Images */}
      {images.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold uppercase tracking-wide text-gray-500">
            Photos ({images.length})
          </span>
          <div className="flex flex-wrap gap-2">
            {images.map((im) => (
              <button
                key={im.id}
                type="button"
                onClick={() => onZoomImage(im.url)}
                className="overflow-hidden rounded-lg border border-gray-200 bg-white"
              >
                <img src={im.url} alt={im.titre || task.titre} loading="lazy" referrerPolicy="no-referrer" className="h-20 w-20 object-cover" />
              </button>
            ))}
          </div>
          {images.length > 3 && (
            <ImageThumbs
              images={images.map((i) => ({
                source: i.source,
                url: i.url,
                titre: i.titre,
                produit_url: i.produit_url,
              }))}
            />
          )}
        </div>
      )}

      {/* Informations complémentaires techniques */}
      {d && (d.laize_cm != null || d.tissu_dispo_m != null || d.longueur_matelas != null || d.fournisseur || d.lot) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-white px-3 py-2 text-xs text-gray-700">
          {d.laize_cm != null && <span>Laise : <strong>{d.laize_cm} cm</strong></span>}
          {d.tissu_dispo_m != null && <span>Dispo : <strong>{d.tissu_dispo_m} m</strong></span>}
          {d.longueur_matelas != null && <span>Matelas : <strong>{d.longueur_matelas} m</strong></span>}
          {d.fournisseur && <span>Fournisseur : <strong>{d.fournisseur}</strong></span>}
          {d.lot && <span>Lot : <strong>{d.lot}</strong></span>}
        </div>
      )}

      {/* Historique de mise à jour */}
      <LastUpdateBadge
        at={task.last_update_at}
        by={task.last_update_by}
        role={task.last_update_role}
        summary={task.last_update_summary}
        fallbackAt={task.updated_at}
      />

      {/* Informations de création */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <span>Planifiée : <strong className="text-gray-700">{formatDate(getTaskPlannedDate(task))}</strong></span>
          <span>Envoyée : <strong className="text-gray-700">{formatDateTime(task.created_at)}</strong></span>
          {task.origine === 'automatique' && task.origine_note && (
            <span className="font-semibold text-blue-700">⚡ {task.origine_note}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PrintFicheBtn cardId={`mat-task-${task.id}`} format="a5" label="🖨 Imprimer A5" />
          {!isDone && (
            <button
              type="button"
              onClick={() => onOpenCr(task, 'bloque')}
              className="no-print min-h-[38px] rounded-lg border border-brand/40 bg-white px-3 py-1.5 text-xs font-bold text-brand hover:bg-red-50"
            >
              ⚠ Signaler un problème
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Carte "En cours" (zone fixe en haut) : infos opérationnelles complètes + temps écoulé + PLT + Terminer */
function EnCoursTaskCard({
  rawTask,
  cmdImages,
  notesCount,
  nowTick,
  onOpenCr,
}: {
  rawTask: TacheJour;
  cmdImages?: TaskImage[];
  notesCount: number;
  nowTick: number;
  onOpenCr: (task: TacheJour, targetStatut: StatutTacheJour) => void;
}) {
  const task = usePatched('taches_jour', rawTask);
  const [showDetails, setShowDetails] = useState(false);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);

  const d = task.tache_details;
  const ex = d?.extras ?? {};
  const orderRef = getOrderRef(task);
  const sizes = formatTailles(d?.tailles);
  const nbPlis = getNbPlis(task);
  const fabric = getFabricLabel(task);
  const widthLabel = d?.laize_cm != null ? `Laise ${d.laize_cm} cm` : null;
  const startTime = formatWorkshopTime(task.started_at);
  const elapsedMin = useMemo(
    () => calcDurationMinutes(task.started_at, null),
    // nowTick force le rafraîchissement du temps écoulé chaque 30s
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [task.started_at, nowTick],
  );
  const pltFiles = parsePltFiles(ex);

  return (
    <div id={`mat-task-${task.id}`} className="fiche-card rounded-xl border-2 border-orange-400 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {orderRef && (
              <span className="rounded-md bg-ink px-2.5 py-1 font-mono text-sm font-bold text-white">
                {orderRef}
              </span>
            )}
            {task.priorite === 'haute' && (
              <span className="rounded-md bg-brand px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide text-white">
                URGENT
              </span>
            )}
            <span className="rounded-md border border-orange-400 bg-orange-100 px-2.5 py-1 text-xs font-bold text-orange-900">
              En cours
            </span>
            {notesCount > 0 && (
              <button
                type="button"
                onClick={() => setShowDetails(true)}
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900"
                title="Notes / instructions"
              >
                📝 {notesCount}
              </button>
            )}
          </div>
          <h3 className="mt-2 text-lg font-bold leading-snug text-ink sm:text-xl">
            {task.titre}
          </h3>
        </div>

        {/* Heure de début & temps écoulé */}
        <div className="flex shrink-0 flex-col items-end rounded-lg bg-orange-50 px-3 py-2 text-right">
          <span className="text-xs font-semibold text-orange-800">
            Démarré à <strong>{startTime}</strong>
          </span>
          <span className="text-base font-extrabold text-orange-950">
            ⏱ {formatMinutes(elapsedMin)}
          </span>
        </div>
      </div>

      {/* Infos clés de matelassage */}
      <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg bg-surface p-3 text-sm sm:grid-cols-2">
        <div>
          <span className="text-xs font-semibold uppercase text-gray-500">Tailles</span>
          <div className="font-bold text-ink">{sizes || '—'}</div>
        </div>
        <div>
          <span className="text-xs font-semibold uppercase text-gray-500">Nombre de plis</span>
          <div className="text-base font-extrabold text-brand">
            {nbPlis != null ? `${nbPlis} plis` : '—'}
          </div>
        </div>
        <div className="sm:col-span-2">
          <span className="text-xs font-semibold uppercase text-gray-500">Tissu &amp; laise</span>
          <div className="font-bold text-ink">
            {[fabric, widthLabel].filter(Boolean).join(' · ') || '—'}
          </div>
        </div>
      </div>

      {/* Fichiers PLT/HPGL + Bouton principal Terminer */}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {pltFiles.map((pf) => (
          <a
            key={pf.url}
            href={pf.url}
            target="_blank"
            rel="noreferrer"
            download={pf.nom || undefined}
            className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-lg border-2 border-blue-300 bg-blue-50 px-4 text-sm font-bold text-blue-900 hover:bg-blue-100"
          >
            📄 {pf.nom || 'Ouvrir fichier PLT'}
          </a>
        ))}
        <Btn
          variant="green"
          onClick={() => onOpenCr(task, 'termine')}
          className="!min-h-[52px] flex-1 !text-base !font-bold"
        >
          ✔ Terminer
        </Btn>
      </div>

      {/* Voir les détails (fermé par défaut) */}
      <div className="mt-2.5 border-t border-gray-100 pt-2">
        <button
          type="button"
          onClick={() => setShowDetails((v) => !v)}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-gray-600 hover:text-ink"
        >
          <span>{showDetails ? '▾ Masquer les détails' : '▸ Voir les détails'}</span>
        </button>
        {showDetails && (
          <DetailsDrawer
            task={task}
            cmdImages={cmdImages}
            onOpenCr={onOpenCr}
            onZoomImage={(url) => setZoomUrl(url)}
          />
        )}
      </div>

      {zoomUrl && (
        <ImageLightbox url={zoomUrl} titre={task.titre} onClose={() => setZoomUrl(null)} />
      )}
    </div>
  );
}

/** Carte compacte pour "À faire aujourd'hui", "En retard" et "Terminées aujourd'hui" */
function CompactMatelassageCard({
  rawTask,
  userId,
  cmdImages,
  notesCount,
  showPlannedDate = false,
  onOpenCr,
}: {
  rawTask: TacheJour;
  userId: string;
  cmdImages?: TaskImage[];
  notesCount: number;
  showPlannedDate?: boolean;
  onOpenCr: (task: TacheJour, targetStatut: StatutTacheJour) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const task = usePatched('taches_jour', rawTask);
  const [busy, setBusy] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);

  const d = task.tache_details;
  const orderRef = getOrderRef(task);
  const sizes = formatTailles(d?.tailles);
  const nbPlis = getNbPlis(task);
  const fabric = getFabricLabel(task);
  const dueDate = getDueDateLabel(task);
  const isUrgent = task.priorite === 'haute';
  const isDone = task.statut === 'termine';
  const isBlocked = task.statut === 'bloque' || task.statut === 'non_fait';

  async function handleStart() {
    setBusy(true);
    try {
      const patch: Record<string, unknown> = { statut: 'en_cours' };
      if (!task.assigne_a) patch.assigne_a = userId;
      const { queued } = await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(queued ? 'Enregistré hors ligne' : 'Tâche démarrée ▶', queued ? 'info' : 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      id={`mat-task-${task.id}`}
      className={`fiche-card rounded-xl border bg-white p-4 shadow-sm ${
        isUrgent && !isDone
          ? 'border-l-4 border-brand'
          : isBlocked
            ? 'border-l-4 border-red-400'
            : 'border-gray-200'
      }`}
    >
      {/* En-tête : N° commande, Urgent, Statut, Icône Notes */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {orderRef && (
            <span className="rounded-md bg-ink px-2.5 py-1 font-mono text-sm font-bold text-white">
              {orderRef}
            </span>
          )}
          {isUrgent && (
            <span className="rounded-md bg-brand px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide text-white">
              URGENT
            </span>
          )}
          {showPlannedDate && (
            <span className="rounded-md bg-red-50 px-2 py-1 text-xs font-bold text-brand">
              {formatDate(getTaskPlannedDate(task))}
            </span>
          )}
          {dueDate && (
            <span className="rounded-md bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">
              📅 {dueDate}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {notesCount > 0 && (
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-950"
              aria-label={`${notesCount} note(s) ou instruction(s)`}
              title={`${notesCount} note(s) ou instruction(s)`}
            >
              📝 {notesCount}
            </button>
          )}
          <span
            className={`shrink-0 rounded-md border px-2.5 py-1 text-xs font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}
          >
            {STATUT_JOUR_LABELS[task.statut]}
          </span>
        </div>
      </div>

      {/* Nom produit */}
      <h3 className="mt-2 text-lg font-bold leading-snug text-ink">{task.titre}</h3>

      {/* Ligne infos compactes : Tailles, Plis, Tissu */}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-gray-800">
        {sizes && (
          <span>
            <span className="text-gray-500">Tailles :</span> <strong>{sizes}</strong>
          </span>
        )}
        {nbPlis != null && (
          <span className="rounded bg-amber-50 px-2 py-0.5 font-extrabold text-amber-950">
            {nbPlis} plis
          </span>
        )}
        {fabric && (
          <span>
            <span className="text-gray-500">Tissu :</span> <strong>{fabric}</strong>
          </span>
        )}
      </div>

      {/* Pied de carte : 1 bouton principal + Voir les détails */}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {!isDone ? (
          <Btn
            variant="orange"
            disabled={busy}
            onClick={handleStart}
            className="!min-h-[52px] w-full !text-base !font-bold sm:w-auto sm:min-w-[200px]"
          >
            {busy ? '…' : '▶ Démarrer'}
          </Btn>
        ) : (
          <Btn
            variant="ghost"
            onClick={() => onOpenCr(task, 'termine')}
            className="!min-h-[46px] w-full !text-sm !font-bold sm:w-auto"
          >
            + Ajouter une note
          </Btn>
        )}

        <button
          type="button"
          onClick={() => setShowDetails((v) => !v)}
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg px-3 text-sm font-semibold text-gray-600 hover:bg-gray-100 hover:text-ink"
        >
          {showDetails ? '▾ Masquer les détails' : '▸ Voir les détails'}
        </button>
      </div>

      {showDetails && (
        <DetailsDrawer
          task={task}
          cmdImages={cmdImages}
          onOpenCr={onOpenCr}
          onZoomImage={(url) => setZoomUrl(url)}
        />
      )}

      {zoomUrl && (
        <ImageLightbox url={zoomUrl} titre={task.titre} onClose={() => setZoomUrl(null)} />
      )}
    </div>
  );
}

export function MatelassageMaJournee({
  userId,
  role = 'matelassage',
  dp,
  searchCmd,
  onSearchChange,
  onOpenCr,
}: {
  userId: string;
  role?: 'matelassage' | 'traceur' | 'responsable_impression';
  dp: {
    mode: DateFilterMode;
    setMode: (m: DateFilterMode) => void;
    date: string;
    setDate: (d: string) => void;
    dateFrom: string;
    setDateFrom: (d: string) => void;
    dateTo: string;
    setDateTo: (d: string) => void;
  };
  searchCmd: string;
  onSearchChange: (v: string) => void;
  onOpenCr: (task: TacheJour, targetStatut: StatutTacheJour) => void;
}) {
  const { data: rawTasks = [], isLoading } = useMatelassageMaJourneeTasks(
    true,
    dp.mode,
    dp.date,
    dp.dateFrom,
    dp.dateTo,
    role,
  );

  const [retardOpen, setRetardOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Rafraîchit le temps écoulé des tâches "En cours" toutes les 30s
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const filteredTasks = useMemo(() => {
    const mine = rawTasks.filter((t) => t.assigne_a === userId || !t.assigne_a);
    if (!searchCmd.trim()) return mine;
    return mine.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      return matchesOrderSearch(searchCmd, [
        t.titre,
        t.modele,
        ex.commande_ref,
        t.commandes?.reference,
        ex.client_nom,
        t.commandes?.clients?.nom,
        t.tache_details?.tissu_ref,
        t.tache_details?.tissu_couleur,
      ]);
    });
  }, [rawTasks, userId, searchCmd]);

  const today = todayDateStr();
  const grouped = useMemo(
    () =>
      groupMatelassageTasks(filteredTasks, {
        mode: dp.mode,
        date: dp.date,
        dateFrom: dp.dateFrom,
        dateTo: dp.dateTo,
        today,
      }),
    [filteredTasks, dp.mode, dp.date, dp.dateFrom, dp.dateTo, today],
  );

  const visibleTasks = useMemo(
    () => [
      ...grouped.enCours,
      ...grouped.aFaireAujourdhui,
      ...grouped.enRetard,
      ...grouped.terminees,
    ],
    [grouped],
  );
  const notesCountMap = useNotesCountMap(visibleTasks);
  const visibleCmdIds = useMemo(
    () => visibleTasks.map((t) => t.commande_id).filter(Boolean) as string[],
    [visibleTasks],
  );
  const { data: imagesByCmd } = useCommandeImages(visibleCmdIds);

  const isViewingToday =
    (dp.mode === 'jour' && dp.date === today) ||
    (dp.mode === 'periode' && today >= dp.dateFrom && today <= dp.dateTo);

  const todoTitle = isViewingToday
    ? "À faire aujourd'hui"
    : dp.mode === 'jour'
      ? `À faire le ${formatDate(dp.date)}`
      : 'À faire sur la période';

  const doneTitle = isViewingToday ? "Terminées aujourd'hui" : 'Terminées';

  const totalDay = grouped.enCours.length + grouped.aFaireAujourdhui.length + grouped.terminees.length;
  const pct = totalDay > 0 ? Math.round((grouped.terminees.length / totalDay) * 100) : 0;

  return (
    <div className="flex flex-col gap-4 pb-8">
      <PageTitle
        right={
          <div className="flex flex-wrap items-center gap-2">
            <DateOrPeriodPicker
              mode={dp.mode}
              onModeChange={dp.setMode}
              date={dp.date}
              onDateChange={dp.setDate}
              dateFrom={dp.dateFrom}
              onDateFromChange={dp.setDateFrom}
              dateTo={dp.dateTo}
              onDateToChange={dp.setDateTo}
            />
            <span className="rounded-lg bg-brand/10 px-2.5 py-1 text-sm font-extrabold text-brand">
              {grouped.terminees.length}/{totalDay}
            </span>
          </div>
        }
      >
        Ma journée
      </PageTitle>

      {/* Barre de progression */}
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-200">
        <div
          className="h-full rounded-full bg-green-600 transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Recherche */}
      <Input
        type="search"
        placeholder="Rechercher N° commande, produit, tissu…"
        value={searchCmd}
        onChange={(e) => onSearchChange(e.target.value)}
        className="!min-h-[48px] w-full !text-base"
      />

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-5">
          {/* 1. À FAIRE AUJOURD'HUI (en haut) */}
          <section aria-label={todoTitle} className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-ink sm:text-xl">
                {todoTitle}
              </h2>
              <span className="rounded-full bg-ink px-3 py-0.5 text-sm font-extrabold text-white">
                {grouped.aFaireAujourdhui.length}
              </span>
            </div>

            {grouped.aFaireAujourdhui.length === 0 ? (
              <Empty text="Aucune tâche à faire pour aujourd'hui." />
            ) : (
              <div className="flex flex-col gap-3">
                {grouped.aFaireAujourdhui.map((t) => (
                  <CompactMatelassageCard
                    key={t.id}
                    rawTask={t}
                    userId={userId}
                    cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                    notesCount={notesCountMap.get(t.id) ?? 0}
                    onOpenCr={onOpenCr}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 2. EN COURS (au milieu) */}
          <section
            aria-label="En cours"
            className="rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3 sm:p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-orange-950 sm:text-xl">
                ▶ En cours
              </h2>
              <span className="rounded-full bg-orange-600 px-3 py-0.5 text-sm font-extrabold text-white">
                {grouped.enCours.length}
              </span>
            </div>

            {grouped.enCours.length === 0 ? (
              <p className="rounded-xl border border-dashed border-orange-300 bg-white/70 px-4 py-3 text-sm font-medium text-orange-900">
                Aucune tâche en cours. Appuyez sur <strong>Démarrer</strong> ci-dessus pour commencer.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {grouped.enCours.map((t) => (
                  <EnCoursTaskCard
                    key={t.id}
                    rawTask={t}
                    cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                    notesCount={notesCountMap.get(t.id) ?? 0}
                    nowTick={nowTick}
                    onOpenCr={onOpenCr}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 3. EN RETARD (replié par défaut avec compteur) */}
          <section
            aria-label="En retard"
            className="rounded-2xl border border-red-200 bg-red-50/40"
          >
            <button
              type="button"
              onClick={() => setRetardOpen((v) => !v)}
              aria-expanded={retardOpen}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-lg font-bold text-brand">
                  {retardOpen ? '▾' : '▸'}
                </span>
                <span className="font-serif text-lg font-extrabold text-ink">
                  En retard
                </span>
                <span
                  className={`rounded-full px-3 py-0.5 text-sm font-extrabold ${
                    grouped.enRetard.length > 0
                      ? 'bg-brand text-white'
                      : 'bg-gray-200 text-gray-600'
                  }`}
                >
                  {grouped.enRetard.length}
                </span>
              </div>
              <span className="text-xs font-semibold text-gray-500">
                {retardOpen ? 'Masquer' : 'Afficher'}
              </span>
            </button>

            {retardOpen && (
              <div className="flex flex-col gap-3 border-t border-red-200/70 p-3 sm:p-4">
                {grouped.enRetard.length === 0 ? (
                  <p className="text-sm text-gray-500">Aucune tâche en retard.</p>
                ) : (
                  grouped.enRetard.map((t) => (
                    <CompactMatelassageCard
                      key={t.id}
                      rawTask={t}
                      userId={userId}
                      cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                      notesCount={notesCountMap.get(t.id) ?? 0}
                      showPlannedDate
                      onOpenCr={onOpenCr}
                    />
                  ))
                )}
              </div>
            )}
          </section>

          {/* 4. TERMINÉES AUJOURD'HUI (replié par défaut avec compteur) */}
          <section
            aria-label={doneTitle}
            className="rounded-2xl border border-green-200 bg-green-50/40"
          >
            <button
              type="button"
              onClick={() => setDoneOpen((v) => !v)}
              aria-expanded={doneOpen}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-lg font-bold text-green-700">
                  {doneOpen ? '▾' : '▸'}
                </span>
                <span className="font-serif text-lg font-extrabold text-ink">
                  {doneTitle}
                </span>
                <span
                  className={`rounded-full px-3 py-0.5 text-sm font-extrabold ${
                    grouped.terminees.length > 0
                      ? 'bg-green-600 text-white'
                      : 'bg-gray-200 text-gray-600'
                  }`}
                >
                  {grouped.terminees.length}
                </span>
              </div>
              <span className="text-xs font-semibold text-gray-500">
                {doneOpen ? 'Masquer' : 'Afficher'}
              </span>
            </button>

            {doneOpen && (
              <div className="flex flex-col gap-3 border-t border-green-200/70 p-3 sm:p-4">
                {grouped.terminees.length === 0 ? (
                  <p className="text-sm text-gray-500">Aucune tâche terminée.</p>
                ) : (
                  grouped.terminees.map((t) => (
                    <CompactMatelassageCard
                      key={t.id}
                      rawTask={t}
                      userId={userId}
                      notesCount={notesCountMap.get(t.id) ?? 0}
                      onOpenCr={onOpenCr}
                    />
                  ))
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
