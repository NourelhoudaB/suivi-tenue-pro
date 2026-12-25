import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import {
  formatTailles, mergeTaskAndCommandeImages, parsePltFiles, todayDateStr, useCommandeImages,
} from '../lib/planJour';
import {
  formatWorkshopTime, getTaskPlannedDate, groupMatelassageTasks, useMatelassageMaJourneeTasks,
} from '../lib/matelassageJournee';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { calcDurationMinutes, formatDate, formatMinutes, matchesOrderSearch } from '../lib/format';
import { STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import type { Etape, Ordre, TacheJour, TaskImage } from '../lib/types';
import { Btn, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ORDRE_SELECT } from '../components/Ordre';
import { ArticleSpecsBadges } from '../components/ArticleSpecsBadges';
import { extractSpecsFromTask } from '../lib/articleSpecs';
import {
  FicheCommandeCard, FichePapierTable, parseFicheRows, PrintFicheBtn,
  type FicheHeaderData, type FicheMatelassageRow,
} from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { useToast } from '../components/Toast';

/** Ordres d'une étape : un ouvrier voit ses ordres, un responsable voit tout. */
export function useOrdresEtape(stage: Etape) {
  const { profile, hasAnyRole } = useAuth();
  return useQuery({
    queryKey: ['ordres', 'stage', stage, profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      let q = supabase.from('ordres_production').select(ORDRE_SELECT).eq('stage', stage);
      if (profile && !hasAnyRole(['admin', 'responsable', 'ordo'])) q = q.eq('assigned_to', profile.id);
      const { data, error } = await q.order('due_date', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as unknown as Ordre[];
    },
  });
}

/** Retrouve le tracé principal lié à cette tâche (ou le 1er tracé correspondant au modèle). */
function findPrimaryTrace(task: TacheJour, traces: TacheJour[]): TacheJour | null {
  if (!traces.length) return null;
  const ex = task.tache_details?.extras ?? {};
  const byParent = traces.find(
    (tr) => tr.id === task.tache_parent_id || tr.id === ex.ref_trace_tache_id,
  );
  if (byParent) return byParent;
  const mod = (task.modele || '').trim().toLowerCase();
  if (mod) {
    const byModel = traces.find((tr) => (tr.modele || tr.titre || '').toLowerCase().includes(mod));
    if (byModel) return byModel;
  }
  return traces[0];
}

/** Fiche complète éditable (affichée directement pour "En cours", ou sur demande via "Ouvrir la fiche"). */
function FicheMatelassageEditor({
  task,
  userId,
  commandeTraces,
  cmdImages,
  nowTick,
  highlightActive = false,
}: {
  task: TacheJour;
  userId: string;
  commandeTraces: TacheJour[];
  cmdImages?: TaskImage[];
  nowTick: number;
  highlightActive?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const [header, setHeader] = useState<FicheHeaderData>({
    client: ex.client_nom || task.commandes?.clients?.nom || '',
    telephone: ex.client_tel || '',
    nt_ref: ex.nt_ref || ex.ref_trace_titre || '',
    modele: task.modele || task.titre,
    date_entree: ex.date_entree || task.date,
    date_sortie: ex.date_sortie || '',
    rque: ex.rque || task.instructions || '',
    type_marquage: ex.type_marquage || '',
    date_max: ex.date_max || '',
  });
  const [rows, setRows] = useState<FicheMatelassageRow[]>(() =>
    parseFicheRows(ex.fiche_lignes, d?.tailles, d?.tissu_couleur),
  );
  const [saving, setSaving] = useState(false);
  const [showExtras, setShowExtras] = useState(false);

  const isDone = task.statut === 'termine';
  const totalPlis = rows.reduce((s, r) => s + (parseInt(r.n_plis, 10) || 0), 0);
  const totalMetrage = rows.reduce((s, r) => s + (parseFloat(r.metrage.replace(',', '.')) || 0), 0);
  const orderRef = ex.commande_ref || task.commandes?.reference || null;
  const fabricLabel = [d?.tissu_ref, d?.tissu_couleur].filter(Boolean).join(' · ');
  const primaryTrace = findPrimaryTrace(task, commandeTraces);
  const ptd = primaryTrace?.tache_details;
  const pex = ptd?.extras ?? {};
  const mergedImgs = mergeTaskAndCommandeImages(task.task_images, cmdImages);
  const hasInstructions = Boolean(task.instructions?.trim());
  const elapsedMin = useMemo(
    () => (task.statut === 'en_cours' ? calcDurationMinutes(task.started_at, null) : calcDurationMinutes(task.started_at, task.finished_at)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [task.started_at, task.finished_at, task.statut, nowTick],
  );

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    if (nextStatut === 'termine' && totalPlis <= 0) {
      return toast('Indiquez le N°plis dans le tableau avant de terminer', 'err');
    }
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        client_nom: header.client,
        client_tel: header.telephone,
        nt_ref: header.nt_ref,
        date_entree: header.date_entree,
        date_sortie: nextStatut === 'termine' ? (header.date_sortie || todayDateStr()) : header.date_sortie,
        rque: header.rque,
        fiche_lignes: JSON.stringify(rows),
      };

      if (navigator.onLine) {
        const { error } = await supabase.from('tache_details').upsert({
          tache_id: task.id,
          tissu_ref: d?.tissu_ref ?? '',
          tissu_couleur: rows[0]?.couleur || d?.tissu_couleur || '',
          laize_cm: d?.laize_cm ?? null,
          nb_plis: totalPlis,
          fournisseur: d?.fournisseur ?? '',
          longueur_matelas: totalMetrage > 0 ? totalMetrage : d?.longueur_matelas ?? null,
          lot: rows.map((r) => r.n_rolo).filter(Boolean).join(', ') || d?.lot || '',
          tailles: d?.tailles ?? [],
          quantite_prevue: d?.quantite_prevue ?? 0,
          extras: nextExtras,
        }, { onConflict: 'tache_id' });
        if (error) throw error;
      }

      if (nextStatut) {
        const patch: Record<string, unknown> = { statut: nextStatut };
        if (!task.assigne_a) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['ordres'] });
      await recordLastUpdate(
        task.commande_id,
        task.id,
        nextStatut === 'termine'
          ? `Matelassage : terminé (${totalPlis} plis)`
          : nextStatut === 'en_cours'
            ? 'Matelassage : démarré'
            : `Matelassage : fiche mise à jour (${totalPlis} plis)`,
      );
      toast(
        nextStatut === 'termine'
          ? `Matelassage terminé (${totalPlis} plis) → Coupe déclenchée ✔`
          : nextStatut === 'en_cours'
            ? 'Matelassage démarré ▶'
            : 'Fiche Matelassage enregistrée ✔',
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      id={`fiche-${task.id}`}
      className={`fiche-card flex flex-col gap-3 rounded-xl bg-white p-4 shadow-sm ${
        highlightActive ? 'border-2 border-orange-400' : 'border border-gray-200'
      }`}
    >
      {/* En-tête clair : N° commande, Urgent, Titre, Temps & Boutons d'impression */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {orderRef && (
              <span className="rounded-md bg-ink px-2.5 py-1 font-mono text-sm font-bold text-white">
                {orderRef}
              </span>
            )}
            {task.priorite === 'haute' && (
              <span className="rounded-md bg-brand px-2.5 py-1 text-xs font-extrabold uppercase text-white">
                URGENT
              </span>
            )}
            <span className={`rounded-md border px-2.5 py-1 text-xs font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
            {task.started_at && (
              <span className="rounded-md bg-orange-50 px-2.5 py-1 text-xs font-bold text-orange-900">
                ⏱ {task.statut === 'en_cours' ? `Démarré ${formatWorkshopTime(task.started_at)} · ${formatMinutes(elapsedMin)}` : formatMinutes(elapsedMin)}
              </span>
            )}
          </div>
          <h3 className="mt-2 font-serif text-lg font-bold leading-snug text-ink sm:text-xl">
            {task.titre}
          </h3>
          <ArticleSpecsBadges {...extractSpecsFromTask(task)} compact />
        </div>

        <div className="no-print flex shrink-0 flex-wrap items-center gap-1.5">
          <PrintFicheBtn cardId={`fiche-${task.id}`} format="a5" label="🖨 Imprimer A5" />
          <PrintFicheBtn cardId={`fiche-${task.id}`} />
        </div>
      </div>

      {/* Résumé technique compact (1 ligne) : Tissu, Laize, Plis prévus, Besoin, Fichier PLT */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg bg-surface px-3 py-2 text-sm text-gray-800">
        {fabricLabel && (
          <span>
            <span className="text-gray-500">Tissu :</span> <strong>{fabricLabel}</strong>
          </span>
        )}
        {(d?.laize_cm ?? ptd?.laize_cm) != null && (
          <span>
            <span className="text-gray-500">Laize :</span> <strong>{d?.laize_cm ?? ptd?.laize_cm} cm</strong>
          </span>
        )}
        <span className="rounded bg-amber-100 px-2 py-0.5 font-extrabold text-amber-950">
          Plis : {totalPlis > 0 ? totalPlis : (d?.nb_plis ?? ex.nb_plis_trace ?? pex.nb_plis_trace ?? '—')}
        </span>
        {pex.longueur_trace_m && (
          <span>
            <span className="text-gray-500">Long. tracé :</span> <strong>{pex.longueur_trace_m} m</strong>
          </span>
        )}
        {pex.besoin_tissu_m && (
          <span>
            <span className="text-gray-500">Besoin :</span> <strong>{pex.besoin_tissu_m} m</strong>
          </span>
        )}
        {parsePltFiles(ex).map((pf) => (
          <a
            key={pf.url}
            href={pf.url}
            target="_blank"
            rel="noreferrer"
            download={pf.nom || undefined}
            className="no-print font-bold text-blue-700 underline"
          >
            📄 {pf.nom || 'Fichier .PLT'}
          </a>
        ))}
      </div>

      {/* Fiche papier Tenue Pro (le cœur de la page Poste : directement prête à remplir) */}
      <FichePapierTable
        header={header}
        onHeaderChange={(patch) => setHeader((h) => ({ ...h, ...patch }))}
        rows={rows}
        onRowsChange={setRows}
        readOnly={isDone}
      />

      {/* Actions principales */}
      {!isDone && (
        <div className="no-print flex flex-col gap-2 pt-1 sm:flex-row">
          {task.statut === 'a_faire' && (
            <Btn variant="orange" disabled={saving} onClick={() => saveFiche('en_cours')} className="!min-h-[50px] flex-1 !text-base !font-bold">
              ▶ Démarrer
            </Btn>
          )}
          <Btn variant="ghost" disabled={saving} onClick={() => saveFiche()} className="!min-h-[50px] !text-sm !font-bold">
            💾 Enregistrer
          </Btn>
          <Btn variant="green" disabled={saving || totalPlis <= 0} onClick={() => saveFiche('termine')} className="!min-h-[50px] flex-1 !text-base !font-bold">
            {totalPlis > 0 ? `✔ Terminer (${totalPlis} plis)` : 'Saisir N°plis pour terminer'}
          </Btn>
        </div>
      )}

      {/* Détails secondaires repliés par défaut (notes, photos, autres tracés, historique) */}
      <div className="no-print border-t border-gray-100 pt-2">
        <button
          type="button"
          onClick={() => setShowExtras((v) => !v)}
          className="inline-flex min-h-[40px] flex-wrap items-center gap-2 text-sm font-semibold text-gray-600 hover:text-ink"
        >
          <span>{showExtras ? '▾ Masquer notes, photos & détails' : '▸ Voir notes, photos & détails'}</span>
          {hasInstructions && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">📝 Consignes</span>
          )}
          {mergedImgs.length > 0 && (
            <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">
              🖼 {mergedImgs.length}
            </span>
          )}
          {commandeTraces.length > 0 && (
            <span className="rounded bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800">
              📐 {commandeTraces.length} tracé(s)
            </span>
          )}
        </button>

        {showExtras && (
          <div className="mt-3 flex flex-col gap-3">
            <HighlightedNotesBlock
              commandeId={task.commande_id}
              tacheId={task.id}
              legacyNote={task.instructions}
            />

            {(mergedImgs.length > 0 || header.type_marquage || ex.emplacements) && (
              <FicheCommandeCard
                client={header.client}
                telephone={header.telephone}
                typeMarquage={header.type_marquage}
                emplacements={ex.emplacements}
                dateMax={header.date_max}
                modele={header.modele}
                tailles={d?.tailles}
                images={mergedImgs}
              />
            )}

            {commandeTraces.length > 0 && (
              <div className="flex flex-col gap-1.5 rounded-lg border border-blue-200 bg-blue-50/50 p-3 text-xs">
                <div className="font-bold text-blue-900">
                  📐 Détails techniques par tracé ({commandeTraces.length})
                </div>
                {commandeTraces.map((tr) => {
                  const td = tr.tache_details;
                  const tex = td?.extras ?? {};
                  const plis = td?.nb_plis ?? (tex.nb_plis_trace ? Number(tex.nb_plis_trace) : null);
                  return (
                    <div key={tr.id} className="flex flex-col gap-1 rounded bg-white px-2.5 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-ink">
                          {tex.nt_ref ? `[${tex.nt_ref}] ` : ''}{tr.titre}
                          {td?.tissu_ref ? ` · ${td.tissu_ref}` : ''}
                          {td?.tissu_couleur ? ` (${td.tissu_couleur})` : ''}
                          {td?.laize_cm ? ` · Laize ${td.laize_cm} cm` : ''}
                        </span>
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${STATUT_JOUR_CLASSES[tr.statut]}`}>
                          {STATUT_JOUR_LABELS[tr.statut]}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {tex.conso_estimee && (
                          <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-950">
                            Qté estimée : {tex.conso_estimee} m
                          </span>
                        )}
                        {tex.besoin_tissu_m && (
                          <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-950">
                            🧵 Besoin : {tex.besoin_tissu_m} m
                          </span>
                        )}
                        {tex.longueur_trace_m && (
                          <span className="rounded bg-surface px-1.5 py-0.5 font-semibold text-ink">
                            Long. : {tex.longueur_trace_m} m
                          </span>
                        )}
                        {plis != null && (
                          <span className="rounded bg-surface px-1.5 py-0.5 font-bold text-ink">{plis} plis</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <LastUpdateBadge
              at={task.last_update_at}
              by={task.last_update_by}
              role={task.last_update_role}
              summary={task.last_update_summary}
              fallbackAt={task.updated_at}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** Carte compacte pour les fiches non démarrées ou terminées (s'ouvre sur clic ou passe en "En cours" via Démarrer). */
function CompactPosteRow({
  task,
  userId,
  commandeTraces,
  cmdImages,
  nowTick,
  showPlannedDate = false,
}: {
  task: TacheJour;
  userId: string;
  commandeTraces: TacheJour[];
  cmdImages?: TaskImage[];
  nowTick: number;
  showPlannedDate?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);

  const d = task.tache_details;
  const ex = d?.extras ?? {};
  const orderRef = ex.commande_ref || task.commandes?.reference || null;
  const sizes = formatTailles(d?.tailles);
  const nbPlis = d?.nb_plis ?? ((ex.nb_plis_trace ?? '').trim() !== '' ? Number(ex.nb_plis_trace) : null);
  const fabric = [d?.tissu_ref, d?.tissu_couleur].filter(Boolean).join(' · ');
  const isDone = task.statut === 'termine';

  async function quickStart() {
    setStarting(true);
    try {
      const patch: Record<string, unknown> = { statut: 'en_cours' };
      if (!task.assigne_a) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, 'Matelassage : démarré');
      toast('Tâche démarrée ▶ Fiche ouverte en haut', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setStarting(false);
    }
  }

  if (open) {
    return (
      <div className="flex flex-col gap-1.5">
        <div className="no-print flex justify-end">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 hover:text-ink"
          >
            ▾ Refermer la fiche
          </button>
        </div>
        <FicheMatelassageEditor
          task={task}
          userId={userId}
          commandeTraces={commandeTraces}
          cmdImages={cmdImages}
          nowTick={nowTick}
        />
      </div>
    );
  }

  return (
    <div
      className={`print-hide-on-single rounded-xl border bg-white p-4 shadow-sm ${
        task.priorite === 'haute' && !isDone ? 'border-l-4 border-brand' : 'border-gray-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {orderRef && (
            <span className="rounded-md bg-ink px-2.5 py-1 font-mono text-sm font-bold text-white">
              {orderRef}
            </span>
          )}
          {task.priorite === 'haute' && (
            <span className="rounded-md bg-brand px-2.5 py-1 text-xs font-extrabold uppercase text-white">
              URGENT
            </span>
          )}
          {showPlannedDate && (
            <span className="rounded-md bg-red-50 px-2 py-1 text-xs font-bold text-brand">
              {formatDate(getTaskPlannedDate(task))}
            </span>
          )}
          {ex.date_max && (
            <span className="rounded-md bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">
              📅 {ex.date_max}
            </span>
          )}
        </div>
        <span className={`rounded-md border px-2.5 py-1 text-xs font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
          {STATUT_JOUR_LABELS[task.statut]}
        </span>
      </div>

      <h3 className="mt-2 text-lg font-bold leading-snug text-ink">{task.titre}</h3>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-800">
        {sizes && (
          <span><span className="text-gray-500">Tailles :</span> <strong>{sizes}</strong></span>
        )}
        {nbPlis != null && Number.isFinite(nbPlis) && (
          <span className="rounded bg-amber-50 px-2 py-0.5 font-extrabold text-amber-950">{nbPlis} plis</span>
        )}
        {fabric && (
          <span><span className="text-gray-500">Tissu :</span> <strong>{fabric}</strong></span>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {!isDone ? (
          <Btn
            variant="orange"
            disabled={starting}
            onClick={quickStart}
            className="!min-h-[48px] w-full !text-base !font-bold sm:w-auto sm:min-w-[190px]"
          >
            {starting ? '…' : '▶ Démarrer'}
          </Btn>
        ) : (
          <span className="text-sm font-semibold text-green-700">
            ✔ Terminée {task.finished_at ? `à ${formatWorkshopTime(task.finished_at)}` : ''}
          </span>
        )}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-200 px-3 text-sm font-semibold text-gray-700 hover:bg-gray-50 hover:text-ink"
        >
          📋 {isDone ? 'Voir / Imprimer la fiche' : 'Ouvrir la fiche'}
        </button>
      </div>
    </div>
  );
}

export default function Matelassage() {
  const { session, hasAnyRole } = useAuth();
  const dp = useDateOrPeriodState();
  const { data: rawTasks = [], isLoading } = useMatelassageMaJourneeTasks(
    true,
    dp.mode,
    dp.date,
    dp.dateFrom,
    dp.dateTo,
  );
  const [searchCmd, setSearchCmd] = useState('');
  const [retardOpen, setRetardOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const uid = session?.user.id ?? '';
  const isManager = hasAnyRole(['admin', 'responsable', 'ordo']);

  const matTasks = useMemo(() => {
    const base = isManager
      ? rawTasks
      : rawTasks.filter((t) => t.assigne_a === uid || !t.assigne_a);
    if (!searchCmd.trim()) return base;
    return base.filter((t) => {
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
  }, [rawTasks, isManager, uid, searchCmd]);

  const today = todayDateStr();
  const grouped = useMemo(
    () =>
      groupMatelassageTasks(matTasks, {
        mode: dp.mode,
        date: dp.date,
        dateFrom: dp.dateFrom,
        dateTo: dp.dateTo,
        today,
      }),
    [matTasks, dp.mode, dp.date, dp.dateFrom, dp.dateTo, today],
  );

  const visibleTasks = useMemo(
    () => [...grouped.enCours, ...grouped.aFaireAujourdhui, ...grouped.enRetard, ...grouped.terminees],
    [grouped],
  );

  const cmdIds = [...new Set(visibleTasks.map((t) => t.commande_id).filter(Boolean) as string[])];
  const linkedTraceIds = [
    ...new Set(
      visibleTasks
        .flatMap((t) => [t.tache_parent_id, t.tache_details?.extras?.ref_trace_tache_id])
        .filter(Boolean) as string[],
    ),
  ];
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const { data: allCommandeTraces = [] } = useQuery({
    queryKey: ['taches_jour', 'traces_par_commande', cmdIds.join(','), linkedTraceIds.join(',')],
    enabled: cmdIds.length > 0 || linkedTraceIds.length > 0,
    queryFn: async () => {
      const results: TacheJour[] = [];
      const seen = new Set<string>();
      if (cmdIds.length > 0) {
        const { data, error } = await supabase
          .from('taches_jour')
          .select('id, commande_id, titre, modele, statut, date, tache_details(*)')
          .eq('role_cible', 'traceur')
          .in('commande_id', cmdIds)
          .order('created_at', { ascending: true });
        if (error) throw error;
        for (const r of (data ?? []) as unknown as TacheJour[]) {
          if (!seen.has(r.id)) { seen.add(r.id); results.push(r); }
        }
      }
      if (linkedTraceIds.length > 0) {
        const { data, error } = await supabase
          .from('taches_jour')
          .select('id, commande_id, titre, modele, statut, date, tache_details(*)')
          .eq('role_cible', 'traceur')
          .in('id', linkedTraceIds)
          .order('created_at', { ascending: true });
        if (error) throw error;
        for (const r of (data ?? []) as unknown as TacheJour[]) {
          if (!seen.has(r.id)) { seen.add(r.id); results.push(r); }
        }
      }
      return results;
    },
  });

  function tracesFor(t: TacheJour) {
    return allCommandeTraces.filter(
      (tr) =>
        (t.commande_id && tr.commande_id === t.commande_id) ||
        tr.id === t.tache_parent_id ||
        tr.id === t.tache_details?.extras?.ref_trace_tache_id,
    );
  }

  const isViewingToday =
    (dp.mode === 'jour' && dp.date === today) ||
    (dp.mode === 'periode' && today >= dp.dateFrom && today <= dp.dateTo);

  const todoTitle = isViewingToday
    ? "À faire aujourd'hui"
    : dp.mode === 'jour'
      ? `À faire le ${formatDate(dp.date)}`
      : 'À faire sur la période';

  const doneTitle = isViewingToday ? "Terminées aujourd'hui" : 'Terminées';

  return (
    <div className="flex flex-col gap-4 pb-8">
      <PageTitle
        right={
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
        }
      >
        Fiche Matelassage
      </PageTitle>

      <Input
        type="search"
        placeholder="Rechercher N° commande, produit, tissu…"
        value={searchCmd}
        onChange={(e) => setSearchCmd(e.target.value)}
        className="no-print !min-h-[46px] w-full !text-base"
      />

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-5">
          {/* 1. EN COURS : Fiche directement ouverte et prête à remplir */}
          <section
            aria-label="Fiche en cours"
            className="rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3 sm:p-4"
          >
            <div className="no-print mb-3 flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-orange-950 sm:text-xl">
                ▶ Fiche en cours
              </h2>
              <span className="rounded-full bg-orange-600 px-3 py-0.5 text-sm font-extrabold text-white">
                {grouped.enCours.length}
              </span>
            </div>

            {grouped.enCours.length === 0 ? (
              <p className="rounded-xl border border-dashed border-orange-300 bg-white/80 px-4 py-3 text-sm font-medium text-orange-900">
                Aucune tâche en cours. Appuyez sur <strong>▶ Démarrer</strong> ci-dessous pour ouvrir et remplir sa fiche.
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                {grouped.enCours.map((t) => (
                  <FicheMatelassageEditor
                    key={t.id}
                    task={t}
                    userId={uid}
                    commandeTraces={tracesFor(t)}
                    cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                    nowTick={nowTick}
                    highlightActive
                  />
                ))}
              </div>
            )}
          </section>

          {/* 2. À FAIRE AUJOURD'HUI : cartes compactes */}
          <section aria-label={todoTitle} className="flex flex-col gap-3">
            <div className="print-hide-on-single flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-ink sm:text-xl">
                {todoTitle}
              </h2>
              <span className="rounded-full bg-ink px-3 py-0.5 text-sm font-extrabold text-white">
                {grouped.aFaireAujourdhui.length}
              </span>
            </div>

            {grouped.aFaireAujourdhui.length === 0 ? (
              <Empty text="Aucune fiche à faire pour cette date." />
            ) : (
              <div className="flex flex-col gap-3">
                {grouped.aFaireAujourdhui.map((t) => (
                  <CompactPosteRow
                    key={t.id}
                    task={t}
                    userId={uid}
                    commandeTraces={tracesFor(t)}
                    cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                    nowTick={nowTick}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 3. EN RETARD (replié par défaut) */}
          <section
            aria-label="En retard"
            className="rounded-2xl border border-red-200 bg-red-50/40"
          >
            <button
              type="button"
              onClick={() => setRetardOpen((v) => !v)}
              aria-expanded={retardOpen}
              className="print-hide-on-single flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-lg font-bold text-brand">{retardOpen ? '▾' : '▸'}</span>
                <span className="font-serif text-lg font-extrabold text-ink">En retard</span>
                <span
                  className={`rounded-full px-3 py-0.5 text-sm font-extrabold ${
                    grouped.enRetard.length > 0 ? 'bg-brand text-white' : 'bg-gray-200 text-gray-600'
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
                  <p className="text-sm text-gray-500">Aucune fiche en retard.</p>
                ) : (
                  grouped.enRetard.map((t) => (
                    <CompactPosteRow
                      key={t.id}
                      task={t}
                      userId={uid}
                      commandeTraces={tracesFor(t)}
                      cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                      nowTick={nowTick}
                      showPlannedDate
                    />
                  ))
                )}
              </div>
            )}
          </section>

          {/* 4. TERMINÉES AUJOURD'HUI (replié par défaut) */}
          <section
            aria-label={doneTitle}
            className="rounded-2xl border border-green-200 bg-green-50/40"
          >
            <button
              type="button"
              onClick={() => setDoneOpen((v) => !v)}
              aria-expanded={doneOpen}
              className="print-hide-on-single flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-lg font-bold text-green-700">{doneOpen ? '▾' : '▸'}</span>
                <span className="font-serif text-lg font-extrabold text-ink">{doneTitle}</span>
                <span
                  className={`rounded-full px-3 py-0.5 text-sm font-extrabold ${
                    grouped.terminees.length > 0 ? 'bg-green-600 text-white' : 'bg-gray-200 text-gray-600'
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
                  <p className="text-sm text-gray-500">Aucune fiche terminée.</p>
                ) : (
                  grouped.terminees.map((t) => (
                    <CompactPosteRow
                      key={t.id}
                      task={t}
                      userId={uid}
                      commandeTraces={tracesFor(t)}
                      cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                      nowTick={nowTick}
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
