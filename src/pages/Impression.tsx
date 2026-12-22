import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { useTachesJourOuPeriode, useTachesRoleJourOuPeriode } from '../lib/planJour';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { hasDTF, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatTaskDuration } from '../lib/format';
import type { ConceptionLogo, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { StandaloneConceptionsLogoPanel, TaskConceptionsLogo, useConceptionsLogoByDestination } from '../components/ConceptionsLogoBlock';
import { useToast } from '../components/Toast';

type DtfSupport = 'semi_fini' | 'produit_fini';

interface DtfStepDef {
  key: 'dtf_test_logo' | 'dtf_validation_logo' | 'dtf_lancement_logo' | 'dtf_presse_semi_fini' | 'dtf_presse_produit_fini';
  label: string;
}

const DTF_BASE_STEPS: DtfStepDef[] = [
  { key: 'dtf_test_logo', label: '1. Test logo' },
  { key: 'dtf_validation_logo', label: '2. Validation logo' },
  { key: 'dtf_lancement_logo', label: '3. Lancement logo' },
];
const DTF_STEP_SEMI_FINI: DtfStepDef = { key: 'dtf_presse_semi_fini', label: '4. Presse logo semi-fini' };
const DTF_STEP_PRODUIT_FINI: DtfStepDef = { key: 'dtf_presse_produit_fini', label: '5. Presse logo produit fini' };

type ImpressionStepFilter =
  | 'all'
  | 'a_demarrer'
  | 'dtf_test_logo'
  | 'dtf_validation_logo'
  | 'dtf_lancement_logo'
  | 'dtf_presse_semi_fini'
  | 'dtf_presse_produit_fini'
  | 'termine';

function getImpressionCurrentStage(task: TacheJour): Exclude<ImpressionStepFilter, 'all'> {
  if (task.statut === 'termine') return 'termine';
  const ex = task.tache_details?.extras ?? {};
  const isPf = ex.dtf_support === 'produit_fini' || (!ex.dtf_support && ex.produit_fini === '1');
  if (task.statut === 'a_faire' && ex.dtf_test_logo !== '1') return 'a_demarrer';
  if (ex.dtf_test_logo !== '1') return 'dtf_test_logo';
  if (ex.dtf_validation_logo !== '1') return 'dtf_validation_logo';
  if (ex.dtf_lancement_logo !== '1') return 'dtf_lancement_logo';
  return isPf ? 'dtf_presse_produit_fini' : 'dtf_presse_semi_fini';
}

const IMPRESSION_FILTER_OPTIONS: { v: ImpressionStepFilter; label: string }[] = [
  { v: 'all', label: 'Toutes' },
  { v: 'a_demarrer', label: 'À démarrer' },
  { v: 'dtf_test_logo', label: '1. Test logo' },
  { v: 'dtf_validation_logo', label: '2. Validation' },
  { v: 'dtf_lancement_logo', label: '3. Lancement' },
  { v: 'dtf_presse_semi_fini', label: '4. Presse SF' },
  { v: 'dtf_presse_produit_fini', label: '5. Presse PF' },
  { v: 'termine', label: 'Terminées' },
];

function FicheImpressionCard({
  task,
  userId,
  coupeDoneByCmd,
  conceptions,
}: {
  task: TacheJour;
  userId: string;
  coupeDoneByCmd: Set<string>;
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
  const [support, setSupport] = useState<DtfSupport>(() =>
    ex.dtf_support === 'produit_fini' || (!ex.dtf_support && ex.produit_fini === '1') ? 'produit_fini' : 'semi_fini',
  );
  const isProduitFini = support === 'produit_fini';
  const activeSteps: DtfStepDef[] = [
    ...DTF_BASE_STEPS,
    isProduitFini ? DTF_STEP_PRODUIT_FINI : DTF_STEP_SEMI_FINI,
  ];
  const coupeTerminee = ex.coupe_terminee === '1' || (task.commande_id ? coupeDoneByCmd.has(task.commande_id) : false);

  const [stepsState, setStepsState] = useState<Record<DtfStepDef['key'], boolean>>({
    dtf_test_logo: ex.dtf_test_logo === '1',
    dtf_validation_logo: ex.dtf_validation_logo === '1',
    dtf_lancement_logo: ex.dtf_lancement_logo === '1',
    dtf_presse_semi_fini: ex.dtf_presse_semi_fini === '1',
    dtf_presse_produit_fini: ex.dtf_presse_produit_fini === '1',
  });
  const [remarque, setRemarque] = useState(ex.dtf_remarque ?? '');
  const [saving, setSaving] = useState(false);

  const isDone = task.statut === 'termine';
  const completedCount = activeSteps.filter((s) => stepsState[s.key]).length;
  const currentStepIdx = activeSteps.findIndex((s) => !stepsState[s.key]);

  async function persist(
    nextSteps: Record<DtfStepDef['key'], boolean>,
    nextStatut?: 'en_cours' | 'termine',
    msg?: string,
    overrideSupport?: DtfSupport,
  ) {
    const chosenSupport = overrideSupport ?? support;
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        dtf_support: chosenSupport,
        produit_fini: chosenSupport === 'produit_fini' ? '1' : '',
        dtf_test_logo: nextSteps.dtf_test_logo ? '1' : '',
        dtf_validation_logo: nextSteps.dtf_validation_logo ? '1' : '',
        dtf_lancement_logo: nextSteps.dtf_lancement_logo ? '1' : '',
        dtf_presse_semi_fini: nextSteps.dtf_presse_semi_fini ? '1' : '',
        dtf_presse_produit_fini: nextSteps.dtf_presse_produit_fini ? '1' : '',
        dtf_remarque: remarque.trim(),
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

      if (nextStatut) {
        const patch: Record<string, unknown> = { statut: nextStatut };
        if (!task.assigne_a && userId) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, `Impression DTF : ${msg ?? 'mise à jour'}`);
      toast(msg ?? 'Étape enregistrée ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function validateStep(idx: number) {
    const step = activeSteps[idx];
    const nextSteps = { ...stepsState, [step.key]: true };
    setStepsState(nextSteps);
    const nextStatut = task.statut === 'a_faire' ? 'en_cours' : undefined;
    await persist(nextSteps, nextStatut, `${step.label} validée ✔`);
  }

  return (
    <Card id={`fiche-${task.id}`} className="fiche-card flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            {commandeRef && <span className="rounded bg-surface px-2 py-0.5 text-ink">Cmd : {commandeRef}</span>}
            {isProduitFini ? (
              <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-800">📦 Produit fini (stock)</span>
            ) : coupeTerminee ? (
              <span className="rounded bg-green-100 px-2 py-0.5 text-green-800">✂ Coupe terminée → Prêt pour Presse</span>
            ) : (
              <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-800">⏳ En attente fin de Coupe pour Presse semi-fini</span>
            )}
            {task.started_at && (
              <span className="rounded bg-surface px-2 py-0.5 text-gray-600">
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

      {/* Conceptions logo reçues du Graphiste */}
      <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />

      <FicheCommandeCard
        client={client}
        telephone={telephone}
        typeMarquage={ex.type_marquage || 'DTF'}
        emplacements={ex.emplacements || ''}
        dateMax={ex.date_max || ''}
        modele={modele}
        tailles={d?.tailles}
        images={task.task_images}
      />

      {/* Choix du parcours DTF par commande : Sur semi-fini (1-2-3-4) ou Sur produit fini (1-2-3-5) */}
      <div className="flex flex-col gap-2 rounded border border-gray-300 bg-surface/50 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-brand">🖨 Parcours Impression DTF</div>
          <div className="inline-flex rounded border border-gray-300 bg-white p-0.5">
            {([
              ['semi_fini', 'Sur semi-fini (1-2-3-4)'],
              ['produit_fini', 'Sur produit fini (1-2-3-5)'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                disabled={isDone || saving}
                onClick={() => {
                  setSupport(v);
                  persist(stepsState, undefined, `Parcours DTF : ${v === 'semi_fini' ? 'Sur semi-fini' : 'Sur produit fini'}`, v);
                }}
                className={`min-h-[30px] rounded px-2.5 text-[11px] font-bold transition-colors ${
                  support === v ? 'bg-brand text-white' : 'text-ink hover:bg-surface'
                } disabled:opacity-60`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-gray-600">
            Étapes requises ({isProduitFini ? '1 → 2 → 3 → 5' : '1 → 2 → 3 → 4'})
          </span>
          <span className="font-bold text-ink">{completedCount} / {activeSteps.length}</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
          <div
            className="h-full rounded-full bg-brand transition-all"
            style={{ width: `${Math.round((completedCount / activeSteps.length) * 100)}%` }}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          {activeSteps.map((step, idx) => {
            const done = stepsState[step.key];
            const isCurrent = !isDone && idx === currentStepIdx;
            const locked = !done && !isCurrent;
            return (
              <div
                key={step.key}
                className={`flex items-center justify-between gap-2 rounded border px-3 py-2 ${
                  done
                    ? 'border-green-300 bg-green-50/70 text-green-900'
                    : isCurrent
                      ? 'border-brand bg-white font-semibold text-ink shadow-sm'
                      : 'border-gray-200 bg-gray-50 text-gray-400'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span>{done ? '✔' : isCurrent ? '▶' : '🔒'}</span>
                  <span>
                    {step.label}
                    {step.key === 'dtf_presse_semi_fini' && !isProduitFini && !coupeTerminee ? ' (après coupe)' : ''}
                  </span>
                </div>
                {done ? (
                  <span className="text-[11px] font-bold text-green-700">Fait</span>
                ) : isCurrent ? (
                  <Btn
                    type="button"
                    variant="green"
                    disabled={saving}
                    onClick={() => validateStep(idx)}
                    className="!min-h-[34px] px-3 text-xs"
                  >
                    {saving ? '…' : '✔ Valider'}
                  </Btn>
                ) : (
                  <span className="text-[10px]">{locked ? 'Étape précédente requise' : ''}</span>
                )}
              </div>
            );
          })}
        </div>

        <Input
          disabled={isDone}
          value={remarque}
          onChange={(e) => setRemarque(e.target.value)}
          placeholder="Remarque impression / presse (optionnel)"
          className="!min-h-[40px] text-xs"
        />
      </div>

      {!isDone && (
        <div className="no-print flex flex-wrap gap-2 pt-1">
          <Btn variant="ghost" disabled={saving} onClick={() => persist(stepsState, undefined, 'Remarque enregistrée')} className="text-xs">
            💾 Enregistrer
          </Btn>
          <Btn
            variant="green"
            disabled={saving || currentStepIdx !== -1}
            onClick={() => persist(stepsState, 'termine', 'Impression DTF terminée ✔')}
            className="flex-1"
          >
            {currentStepIdx === -1 ? '✔ Terminer Impression DTF' : `Validez les étapes (${completedCount}/${activeSteps.length})`}
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Impression() {
  const { session } = useAuth();
  const dp = useDateOrPeriodState();
  const [stepFilter, setStepFilter] = useState<ImpressionStepFilter>('all');
  const { data: roleTasks = [], isLoading } = useTachesRoleJourOuPeriode('responsable_impression', dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: dayTasks = [] } = useTachesJourOuPeriode(dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: conceptions = [] } = useConceptionsLogoByDestination('impression');

  // Ne montrer que les commandes dont la personnalisation inclut DTF
  const dtfTasks = useMemo(
    () =>
      roleTasks.filter((t) => {
        const marquage = t.tache_details?.extras?.type_marquage;
        return !marquage || hasDTF(marquage);
      }),
    [roleTasks],
  );
  const taskCmdIds = new Set(dtfTasks.map((t) => t.commande_id).filter(Boolean) as string[]);

  const coupeDoneByCmd = new Set(
    dayTasks
      .filter((t) => t.role_cible === 'coupe' && t.statut === 'termine' && t.commande_id)
      .map((t) => t.commande_id as string),
  );

  const stageCounts = useMemo(() => {
    const counts: Record<ImpressionStepFilter, number> = {
      all: dtfTasks.length,
      a_demarrer: 0,
      dtf_test_logo: 0,
      dtf_validation_logo: 0,
      dtf_lancement_logo: 0,
      dtf_presse_semi_fini: 0,
      dtf_presse_produit_fini: 0,
      termine: 0,
    };
    for (const t of dtfTasks) {
      counts[getImpressionCurrentStage(t)] += 1;
    }
    return counts;
  }, [dtfTasks]);

  const filteredTasks = useMemo(
    () => (stepFilter === 'all' ? dtfTasks : dtfTasks.filter((t) => getImpressionCurrentStage(t) === stepFilter)),
    [dtfTasks, stepFilter],
  );

  const enCoursTasks = useMemo(
    () => filteredTasks.filter((t) => t.statut === 'en_cours'),
    [filteredTasks],
  );
  const otherTasks = useMemo(
    () => filteredTasks.filter((t) => t.statut !== 'en_cours'),
    [filteredTasks],
  );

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
        Commandes Impression (DTF)
      </PageTitle>

      {/* Filtre par étape */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer par étape">
        {IMPRESSION_FILTER_OPTIONS.map((opt) => {
          const active = stepFilter === opt.v;
          return (
            <button
              key={opt.v}
              type="button"
              onClick={() => setStepFilter(opt.v)}
              className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                active
                  ? 'border-brand bg-brand text-white shadow-sm'
                  : 'border-gray-200 bg-white text-ink hover:border-brand/50'
              }`}
            >
              {opt.label} ({stageCounts[opt.v]})
            </button>
          );
        })}
      </div>

      <StandaloneConceptionsLogoPanel
        conceptions={conceptions}
        excludeCommandeIds={taskCmdIds}
        title="🎨 Conceptions logo Impression DTF reçues du Graphiste"
      />

      {isLoading ? (
        <Spinner />
      ) : !filteredTasks.length ? (
        <Empty text="Aucune commande DTF pour ce filtre / cette date." />
      ) : (
        <div className="flex flex-col gap-5">
          {/* Espace En cours : suivi des étapes de chaque tâche commencée */}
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
                Aucune tâche d'impression en cours dans ce filtre.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {enCoursTasks.map((t) => (
                  <FicheImpressionCard
                    key={t.id}
                    task={t}
                    userId={session?.user.id ?? ''}
                    coupeDoneByCmd={coupeDoneByCmd}
                    conceptions={conceptions}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Autres tâches (À faire / Terminées) */}
          {otherTasks.length > 0 && (
            <section aria-label="Autres commandes DTF" className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="font-serif text-lg font-extrabold text-ink">
                  À démarrer &amp; Terminées
                </h2>
                <span className="rounded-full bg-ink px-3 py-0.5 text-sm font-extrabold text-white">
                  {otherTasks.length}
                </span>
              </div>
              {otherTasks.map((t) => (
                <FicheImpressionCard
                  key={t.id}
                  task={t}
                  userId={session?.user.id ?? ''}
                  coupeDoneByCmd={coupeDoneByCmd}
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
