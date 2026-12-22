import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { useTachesRoleJourOuPeriode } from '../lib/planJour';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { hasBroderie, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDateTime, formatTaskDuration } from '../lib/format';
import type { ConceptionLogo, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { StandaloneConceptionsLogoPanel, TaskConceptionsLogo, useConceptionsLogoByDestination } from '../components/ConceptionsLogoBlock';
import { uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

type Provenance = 'etiquetage' | 'stock';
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

const BRODERIE_STEPS: { key: BroderieStepKey; label: string }[] = [
  { key: 'reception_pieces', label: '1. Réception des pièces' },
  { key: 'prep_wilcom', label: '2. Préparation du fichier Wilcom et réglage de la machine' },
  { key: 'broderie_en_cours', label: '3. Broderie en cours' },
  { key: 'controle_qualite', label: '4. Contrôle qualité' },
  { key: 'termine', label: '5. Terminé' },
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

function FicheBroderieCard({
  task,
  userId,
  userName,
  conceptions,
}: {
  task: TacheJour;
  userId: string;
  userName: string;
  conceptions: ConceptionLogo[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const telephone = ex.client_tel || '';
  const modele = task.modele || task.titre;
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';

  const isFromStock = ex.broderie_provenance === 'stock' || ex.produit_fini === '1';
  const provenance: Provenance = isFromStock ? 'stock' : 'etiquetage';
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
  const [, setTick] = useState(0);

  const isDone = task.statut === 'termine';
  const isRunning = task.statut === 'en_cours';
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
    <Card id={`fiche-${task.id}`} className="fiche-card flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            {commandeRef && <span className="rounded bg-surface px-2 py-0.5 text-ink">Cmd : {commandeRef}</span>}
            {task.started_at && (
              <span className={`rounded px-2 py-0.5 ${isRunning ? 'bg-orange-100 text-orange-800' : 'bg-green-100 text-green-800'}`}>
                ⏱ Durée : {formatTaskDuration(task.started_at, task.finished_at)}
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

      <LastUpdateBadge
        at={task.last_update_at}
        by={task.last_update_by}
        role={task.last_update_role}
        summary={task.last_update_summary}
        fallbackAt={task.updated_at}
      />

      <HighlightedNotesBlock
        commandeId={task.commande_id}
        tacheId={task.id}
        legacyNote={task.instructions}
      />

      <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />

      {/* Fichier & Extension Wilcom modifiables (.EMB, .DST, .PES) avec historique */}
      <div className="flex flex-col gap-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-blue-950">🧵 Fichier &amp; Extension Wilcom</div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Extension Wilcom"
              disabled={isDone || saving}
              value={wilcomExt}
              onChange={(e) => handleChangeWilcomExt(e.target.value)}
              className="!min-h-[34px] bg-white text-xs font-bold"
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
            <span className="text-gray-500">Aucun fichier Wilcom joint (extension sélectionnée : <strong>{wilcomExt}</strong>)</span>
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

      {/* Suivi des 5 étapes de Broderie (avec utilisateur et heure pour chaque étape) */}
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

      <FicheCommandeCard
        client={client}
        telephone={telephone}
        typeMarquage={ex.type_marquage || 'Broderie'}
        emplacements={ex.emplacements || ''}
        dateMax={ex.date_max || ''}
        modele={modele}
        tailles={d?.tailles}
        images={task.task_images}
      />

      <div className="flex flex-col gap-2 rounded border border-gray-300 bg-surface/50 p-3 text-xs">
        <div className={`flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 font-semibold ${isFromStock ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-blue-200 bg-blue-50 text-blue-900'}`}>
          <span>
            {isFromStock
              ? '📦 Provenance : Stock — Produit fini (polo, veste…)'
              : '🏷 Provenance : Responsable Étiquetage (production / coupe)'}
          </span>
          <span className="text-[10px] font-normal opacity-75">Déterminée dès la commande</span>
        </div>
        <Input
          disabled={isDone}
          value={remarque}
          onChange={(e) => setRemarque(e.target.value)}
          placeholder="Remarque broderie machine (optionnel)"
          className="!min-h-[40px] text-xs"
        />
      </div>

      {!isDone && (
        <div className="no-print flex flex-wrap gap-2 pt-1">
          {task.statut === 'a_faire' && (
            <Btn
              variant="orange"
              disabled={saving}
              onClick={() => validateStep(0)}
              className="!min-h-[46px] flex-1"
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
            className="!min-h-[46px] text-xs"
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
            className="!min-h-[46px] flex-1"
          >
            ✔ Terminer
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Broderie() {
  const { session, profile } = useAuth();
  const dp = useDateOrPeriodState();
  const { data: tasks = [], isLoading } = useTachesRoleJourOuPeriode('responsable_broderie', dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: conceptions = [] } = useConceptionsLogoByDestination('broderie');

  const broderieTasks = useMemo(
    () =>
      tasks.filter((t) => {
        const marquage = t.tache_details?.extras?.type_marquage;
        return !marquage || hasBroderie(marquage);
      }),
    [tasks],
  );
  const taskCmdIds = new Set(broderieTasks.map((t) => t.commande_id).filter(Boolean) as string[]);

  const enCoursTasks = useMemo(() => broderieTasks.filter((t) => t.statut === 'en_cours'), [broderieTasks]);
  const otherTasks = useMemo(() => broderieTasks.filter((t) => t.statut !== 'en_cours'), [broderieTasks]);

  const userName = profile?.full_name ?? 'Broderie';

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
        Responsable Machine Broderie
      </PageTitle>

      <StandaloneConceptionsLogoPanel
        conceptions={conceptions}
        excludeCommandeIds={taskCmdIds}
        title="🎨 Conceptions logo Broderie reçues du Graphiste"
      />

      {isLoading ? (
        <Spinner />
      ) : !broderieTasks.length ? (
        <Empty text="Aucune commande Broderie à traiter pour cette date." />
      ) : (
        <div className="flex flex-col gap-5">
          {/* Espace En cours : suivi des 5 étapes */}
          <section
            aria-label="En cours"
            className="rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3 sm:p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-orange-950">
                ▶ En cours — Suivi des étapes
              </h2>
              <span className="rounded-full bg-orange-600 px-3 py-0.5 text-sm font-extrabold text-white">
                {enCoursTasks.length}
              </span>
            </div>
            {enCoursTasks.length === 0 ? (
              <p className="rounded-xl border border-dashed border-orange-300 bg-white/80 px-3 py-2.5 text-sm text-orange-900">
                Aucune tâche de broderie en cours. Appuyez sur <strong>▶ Démarrer</strong> ci-dessous.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {enCoursTasks.map((t) => (
                  <FicheBroderieCard
                    key={t.id}
                    task={t}
                    userId={session?.user.id ?? ''}
                    userName={userName}
                    conceptions={conceptions}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Autres tâches */}
          {otherTasks.length > 0 && (
            <section aria-label="À faire et terminées" className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="font-serif text-lg font-extrabold text-ink">
                  À démarrer &amp; Terminées
                </h2>
                <span className="rounded-full bg-ink px-3 py-0.5 text-sm font-extrabold text-white">
                  {otherTasks.length}
                </span>
              </div>
              {otherTasks.map((t) => (
                <FicheBroderieCard
                  key={t.id}
                  task={t}
                  userId={session?.user.id ?? ''}
                  userName={userName}
                  conceptions={conceptions}
                />
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
