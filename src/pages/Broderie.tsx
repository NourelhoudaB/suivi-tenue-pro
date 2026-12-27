import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { formatTailles, todayDateStr, useTachesRoleJourOuPeriode } from '../lib/planJour';
import { getTaskPlannedDate, groupMatelassageTasks } from '../lib/matelassageJournee';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { hasBroderie, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatDateTime, formatTaskDuration, matchesOrderSearch } from '../lib/format';
import { getTaskDeliveryDate, getTaskOriginBadge, sortPersoTasks } from '../lib/impressionSort';
import type { ConceptionLogo, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { ArticleSpecsBadges } from '../components/ArticleSpecsBadges';
import { extractSpecsFromTask } from '../lib/articleSpecs';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { PersoExecutionPanel } from '../components/PersoExecutionPanel';
import { StandaloneConceptionsLogoPanel, TaskConceptionsLogo, useConceptionsLogoByDestination } from '../components/ConceptionsLogoBlock';
import { uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

type Provenance = 'etiquetage' | 'stock';
type ProvenanceFilter = 'toutes' | Provenance;
type BroderieStepKey =
  | 'reception_pieces'
  | 'prep_wilcom'
  | 'broderie_en_cours'
  | 'controle_qualite'
  | 'termine';

interface BroderieStepLogEntry {
  by: string;
  at: string;
}

interface WilcomHistoryEntry {
  url: string;
  nom: string;
  ext: string;
  notes?: string;
  by: string;
  at: string;
}

const BRODERIE_STEPS: { key: BroderieStepKey; label: string; shortLabel: string }[] = [
  { key: 'reception_pieces', label: '1. Réception des pièces', shortLabel: 'Réception' },
  { key: 'prep_wilcom', label: '2. Préparation du fichier Wilcom et réglage de la machine', shortLabel: 'Prép. Wilcom' },
  { key: 'broderie_en_cours', label: '3. Broderie en cours', shortLabel: 'Broderie' },
  { key: 'controle_qualite', label: '4. Contrôle qualité', shortLabel: 'Qualité' },
  { key: 'termine', label: '5. Terminé', shortLabel: 'Terminé' },
];

const WILCOM_EXTS = ['.EMB', '.DST', '.PES'] as const;

function parseStepLog(raw?: string): Partial<Record<BroderieStepKey, BroderieStepLogEntry>> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function parseWilcomHistory(raw?: string): WilcomHistoryEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function detectExt(fileName?: string, explicitExt?: string): string {
  if (explicitExt && WILCOM_EXTS.includes(explicitExt.toUpperCase() as (typeof WILCOM_EXTS)[number])) {
    return explicitExt.toUpperCase();
  }
  const m = /\.(emb|dst|pes)$/i.exec(fileName ?? '');
  return m ? `.${m[1].toUpperCase()}` : '.EMB';
}

function replaceFileExt(fileName: string, nextExt: string): string {
  const clean = fileName.trim();
  if (!clean) return `fichier_wilcom${nextExt.toLowerCase()}`;
  if (/\.[a-z0-9]+$/i.test(clean)) return clean.replace(/\.[a-z0-9]+$/i, nextExt.toLowerCase());
  return `${clean}${nextExt.toLowerCase()}`;
}

function getTaskProvenance(task: TacheJour): Provenance {
  const ex = task.tache_details?.extras ?? {};
  return ex.broderie_provenance === 'stock' || ex.produit_fini === '1' ? 'stock' : 'etiquetage';
}

function getTaskQty(task: TacheJour): number {
  const d = task.tache_details;
  if (d?.quantite_prevue && d.quantite_prevue > 0) return d.quantite_prevue;
  return (d?.tailles ?? []).reduce((s, t) => s + (Number(t.quantite) || 0), 0);
}

function FicheBroderieCard({
  task,
  userId,
  userName,
  conceptions,
  highlightActive = false,
}: {
  task: TacheJour;
  userId: string;
  userName: string;
  conceptions: ConceptionLogo[];
  highlightActive?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const telephone = ex.client_tel || '';
  const modele = task.modele || task.titre;
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const emplacements = ex.emplacements || '';
  const sizes = formatTailles(d?.tailles);
  const totalQty = getTaskQty(task);
  const provenance = getTaskProvenance(task);
  const isFromStock = provenance === 'stock';
  const taskLogos = conceptions.filter((c) => c.commande_id && c.commande_id === task.commande_id);
  const photoCount = (task.task_images ?? []).length;
  const hasNote = Boolean(task.instructions?.trim());

  const [remarque, setRemarque] = useState(ex.broderie_remarque ?? '');
  const [stepLog, setStepLog] = useState<Partial<Record<BroderieStepKey, BroderieStepLogEntry>>>(() =>
    parseStepLog(ex.broderie_steps_log),
  );

  // Wilcom modifiable (fichier + extension .EMB / .DST / .PES + historique des anciennes versions)
  const [wilcomUrl, setWilcomUrl] = useState(ex.wilcom_fiche_url ?? '');
  const [wilcomNom, setWilcomNom] = useState(ex.wilcom_fiche_nom ?? '');
  const [wilcomExt, setWilcomExt] = useState(() => detectExt(ex.wilcom_fiche_nom, ex.wilcom_ext));
  const [wilcomNotes, setWilcomNotes] = useState(ex.wilcom_fiche_notes ?? '');
  const [wilcomHistory, setWilcomHistory] = useState<WilcomHistoryEntry[]>(() =>
    parseWilcomHistory(ex.wilcom_history),
  );
  const [showWilcomHisto, setShowWilcomHisto] = useState(false);
  const [uploadingWilcom, setUploadingWilcom] = useState(false);

  const [saving, setSaving] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [, setTick] = useState(0);

  const isDone = task.statut === 'termine';
  const isRunning = task.statut === 'en_cours';
  const isUrgent = task.priorite === 'haute';
  const completedCount = BRODERIE_STEPS.filter((s) => Boolean(stepLog[s.key])).length;
  const currentStepIdx = BRODERIE_STEPS.findIndex((s) => !stepLog[s.key]);

  useEffect(() => {
    if (!isRunning) return;
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, [isRunning]);

  async function persistAll(opts: {
    nextStepLog?: Partial<Record<BroderieStepKey, BroderieStepLogEntry>>;
    nextWilcomUrl?: string;
    nextWilcomNom?: string;
    nextWilcomExt?: string;
    nextWilcomHistory?: WilcomHistoryEntry[];
    nextStatut?: 'en_cours' | 'termine';
    summary: string;
    toastMsg: string;
  }) {
    setSaving(true);
    try {
      const finalStepLog = opts.nextStepLog ?? stepLog;
      const finalUrl = opts.nextWilcomUrl ?? wilcomUrl;
      const finalNom = opts.nextWilcomNom ?? wilcomNom;
      const finalExt = opts.nextWilcomExt ?? wilcomExt;
      const finalHistory = opts.nextWilcomHistory ?? wilcomHistory;

      const nextExtras: Record<string, string> = {
        ...ex,
        broderie_provenance: provenance,
        broderie_remarque: remarque.trim(),
        broderie_steps_log: JSON.stringify(finalStepLog),
        wilcom_fiche_url: finalUrl,
        wilcom_fiche_nom: finalNom,
        wilcom_ext: finalExt,
        wilcom_fiche_notes: wilcomNotes.trim(),
        wilcom_history: JSON.stringify(finalHistory),
      };
      if (navigator.onLine) {
        const { error } = await supabase.from('tache_details').upsert({
          tache_id: task.id,
          tissu_ref: d?.tissu_ref ?? '',
          tissu_couleur: d?.tissu_couleur ?? '',
          tissu_dispo_m: d?.tissu_dispo_m ?? null,
          laize_cm: d?.laize_cm ?? null,
          nb_plis: d?.nb_plis ?? null,
          fournisseur: d?.fournisseur ?? '',
          longueur_matelas: d?.longueur_matelas ?? null,
          lot: d?.lot ?? '',
          tailles: d?.tailles ?? [],
          quantite_prevue: d?.quantite_prevue ?? 0,
          extras: nextExtras,
        }, { onConflict: 'tache_id' });
        if (error) throw error;
      }

      if (opts.nextStatut) {
        const patch: Record<string, unknown> = { statut: opts.nextStatut };
        if (!task.assigne_a && userId) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, opts.summary);
      toast(opts.toastMsg, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function validateStep(idx: number) {
    const step = BRODERIE_STEPS[idx];
    const nowIso = new Date().toISOString();
    const nextLog: Partial<Record<BroderieStepKey, BroderieStepLogEntry>> = {
      ...stepLog,
      [step.key]: { by: userName || 'Broderie', at: nowIso },
    };
    setStepLog(nextLog);
    const nextStatut: 'en_cours' | 'termine' | undefined =
      step.key === 'termine' ? 'termine' : task.statut === 'a_faire' ? 'en_cours' : undefined;
    await persistAll({
      nextStepLog: nextLog,
      nextStatut,
      summary: `Broderie : ${step.label} validée`,
      toastMsg: `${step.label} validée ✔`,
    });
  }

  async function handleWilcomUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const extMatch = /\.(emb|dst|pes)$/i.exec(file.name);
    if (!extMatch) {
      toast('Format non autorisé : utilisez uniquement .EMB, .DST ou .PES', 'err');
      e.target.value = '';
      return;
    }
    const nextExt = `.${extMatch[1].toUpperCase()}`;
    setUploadingWilcom(true);
    try {
      const nextUrl = await uploadToTaskImages(file, 'wilcom');
      const nextHistory = [...wilcomHistory];
      if (wilcomUrl || wilcomNom) {
        nextHistory.unshift({
          url: wilcomUrl,
          nom: wilcomNom || `fichier${wilcomExt.toLowerCase()}`,
          ext: wilcomExt,
          notes: wilcomNotes.trim() || undefined,
          by: userName || 'Broderie',
          at: new Date().toISOString(),
        });
      }
      setWilcomUrl(nextUrl);
      setWilcomNom(file.name);
      setWilcomExt(nextExt);
      setWilcomHistory(nextHistory);
      await persistAll({
        nextWilcomUrl: nextUrl,
        nextWilcomNom: file.name,
        nextWilcomExt: nextExt,
        nextWilcomHistory: nextHistory,
        summary: `Broderie : fichier Wilcom remplacé (${file.name})`,
        toastMsg: `Fichier Wilcom « ${file.name} » enregistré (ancienne version conservée) ✔`,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload Wilcom', 'err');
    } finally {
      setUploadingWilcom(false);
      e.target.value = '';
    }
  }

  async function handleChangeWilcomExt(nextExt: string) {
    if (nextExt === wilcomExt) return;
    const nextHistory = [...wilcomHistory];
    if (wilcomUrl || wilcomNom) {
      nextHistory.unshift({
        url: wilcomUrl,
        nom: wilcomNom || `fichier${wilcomExt.toLowerCase()}`,
        ext: wilcomExt,
        notes: wilcomNotes.trim() || undefined,
        by: userName || 'Broderie',
        at: new Date().toISOString(),
      });
    }
    const renamed = replaceFileExt(wilcomNom || modele, nextExt);
    setWilcomExt(nextExt);
    setWilcomNom(renamed);
    setWilcomHistory(nextHistory);
    await persistAll({
      nextWilcomNom: renamed,
      nextWilcomExt: nextExt,
      nextWilcomHistory: nextHistory,
      summary: `Broderie : extension Wilcom modifiée (${wilcomExt} → ${nextExt})`,
      toastMsg: `Extension Wilcom modifiée en ${nextExt} (historique conservé) ✔`,
    });
  }

  return (
    <Card
      id={`fiche-${task.id}`}
      className={`fiche-card flex flex-col gap-3 ${highlightActive ? 'border-2 border-orange-400 bg-white shadow-sm' : ''}`}
    >
      {/* En-tête clair */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {isUrgent && (
              <span className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-bold uppercase text-white">
                Urgent
              </span>
            )}
            <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          </div>
          <ArticleSpecsBadges {...extractSpecsFromTask(task)} compact />
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-gray-700">
            {commandeRef && <span className="rounded bg-surface px-2 py-0.5 text-ink">Cmd : {commandeRef}</span>}
            {client && <span className="rounded bg-surface px-2 py-0.5 text-ink">👤 {client}</span>}
            <span
              className={`rounded px-2 py-0.5 ${
                isFromStock ? 'bg-emerald-50 text-emerald-900' : 'bg-blue-50 text-blue-900'
              }`}
            >
              {isFromStock ? '📦 Stock' : '🏷 Étiquetage'}
            </span>
            {totalQty > 0 && <span className="rounded bg-surface px-2 py-0.5 text-ink">{totalQty} pcs</span>}
            {sizes && <span className="rounded bg-surface px-2 py-0.5 text-gray-700">{sizes}</span>}
            {emplacements && <span className="rounded bg-indigo-50 px-2 py-0.5 text-indigo-900">📍 {emplacements}</span>}
            {ex.date_max && <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-900">⏳ {formatDate(ex.date_max)}</span>}
            {task.started_at && (
              <span className={`rounded px-2 py-0.5 ${isRunning ? 'bg-orange-100 text-orange-800' : 'bg-green-100 text-green-800'}`}>
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <PrintFicheBtn cardId={`fiche-${task.id}`} />
          <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${STATUT_JOUR_CLASSES[task.statut]}`}>
            {STATUT_JOUR_LABELS[task.statut]}
          </span>
        </div>
      </div>

      {/* Réceptions partielles, écarts, Démarrer (limité au reçu), Pause (motif obligatoire), Reprendre, Terminer */}
      <PersoExecutionPanel
        task={task}
        userId={userId}
        userName={userName}
        serviceLabel="Broderie"
        defaultSourceType={isFromStock ? 'stock' : 'etiquetage'}
      />

      {/* 1. Suivi des 5 étapes de Broderie (action prioritaire) */}
      <div className="flex flex-col gap-2 rounded-lg border border-gray-300 bg-surface/60 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-brand">🧵 Étapes Broderie</span>
          <span className="font-bold text-ink">{completedCount} / {BRODERIE_STEPS.length}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
          <div
            className="h-full rounded-full bg-brand transition-all"
            style={{ width: `${Math.round((completedCount / BRODERIE_STEPS.length) * 100)}%` }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          {BRODERIE_STEPS.map((step, idx) => {
            const entry = stepLog[step.key];
            const done = Boolean(entry);
            const isCurrent = !isDone && idx === currentStepIdx;
            return (
              <div
                key={step.key}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                  done
                    ? 'border-green-300 bg-green-50/70 text-green-900'
                    : isCurrent
                      ? 'border-brand bg-white font-semibold text-ink shadow-sm'
                      : 'border-gray-200 bg-gray-50 text-gray-400'
                }`}
              >
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span>{done ? '✔' : isCurrent ? '▶' : '🔒'}</span>
                    <span>{step.label}</span>
                  </div>
                  {entry && (
                    <span className="pl-5 text-[11px] font-normal text-green-800">
                      Par <strong>{entry.by}</strong> le {formatDateTime(entry.at)}
                    </span>
                  )}
                </div>
                {done ? (
                  <span className="text-[11px] font-bold text-green-700">Fait</span>
                ) : isCurrent ? (
                  <Btn
                    type="button"
                    variant="green"
                    disabled={saving}
                    onClick={() => validateStep(idx)}
                    className="!min-h-[38px] px-3 text-xs font-bold"
                  >
                    {saving ? '…' : '✔ Valider'}
                  </Btn>
                ) : (
                  <span className="text-[10px]">Étape précédente requise</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Fichier & Extension Wilcom (.EMB, .DST, .PES) avec historique */}
      <div className="flex flex-col gap-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-blue-950">🧵 Fichier &amp; Extension Wilcom</div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Extension Wilcom"
              disabled={isDone || saving}
              value={wilcomExt}
              onChange={(e) => handleChangeWilcomExt(e.target.value)}
              className="!min-h-[36px] bg-white text-xs font-bold"
            >
              {WILCOM_EXTS.map((ext) => (
                <option key={ext} value={ext}>{ext}</option>
              ))}
            </Select>
            {!isDone && (
              <label className="cursor-pointer rounded border border-blue-400 bg-white px-2.5 py-1.5 font-semibold text-blue-900 hover:border-brand hover:text-brand">
                {uploadingWilcom ? 'Envoi…' : wilcomUrl ? '↻ Remplacer (.EMB/.DST/.PES)' : '📎 Joindre (.EMB/.DST/.PES)'}
                <input
                  type="file"
                  accept=".emb,.EMB,.dst,.DST,.pes,.PES"
                  className="hidden"
                  disabled={uploadingWilcom || saving}
                  onChange={handleWilcomUpload}
                />
              </label>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {wilcomUrl ? (
            <a
              href={wilcomUrl}
              target="_blank"
              rel="noreferrer"
              download={wilcomNom || undefined}
              className="w-fit rounded border border-blue-300 bg-white px-2.5 py-1 font-semibold text-blue-800 hover:border-brand hover:text-brand"
            >
              ⬇ {wilcomNom || `fiche${wilcomExt.toLowerCase()}`} ({wilcomExt})
            </a>
          ) : (
            <span className="text-gray-500">Aucun fichier Wilcom joint (extension : <strong>{wilcomExt}</strong>)</span>
          )}
        </div>

        <Input
          disabled={isDone}
          value={wilcomNotes}
          onChange={(e) => setWilcomNotes(e.target.value)}
          placeholder="Notes techniques Wilcom (points, fils, réglages…)"
          className="!min-h-[38px] bg-white text-xs"
        />

        {wilcomHistory.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowWilcomHisto((v) => !v)}
              className="font-semibold text-blue-800 underline"
            >
              {showWilcomHisto
                ? '▾ Masquer les anciennes versions Wilcom'
                : `▸ Historique Wilcom (${wilcomHistory.length} ancienne(s) version(s))`}
            </button>
            {showWilcomHisto && (
              <ul className="mt-1.5 flex flex-col gap-1 rounded border border-blue-200 bg-white p-2">
                {wilcomHistory.map((h, i) => (
                  <li key={`${h.at}-${i}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-1 last:border-0 last:pb-0">
                    <span>
                      <strong>{h.nom}</strong> ({h.ext}) · par {h.by} le {formatDateTime(h.at)}
                    </span>
                    {h.url && (
                      <a href={h.url} target="_blank" rel="noreferrer" download={h.nom} className="font-semibold text-blue-700 underline">
                        Télécharger
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* 3. Remarque rapide + Actions */}
      <Input
        disabled={isDone}
        value={remarque}
        onChange={(e) => setRemarque(e.target.value)}
        placeholder="Remarque broderie machine (optionnel)"
        className="!min-h-[40px] text-xs"
      />

      {!isDone && (
        <div className="no-print flex flex-wrap gap-2">
          {task.statut === 'a_faire' && (
            <Btn
              variant="orange"
              disabled={saving}
              onClick={() => validateStep(0)}
              className="!min-h-[44px] flex-1"
            >
              ▶ Démarrer (1. Réception)
            </Btn>
          )}
          <Btn
            variant="ghost"
            disabled={saving}
            onClick={() =>
              persistAll({
                summary: 'Machine Broderie : fiche mise à jour',
                toastMsg: 'Fiche Machine Broderie enregistrée ✔',
              })
            }
            className="!min-h-[44px] text-xs"
          >
            💾 Enregistrer
          </Btn>
          <Btn
            variant="green"
            disabled={saving}
            onClick={() => {
              const nowIso = new Date().toISOString();
              const nextLog = { ...stepLog };
              if (!nextLog.termine) nextLog.termine = { by: userName || 'Broderie', at: nowIso };
              setStepLog(nextLog);
              persistAll({
                nextStepLog: nextLog,
                nextStatut: 'termine',
                summary: 'Machine Broderie : terminée',
                toastMsg: 'Broderie terminée ✔ (durée enregistrée automatiquement)',
              });
            }}
            className="!min-h-[44px] flex-1"
          >
            ✔ Terminer
          </Btn>
        </div>
      )}

      {/* Tiroir secondaire (replié par défaut) : Fiche commande, photos, logos graphiste, notes, historique */}
      <div className="no-print border-t border-gray-200 pt-2">
        <button
          type="button"
          onClick={() => setShowDetails((v) => !v)}
          className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg bg-surface/80 px-3 py-2 text-left text-xs font-semibold text-ink hover:bg-surface"
        >
          <span>{showDetails ? '▾ Masquer fiche, logos & notes' : '▸ Voir fiche commande, logos & notes'}</span>
          <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {taskLogos.length > 0 && (
              <span className="rounded-full bg-purple-100 px-2 py-0.5 font-bold text-purple-900">
                🎨 {taskLogos.length} logo{taskLogos.length > 1 ? 's' : ''}
              </span>
            )}
            {hasNote && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
                📝 Note
              </span>
            )}
            {photoCount > 0 && (
              <span className="rounded-full bg-blue-100 px-2 py-0.5 font-bold text-blue-900">
                🖼 {photoCount}
              </span>
            )}
          </span>
        </button>

        {showDetails && (
          <div className="mt-3 flex flex-col gap-3">
            <HighlightedNotesBlock
              commandeId={task.commande_id}
              tacheId={task.id}
              legacyNote={task.instructions}
            />
            <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />
            <FicheCommandeCard
              client={client}
              telephone={telephone}
              typeMarquage={ex.type_marquage || 'Broderie'}
              emplacements={emplacements}
              dateMax={ex.date_max || ''}
              modele={modele}
              tailles={d?.tailles}
              images={task.task_images}
              commandeId={task.commande_id}
            />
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
    </Card>
  );
}

function CompactBroderieRow({
  task,
  userId,
  userName,
  conceptions,
  isOverdue = false,
}: {
  task: TacheJour;
  userId: string;
  userName: string;
  conceptions: ConceptionLogo[];
  isOverdue?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [starting, setStarting] = useState(false);

  const d = task.tache_details;
  const ex = d?.extras ?? {};
  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const emplacements = ex.emplacements || '';
  const totalQty = getTaskQty(task);
  const sizes = formatTailles(d?.tailles);
  const provenance = getTaskProvenance(task);
  const isFromStock = provenance === 'stock';
  const stepLog = parseStepLog(ex.broderie_steps_log);
  const completedCount = BRODERIE_STEPS.filter((s) => Boolean(stepLog[s.key])).length;
  const hasWilcom = Boolean(ex.wilcom_fiche_url);
  const wilcomExt = detectExt(ex.wilcom_fiche_nom, ex.wilcom_ext);
  const isUrgent = task.priorite === 'haute';
  const isDone = task.statut === 'termine';
  const taskLogosCount = conceptions.filter((c) => c.commande_id && c.commande_id === task.commande_id).length;
  const hasNote = Boolean(task.instructions?.trim());
  const plannedDate = getTaskPlannedDate(task);

  async function handleStart() {
    setStarting(true);
    try {
      const nowIso = new Date().toISOString();
      const nextLog: Partial<Record<BroderieStepKey, BroderieStepLogEntry>> = {
        ...stepLog,
        reception_pieces: stepLog.reception_pieces ?? { by: userName || 'Broderie', at: nowIso },
      };
      const nextExtras: Record<string, string> = {
        ...ex,
        broderie_provenance: provenance,
        broderie_steps_log: JSON.stringify(nextLog),
      };
      if (navigator.onLine) {
        const { error } = await supabase.from('tache_details').upsert({
          tache_id: task.id,
          tissu_ref: d?.tissu_ref ?? '',
          tissu_couleur: d?.tissu_couleur ?? '',
          tissu_dispo_m: d?.tissu_dispo_m ?? null,
          laize_cm: d?.laize_cm ?? null,
          nb_plis: d?.nb_plis ?? null,
          fournisseur: d?.fournisseur ?? '',
          longueur_matelas: d?.longueur_matelas ?? null,
          lot: d?.lot ?? '',
          tailles: d?.tailles ?? [],
          quantite_prevue: d?.quantite_prevue ?? 0,
          extras: nextExtras,
        }, { onConflict: 'tache_id' });
        if (error) throw error;
      }

      const patch: Record<string, unknown> = { statut: 'en_cours' };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, 'Broderie : 1. Réception des pièces validée');
      toast('Broderie démarrée → déplacée dans « En cours » ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-3 shadow-sm ${
          isUrgent ? 'border-red-300 bg-red-50/30' : isOverdue ? 'border-amber-300' : 'border-gray-200'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {isUrgent && (
              <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                Urgent
              </span>
            )}
            <span className="font-serif text-sm font-bold text-ink sm:text-base">{task.titre}</span>
            <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-gray-700">
            {commandeRef && <span className="font-semibold text-ink">Cmd {commandeRef}</span>}
            {client && <span>👤 {client}</span>}
            {(() => {
              const ob = getTaskOriginBadge(task);
              const deliv = getTaskDeliveryDate(task);
              return (
                <>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${ob.className}`}>
                    {ob.label}
                  </span>
                  {deliv && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-950">
                      📅 Livr. {formatDate(deliv)}
                    </span>
                  )}
                </>
              );
            })()}
            {totalQty > 0 && <span className="font-semibold">{totalQty} pcs</span>}
            {sizes && <span className="text-gray-600">({sizes})</span>}
            {emplacements && <span className="text-indigo-800">📍 {emplacements}</span>}
            {ex.date_max && <span className="font-medium text-amber-800">⏳ {formatDate(ex.date_max)}</span>}
            {isOverdue && <span className="font-semibold text-red-700">Prévu le {formatDate(plannedDate)}</span>}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded-full bg-surface px-2 py-0.5 font-bold text-ink">
              🧵 {completedCount}/{BRODERIE_STEPS.length} étapes
            </span>
            {hasWilcom && (
              <span className="rounded-full bg-blue-100 px-2 py-0.5 font-semibold text-blue-900">
                📎 Wilcom ({wilcomExt})
              </span>
            )}
            {taskLogosCount > 0 && (
              <span className="rounded-full bg-purple-100 px-2 py-0.5 font-semibold text-purple-900">
                🎨 {taskLogosCount}
              </span>
            )}
            {hasNote && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                📝 Note
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!isDone && task.statut === 'a_faire' && (
            <Btn
              type="button"
              variant="orange"
              disabled={starting}
              onClick={handleStart}
              className="!min-h-[42px] px-4 text-sm font-bold"
            >
              {starting ? '…' : '▶ Démarrer'}
            </Btn>
          )}
          <Btn
            type="button"
            variant="ghost"
            onClick={() => setExpanded((v) => !v)}
            className="!min-h-[42px] px-3 text-xs font-semibold"
          >
            {expanded ? 'Fermer ▴' : 'Détails ▾'}
          </Btn>
        </div>
      </div>

      {expanded && (
        <div className="pl-1 sm:pl-3">
          <FicheBroderieCard
            task={task}
            userId={userId}
            userName={userName}
            conceptions={conceptions}
          />
        </div>
      )}
    </div>
  );
}

export default function Broderie() {
  const { session, profile } = useAuth();
  const dp = useDateOrPeriodState();
  const [search, setSearch] = useState('');
  const [provFilter, setProvFilter] = useState<ProvenanceFilter>('toutes');
  const [showOverdue, setShowOverdue] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [showLogosPanel, setShowLogosPanel] = useState(false);

  const { data: tasks = [], isLoading } = useTachesRoleJourOuPeriode(
    'responsable_broderie',
    dp.mode,
    dp.date,
    dp.dateFrom,
    dp.dateTo,
  );
  const { data: conceptions = [] } = useConceptionsLogoByDestination('broderie');

  const broderieTasks = useMemo(
    () =>
      tasks.filter((t) => {
        const marquage = t.tache_details?.extras?.type_marquage;
        return !marquage || hasBroderie(marquage);
      }),
    [tasks],
  );

  const taskCmdIds = useMemo(
    () => new Set(broderieTasks.map((t) => t.commande_id).filter(Boolean) as string[]),
    [broderieTasks],
  );

  const standaloneLogosCount = useMemo(
    () => conceptions.filter((c) => !c.commande_id || !taskCmdIds.has(c.commande_id)).length,
    [conceptions, taskCmdIds],
  );

  const filteredTasks = useMemo(() => {
    const q = search.trim();
    return broderieTasks.filter((t) => {
      if (provFilter !== 'toutes' && getTaskProvenance(t) !== provFilter) return false;
      if (!q) return true;
      const ex = t.tache_details?.extras ?? {};
      return matchesOrderSearch(q, [
        t.titre,
        t.modele,
        t.instructions,
        ex.commande_ref,
        t.commandes?.reference,
        ex.client_nom,
        t.commandes?.clients?.nom,
        ex.emplacements,
        ex.wilcom_fiche_nom,
        ex.broderie_remarque,
      ]);
    });
  }, [broderieTasks, provFilter, search]);

  const grouped = useMemo(() => {
    const raw = groupMatelassageTasks(filteredTasks, {
      mode: dp.mode,
      date: dp.date,
      dateFrom: dp.dateFrom,
      dateTo: dp.dateTo,
    });
    return {
      enCours: sortPersoTasks(raw.enCours),
      aFaireAujourdhui: sortPersoTasks(raw.aFaireAujourdhui),
      enRetard: sortPersoTasks(raw.enRetard),
      terminees: raw.terminees,
    };
  }, [filteredTasks, dp.mode, dp.date, dp.dateFrom, dp.dateTo]);

  const today = todayDateStr();
  const isTodaySelected = dp.mode === 'jour' && dp.date === today;
  const todoTitle =
    dp.mode === 'periode'
      ? 'À faire sur la période'
      : isTodaySelected
        ? "À faire aujourd'hui"
        : `À faire le ${formatDate(dp.date)}`;
  const doneTitle =
    dp.mode === 'periode'
      ? 'Terminées sur la période'
      : isTodaySelected
        ? "Terminées aujourd'hui"
        : `Terminées le ${formatDate(dp.date)}`;

  const userId = session?.user.id ?? '';
  const userName = profile?.full_name ?? 'Broderie';

  return (
    <div className="flex flex-col gap-4 pb-10">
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
        Machine Broderie
      </PageTitle>

      {/* Synthèse rapide + Recherche + Filtre provenance */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-lg border border-orange-200 bg-orange-50/70 px-3 py-2">
            <div className="text-[11px] font-semibold text-orange-800">En cours</div>
            <div className="text-xl font-extrabold text-orange-950">{grouped.enCours.length}</div>
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2">
            <div className="text-[11px] font-semibold text-blue-800">À faire</div>
            <div className="text-xl font-extrabold text-blue-950">{grouped.aFaireAujourdhui.length}</div>
          </div>
          <button
            type="button"
            onClick={() => setShowOverdue((v) => !v)}
            className="rounded-lg border border-red-200 bg-red-50/70 px-3 py-2 text-left transition hover:bg-red-100/70"
          >
            <div className="text-[11px] font-semibold text-red-800">En retard</div>
            <div className="text-xl font-extrabold text-red-950">{grouped.enRetard.length}</div>
          </button>
          <button
            type="button"
            onClick={() => setShowDone((v) => !v)}
            className="rounded-lg border border-green-200 bg-green-50/70 px-3 py-2 text-left transition hover:bg-green-100/70"
          >
            <div className="text-[11px] font-semibold text-green-800">Terminées</div>
            <div className="text-xl font-extrabold text-green-950">{grouped.terminees.length}</div>
          </button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher par commande, client, modèle, Wilcom…"
            className="!min-h-[42px] flex-1 text-sm"
          />
          <div className="flex shrink-0 flex-wrap gap-1.5">
            {(
              [
                { id: 'toutes', label: 'Toutes' },
                { id: 'etiquetage', label: '🏷 Étiquetage' },
                { id: 'stock', label: '📦 Stock' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setProvFilter(opt.id)}
                className={`min-h-[38px] rounded-lg border px-3 text-xs font-bold transition ${
                  provFilter === opt.id
                    ? 'border-ink bg-ink text-white'
                    : 'border-gray-300 bg-white text-ink hover:bg-surface'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Conceptions logo Graphiste (repliées par défaut) */}
      {standaloneLogosCount > 0 && (
        <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3">
          <button
            type="button"
            onClick={() => setShowLogosPanel((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left text-sm font-bold text-purple-950"
          >
            <span>🎨 Conceptions logo Broderie reçues du Graphiste</span>
            <span className="flex items-center gap-2">
              <span className="rounded-full bg-purple-700 px-2.5 py-0.5 text-xs font-extrabold text-white">
                {standaloneLogosCount}
              </span>
              <span className="text-xs font-semibold">{showLogosPanel ? 'Masquer ▴' : 'Voir ▾'}</span>
            </span>
          </button>
          {showLogosPanel && (
            <div className="mt-3">
              <StandaloneConceptionsLogoPanel
                conceptions={conceptions}
                excludeCommandeIds={taskCmdIds}
                title="🎨 Conceptions logo Broderie reçues du Graphiste"
              />
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-5">
          {/* 1. EN COURS — Suivi des 5 étapes */}
          <section
            aria-label="En cours"
            className="rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3 sm:p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-orange-950">
                ▶ En cours — Suivi des étapes
              </h2>
              <span className="rounded-full bg-orange-600 px-3 py-0.5 text-sm font-extrabold text-white">
                {grouped.enCours.length}
              </span>
            </div>
            {grouped.enCours.length === 0 ? (
              <p className="rounded-xl border border-dashed border-orange-300 bg-white/80 px-3 py-2.5 text-sm text-orange-900">
                Aucune tâche de broderie en cours. Appuyez sur <strong>▶ Démarrer</strong> sur une tâche ci-dessous.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {grouped.enCours.map((t) => (
                  <FicheBroderieCard
                    key={t.id}
                    task={t}
                    userId={userId}
                    userName={userName}
                    conceptions={conceptions}
                    highlightActive
                  />
                ))}
              </div>
            )}
          </section>

          {/* 2. À FAIRE AUJOURD'HUI */}
          <section aria-label={todoTitle} className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-ink">{todoTitle}</h2>
              <span className="rounded-full bg-ink px-3 py-0.5 text-sm font-extrabold text-white">
                {grouped.aFaireAujourdhui.length}
              </span>
            </div>
            {grouped.aFaireAujourdhui.length === 0 ? (
              <Empty text="Aucune commande Broderie à démarrer pour cette date." />
            ) : (
              <div className="flex flex-col gap-2.5">
                {grouped.aFaireAujourdhui.map((t) => (
                  <CompactBroderieRow
                    key={t.id}
                    task={t}
                    userId={userId}
                    userName={userName}
                    conceptions={conceptions}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 3. EN RETARD (replié par défaut) */}
          <section aria-label="En retard" className="rounded-xl border border-red-200 bg-red-50/40 p-3">
            <button
              type="button"
              onClick={() => setShowOverdue((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex items-center gap-2">
                <h2 className="font-serif text-base font-extrabold text-red-950">⚠ En retard</h2>
                <span className="rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-extrabold text-white">
                  {grouped.enRetard.length}
                </span>
              </div>
              <span className="text-xs font-semibold text-red-900">
                {showOverdue ? 'Masquer ▴' : 'Afficher ▾'}
              </span>
            </button>
            {showOverdue && (
              <div className="mt-3 flex flex-col gap-2.5">
                {grouped.enRetard.length === 0 ? (
                  <p className="text-xs text-red-900/80">Aucune tâche en retard.</p>
                ) : (
                  grouped.enRetard.map((t) => (
                    <CompactBroderieRow
                      key={t.id}
                      task={t}
                      userId={userId}
                      userName={userName}
                      conceptions={conceptions}
                      isOverdue
                    />
                  ))
                )}
              </div>
            )}
          </section>

          {/* 4. TERMINÉES AUJOURD'HUI (replié par défaut) */}
          <section aria-label={doneTitle} className="rounded-xl border border-green-200 bg-green-50/40 p-3">
            <button
              type="button"
              onClick={() => setShowDone((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex items-center gap-2">
                <h2 className="font-serif text-base font-extrabold text-green-950">✔ {doneTitle}</h2>
                <span className="rounded-full bg-green-700 px-2.5 py-0.5 text-xs font-extrabold text-white">
                  {grouped.terminees.length}
                </span>
              </div>
              <span className="text-xs font-semibold text-green-900">
                {showDone ? 'Masquer ▴' : 'Afficher ▾'}
              </span>
            </button>
            {showDone && (
              <div className="mt-3 flex flex-col gap-2.5">
                {grouped.terminees.length === 0 ? (
                  <p className="text-xs text-green-900/80">Aucune tâche terminée sur cette sélection.</p>
                ) : (
                  grouped.terminees.map((t) => (
                    <CompactBroderieRow
                      key={t.id}
                      task={t}
                      userId={userId}
                      userName={userName}
                      conceptions={conceptions}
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
