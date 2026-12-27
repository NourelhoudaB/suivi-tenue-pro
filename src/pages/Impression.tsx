import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { formatTailles, todayDateStr, useTachesJourOuPeriode, useTachesRoleJourOuPeriode } from '../lib/planJour';
import { getTaskPlannedDate, groupMatelassageTasks } from '../lib/matelassageJournee';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { hasDTF, PRESSE_ROLES, ROLE_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatDateTime, formatTaskDuration, matchesOrderSearch } from '../lib/format';
import { getTaskDeliveryDate, getTaskOriginBadge, isTaskFromStock, sortImpressionTasks } from '../lib/impressionSort';
import type { CommandeAlerteChangement, ConceptionLogo, PresseRole, TacheJour } from '../lib/types';
import { Btn, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import {
  buildTirageSummaryFromLogos,
  QuickCompleteLogoBlock,
  StandaloneConceptionsLogoPanel,
  TaskConceptionsLogo,
  useConceptionsLogoByDestination,
} from '../components/ConceptionsLogoBlock';
import { CommandeClientPaletteBadge } from '../components/ClientPaletteBlock';
import { PersoExecutionPanel } from '../components/PersoExecutionPanel';
import { ImageLightbox } from '../components/ImagePicker';
import { PresseLoadPicker } from '../components/PresseLoadPicker';
import { CommandeAlertesChangementBlock, useAlertesChangementMap } from '../components/CommandeAlertesChangementBlock';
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

/** Fiche Impression DTF focalisée : étapes DTF + infos clés directement visibles, notes/photos/historique repliés par défaut. */
function FicheImpressionCard({
  task,
  userId,
  coupeDoneByCmd,
  conceptions,
  alertesChangement,
  canAssignPresse,
  highlightActive = false,
}: {
  task: TacheJour;
  userId: string;
  coupeDoneByCmd: Set<string>;
  conceptions: ConceptionLogo[];
  alertesChangement?: CommandeAlerteChangement[];
  canAssignPresse: boolean;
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
  const sizes = formatTailles(d?.tailles);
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
  const [assigningPresse, setAssigningPresse] = useState(false);
  const [showExtras, setShowExtras] = useState(false);
  const [showRefusBox, setShowRefusBox] = useState(false);
  const [refusMotifDraft, setRefusMotifDraft] = useState('');
  const [zoomTestPhoto, setZoomTestPhoto] = useState<string | null>(null);
  const cmdLogos = useMemo(
    () => (task.commande_id ? conceptions.filter((c) => c.commande_id === task.commande_id) : []),
    [task.commande_id, conceptions],
  );
  const autoTirage = useMemo(() => buildTirageSummaryFromLogos(cmdLogos), [cmdLogos]);
  const [tirageDraft, setTirageDraft] = useState(() => ex.dtf_tirage_detail || autoTirage || '');

  const assignedPresse: PresseRole | '' = PRESSE_ROLES.includes(task.presse_assignee as PresseRole)
    ? (task.presse_assignee as PresseRole)
    : PRESSE_ROLES.includes(task.role_cible as PresseRole)
      ? (task.role_cible as PresseRole)
      : '';
  const originBadge = getTaskOriginBadge(task);
  const fromStock = isTaskFromStock(task);
  const deliveryDate = getTaskDeliveryDate(task);
  const machineStatut = ex.dtf_machine_statut || '';
  const testPhotoUrl = ex.dtf_test_photo_url || '';

  async function notifyRoles(roles: string[], type: string, titre: string, corps: string, lien: string) {
    try {
      await supabase.rpc('notifier_roles_app', {
        p_roles: roles,
        p_type: type,
        p_titre: titre,
        p_corps: corps,
        p_lien: lien,
      });
    } catch {
      // non bloquant
    }
  }

  async function sendToMachineDtfForTest() {
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        dtf_support: support,
        produit_fini: support === 'produit_fini' ? '1' : '',
        dtf_machine_statut: 'envoye_test',
        dtf_refus_motif: '',
        dtf_remarque: remarque.trim(),
      };
      const { error } = await supabase.from('tache_details').upsert(
        {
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
        },
        { onConflict: 'tache_id' },
      );
      if (error) throw error;
      if (task.statut === 'a_faire') {
        const patch: Record<string, unknown> = { statut: 'en_cours' };
        if (!task.assigne_a && userId) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);
      }
      await notifyRoles(
        ['responsable_machine_dtf'],
        'dtf_demande_test',
        `🧪 Demande Test logo DTF (${commandeRef || task.titre})`,
        `${task.titre}${client ? ` · ${client}` : ''} — Envoyé par Responsable Impression pour test logo.`,
        '/etape/machine-dtf',
      );
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      await recordLastUpdate(task.commande_id, task.id, 'Impression DTF : envoyé à Machine DTF pour Test logo');
      toast('Envoyé au Responsable Machine DTF pour Test logo ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur envoi Machine DTF', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function refuseTestLogo() {
    const motif = refusMotifDraft.trim();
    if (!motif) {
      toast('Indiquez le motif du refus (obligatoire)', 'err');
      return;
    }
    setSaving(true);
    try {
      let hist: Array<Record<string, unknown>> = [];
      try {
        const parsed = ex.dtf_test_historique ? JSON.parse(ex.dtf_test_historique) : [];
        if (Array.isArray(parsed)) hist = parsed;
      } catch {
        hist = [];
      }
      if (hist.length > 0) {
        hist[hist.length - 1] = {
          ...hist[hist.length - 1],
          statut: 'refuse',
          motif_refus: motif,
          decision_at: new Date().toISOString(),
        };
      }
      const nextSteps = { ...stepsState, dtf_test_logo: false, dtf_validation_logo: false };
      setStepsState(nextSteps);
      const nextExtras: Record<string, string> = {
        ...ex,
        dtf_test_logo: '',
        dtf_validation_logo: '',
        dtf_machine_statut: 'refuse',
        dtf_refus_motif: motif,
        dtf_test_historique: JSON.stringify(hist),
        dtf_remarque: remarque.trim(),
      };
      const { error } = await supabase.from('tache_details').upsert(
        {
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
        },
        { onConflict: 'tache_id' },
      );
      if (error) throw error;
      await notifyRoles(
        ['responsable_machine_dtf'],
        'dtf_test_refuse',
        `✕ Test logo refusé (${commandeRef || task.titre})`,
        `Motif : ${motif}. Merci d’effectuer un nouveau test avec photo.`,
        '/etape/machine-dtf',
      );
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      await recordLastUpdate(task.commande_id, task.id, `Impression DTF : test logo refusé (${motif})`);
      setRefusMotifDraft('');
      setShowRefusBox(false);
      toast('Test logo refusé — Responsable Machine DTF alerté pour un nouveau test ⚠', 'info');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur refus test logo', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function sendTirageToMachineDtf() {
    const detail = (tirageDraft || autoTirage || `${d?.quantite_prevue ?? ''} pcs`).trim();
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        dtf_validation_logo: '1',
        dtf_machine_statut: 'tirage_envoye',
        dtf_tirage_detail: detail,
        dtf_remarque: remarque.trim(),
      };
      const { error } = await supabase.from('tache_details').upsert(
        {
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
        },
        { onConflict: 'tache_id' },
      );
      if (error) throw error;
      await notifyRoles(
        ['responsable_machine_dtf'],
        'dtf_tirage_envoye',
        `📋 Détail du tirage envoyé (${commandeRef || task.titre})`,
        detail || 'Lancer la sortie des logos DTF.',
        '/etape/machine-dtf',
      );
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      await recordLastUpdate(task.commande_id, task.id, `Impression DTF : détail tirage envoyé à Machine DTF (${detail})`);
      toast('Détail du tirage envoyé au Responsable Machine DTF ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur envoi détail tirage', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function assignToPresse(nextPresse: PresseRole) {
    if (!navigator.onLine) {
      toast('Connexion requise pour affecter à une presse', 'err');
      return;
    }
    setAssigningPresse(true);
    try {
      // Si des pièces ont été réceptionnées par Responsable Impression (circuit Stock), transmettre la qté reçue à la presse
      const { data: impRecs } = await supabase
        .from('taches_receptions_pieces')
        .select('qte_recue, etape_reception')
        .eq('tache_id', task.id);
      const impTotalRecu = (impRecs ?? [])
        .filter((r: { etape_reception?: string | null }) => r.etape_reception === 'impression')
        .reduce((s: number, r: { qte_recue?: number | null }) => s + (Number(r.qte_recue) || 0), 0);

      if (impTotalRecu > 0) {
        await supabase.from('tache_details').upsert(
          {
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
            extras: { ...ex, qte_envoyee_presse: String(impTotalRecu) },
          },
          { onConflict: 'tache_id' },
        );
      }

      const { error } = await supabase
        .from('taches_jour')
        .update({
          role_cible: nextPresse,
          presse_assignee: nextPresse,
        })
        .eq('id', task.id);
      if (error) throw error;

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commande_alertes_changement'] });
      await recordLastUpdate(task.commande_id, task.id, `Responsable Impression : affectée à ${ROLE_LABELS[nextPresse]}${impTotalRecu > 0 ? ` (${impTotalRecu} pcs)` : ''}`);
      toast(`🖨 Tâche affectée à ${ROLE_LABELS[nextPresse]} ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur affectation presse', 'err');
    } finally {
      setAssigningPresse(false);
    }
  }

  const isDone = task.statut === 'termine';
  const completedCount = activeSteps.filter((s) => stepsState[s.key]).length;
  const currentStepIdx = activeSteps.findIndex((s) => !stepsState[s.key]);
  const hasInstructions = Boolean(task.instructions?.trim());
  const imgCount = task.task_images?.length ?? 0;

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
    <div
      id={`fiche-${task.id}`}
      className={`fiche-card flex flex-col gap-3 rounded-xl bg-white p-4 shadow-sm ${
        highlightActive ? 'border-2 border-orange-400' : 'border border-gray-200'
      }`}
    >
      {/* En-tête clair */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {commandeRef && (
              <span className="rounded-md bg-ink px-2.5 py-1 font-mono text-xs font-bold text-white">
                {commandeRef}
              </span>
            )}
            {task.priorite === 'haute' && (
              <span className="rounded-md bg-brand px-2 py-0.5 text-[11px] font-extrabold uppercase text-white">
                URGENT
              </span>
            )}
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${originBadge.className}`}>
              {originBadge.label}
            </span>
            {deliveryDate && (
              <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                📅 Livr. {formatDate(deliveryDate)}
              </span>
            )}
            <span className={`rounded-md border px-2 py-0.5 text-xs font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
            {isProduitFini ? (
              <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">
                📦 Produit fini
              </span>
            ) : coupeTerminee ? (
              <span className="rounded-md bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">
                ✂ Coupe OK → Prêt Presse
              </span>
            ) : (
              <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800">
                ⏳ Attente Coupe
              </span>
            )}
            {task.started_at && (
              <span className="rounded-md bg-orange-50 px-2 py-0.5 text-xs font-bold text-orange-900">
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
            )}
          </div>
          <h3 className="mt-2 font-serif text-lg font-bold leading-snug text-ink">{task.titre}</h3>
        </div>
        <div className="no-print shrink-0">
          <PrintFicheBtn cardId={`fiche-${task.id}`} />
        </div>
      </div>

      {/* Résumé 1 ligne : Client, Tailles, Emplacements, Livraison */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-surface px-3 py-2 text-xs text-gray-800 sm:text-sm">
        {client && <span><span className="text-gray-500">Client :</span> <strong>{client}</strong></span>}
        {sizes && <span><span className="text-gray-500">Tailles :</span> <strong>{sizes}</strong></span>}
        {ex.emplacements && (
          <span className="font-semibold text-brand">📍 {ex.emplacements}</span>
        )}
        {ex.date_max && (
          <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">📅 {ex.date_max}</span>
        )}
      </div>

      {/* Palette de couleurs du client */}
      <CommandeClientPaletteBadge commandeId={task.commande_id} />

      {/* Alertes de changement (Commerciaux / Graphistes) */}
      <CommandeAlertesChangementBlock commandeId={task.commande_id} alertes={alertesChangement} compact />

      {/* Conceptions logo du Graphiste / Commercial + complément si absent */}
      <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />
      <QuickCompleteLogoBlock
        commandeId={task.commande_id}
        defaultDestination="impression"
        hasExistingLogos={cmdLogos.length > 0}
      />

      {/* Circuit Stock : réception des pièces par Responsable Impression avant envoi aux Presses */}
      {(fromStock || isProduitFini) && !isDone && (
        <div className="flex flex-col gap-1">
          <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-900">
            📦 Réception pièces depuis Stock (Responsable Impression)
          </div>
          <PersoExecutionPanel
            task={task}
            userId={userId}
            userName="Responsable Impression"
            serviceLabel="Responsable Impression"
            defaultSourceType="stock"
            etapeReception="impression"
            receptionOnly
          />
        </div>
      )}

      {/* Parcours Impression DTF : cœur du poste */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-gray-200 bg-surface/60 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold text-brand">
            🖨 Étapes Impression DTF ({completedCount}/{activeSteps.length})
          </div>
          <div className="inline-flex rounded-lg border border-gray-300 bg-white p-0.5">
            {([
              ['semi_fini', 'Semi-fini (1-2-3-4)'],
              ['produit_fini', 'Produit fini (1-2-3-5)'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                disabled={isDone || saving}
                onClick={() => {
                  setSupport(v);
                  persist(stepsState, undefined, `Parcours DTF : ${v === 'semi_fini' ? 'Sur semi-fini' : 'Sur produit fini'}`, v);
                }}
                className={`min-h-[32px] rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                  support === v ? 'bg-brand text-white' : 'text-ink hover:bg-surface'
                } disabled:opacity-60`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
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
                className={`flex flex-col gap-2 rounded-lg border px-3 py-2 text-sm ${
                  done
                    ? 'border-green-300 bg-green-50/70 text-green-900'
                    : isCurrent
                      ? 'border-brand bg-white font-bold text-ink shadow-sm'
                      : 'border-gray-200 bg-gray-50 text-gray-400'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span>{done ? '✔' : isCurrent ? '▶' : '🔒'}</span>
                    <span>
                      {step.label}
                      {step.key === 'dtf_presse_semi_fini' && !isProduitFini && !coupeTerminee ? ' (après coupe)' : ''}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {step.key === 'dtf_test_logo' && !done && !isDone && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void sendToMachineDtfForTest()}
                        className="min-h-[36px] rounded-md border border-indigo-400 bg-indigo-50 px-2.5 text-xs font-bold text-indigo-900 hover:bg-indigo-700 hover:text-white disabled:opacity-50"
                      >
                        {machineStatut === 'envoye_test'
                          ? '⏳ Envoyé Machine DTF'
                          : machineStatut === 'refuse'
                            ? '🔄 Renvoyer Machine DTF'
                            : '📤 Envoyer à Machine DTF'}
                      </button>
                    )}
                    {done ? (
                      <span className="text-xs font-bold text-green-700">Fait</span>
                    ) : isCurrent ? (
                      step.key === 'dtf_test_logo' ? (
                        <span className="text-[11px] font-semibold text-indigo-800">
                          {machineStatut === 'envoye_test'
                            ? '⏳ En attente sortie test par Machine DTF'
                            : 'Réalisé par Machine DTF'}
                        </span>
                      ) : step.key === 'dtf_lancement_logo' ? (
                        <span className="text-[11px] font-semibold text-indigo-800">
                          {machineStatut === 'tirage_envoye'
                            ? '⏳ En attente sortie logos par Machine DTF'
                            : 'Envoyer le tirage ci-dessous'}
                        </span>
                      ) : (
                        <>
                          {step.key === 'dtf_validation_logo' && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => setShowRefusBox((v) => !v)}
                              className="min-h-[38px] rounded-md border border-brand bg-red-50 px-3 text-xs font-bold text-brand hover:bg-brand hover:text-white disabled:opacity-50"
                            >
                              ✕ Refuser
                            </button>
                          )}
                          <Btn
                            type="button"
                            variant="green"
                            disabled={saving}
                            onClick={() => validateStep(idx)}
                            className="!min-h-[38px] px-3.5 text-xs font-bold"
                          >
                            {saving
                              ? '…'
                              : step.key === 'dtf_validation_logo'
                                ? '✔ Valider cette version'
                                : '✔ Valider'}
                          </Btn>
                        </>
                      )
                    ) : (
                      <span className="text-[11px]">{locked ? 'Étape précédente requise' : ''}</span>
                    )}
                  </div>
                </div>

                {/* Photo & statut test logo reçu de Machine DTF */}
                {step.key === 'dtf_validation_logo' && (testPhotoUrl || machineStatut === 'test_pret' || ex.dtf_refus_motif) && (
                  <div className="flex flex-wrap items-center gap-2.5 rounded-md border border-blue-200 bg-blue-50/60 p-2 text-xs font-normal text-blue-950">
                    {testPhotoUrl && (
                      <button
                        type="button"
                        onClick={() => setZoomTestPhoto(testPhotoUrl)}
                        className="shrink-0 overflow-hidden rounded border border-blue-300 bg-white"
                        title="Agrandir la photo du test logo"
                      >
                        <img src={testPhotoUrl} alt="Photo test logo DTF" className="h-14 w-14 object-cover" />
                      </button>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-bold">
                        {machineStatut === 'test_pret'
                          ? '🧪 Photo test logo reçue de Machine DTF'
                          : done
                            ? '✔ Test logo validé'
                            : 'Photo du test logo'}
                      </div>
                      {ex.dtf_test_note && <div className="text-[11px] text-gray-700">{ex.dtf_test_note}</div>}
                    </div>
                  </div>
                )}

                {/* Formulaire motif de refus (si refus cliqué) */}
                {step.key === 'dtf_validation_logo' && showRefusBox && !done && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-red-300 bg-red-50 p-2 text-xs font-normal">
                    <Input
                      value={refusMotifDraft}
                      onChange={(e) => setRefusMotifDraft(e.target.value)}
                      placeholder="Motif du refus obligatoire (ex: couleur décalée, taille incorrecte…)"
                      className="!min-h-[36px] flex-1 bg-white text-xs"
                    />
                    <Btn
                      type="button"
                      disabled={saving || !refusMotifDraft.trim()}
                      onClick={() => void refuseTestLogo()}
                      className="!min-h-[36px] text-xs font-bold"
                    >
                      Confirmer refus
                    </Btn>
                  </div>
                )}

                {/* Détail du tirage à envoyer à Machine DTF après validation */}
                {step.key === 'dtf_lancement_logo' && stepsState.dtf_validation_logo && !done && !isDone && (
                  <div className="flex flex-col gap-1.5 rounded-md border border-indigo-200 bg-indigo-50/60 p-2 text-xs font-normal text-indigo-950">
                    <div className="font-bold">
                      {machineStatut === 'tirage_envoye'
                        ? '⏳ Détail du tirage envoyé à Machine DTF (en attente de sortie logos)'
                        : '📋 Détail du tirage à envoyer à Machine DTF :'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        value={tirageDraft || autoTirage}
                        onChange={(e) => setTirageDraft(e.target.value)}
                        placeholder="Ex: Cœur 10 cm × 15 · Dos 25 cm × 15"
                        className="!min-h-[34px] flex-1 bg-white text-xs"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void sendTirageToMachineDtf()}
                        className="min-h-[34px] rounded-md bg-indigo-700 px-3 text-xs font-bold text-white hover:bg-indigo-800 disabled:opacity-50"
                      >
                        📤 Envoyer tirage
                      </button>
                    </div>
                  </div>
                )}

                {step.key === 'dtf_lancement_logo' && done && ex.dtf_logos_sortis_qte && (
                  <div className="text-[11px] font-semibold text-emerald-800">
                    ✔ Machine DTF : {ex.dtf_logos_sortis_qte} logo(s) sorti(s) — Presses débloquées
                  </div>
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
          className="!min-h-[42px] bg-white text-xs"
        />
      </div>

      {!isDone && (
        <div className="no-print flex flex-col gap-2 pt-1 sm:flex-row">
          <Btn variant="ghost" disabled={saving} onClick={() => persist(stepsState, undefined, 'Remarque enregistrée')} className="!min-h-[48px] text-xs font-bold">
            💾 Enregistrer
          </Btn>
          <Btn
            variant="green"
            disabled={saving || currentStepIdx !== -1}
            onClick={() => persist(stepsState, 'termine', 'Impression DTF terminée ✔')}
            className="!min-h-[48px] flex-1 text-sm font-bold"
          >
            {currentStepIdx === -1 ? '✔ Terminer Impression DTF' : `Validez les étapes (${completedCount}/${activeSteps.length})`}
          </Btn>
        </div>
      )}

      {/* Répartition vers Presse 1, 2 ou 3 par Responsable Impression selon la charge */}
      {canAssignPresse && !isDone && (
        <div className="no-print rounded-lg border border-indigo-200 bg-indigo-50/50 p-2.5">
          <PresseLoadPicker
            value={assignedPresse}
            onChange={assignToPresse}
            disabled={assigningPresse}
            label="🖨 Répartir vers Presse 1, 2 ou 3 (charge en direct) :"
          />
        </div>
      )}

      {/* Détails secondaires repliés par défaut */}
      <div className="no-print border-t border-gray-100 pt-2">
        <button
          type="button"
          onClick={() => setShowExtras((v) => !v)}
          className="inline-flex min-h-[40px] flex-wrap items-center gap-2 text-xs font-semibold text-gray-600 hover:text-ink"
        >
          <span>{showExtras ? '▾ Masquer photos, notes & détails' : '▸ Voir photos, notes & détails'}</span>
          {hasInstructions && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">📝 Consignes</span>
          )}
          {imgCount > 0 && (
            <span className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-700">🖼 {imgCount}</span>
          )}
        </button>

        {showExtras && (
          <div className="mt-3 flex flex-col gap-3">
            <HighlightedNotesBlock
              commandeId={task.commande_id}
              tacheId={task.id}
              legacyNote={task.instructions}
            />
            <FicheCommandeCard
              client={client}
              telephone={telephone}
              typeMarquage={ex.type_marquage || 'DTF'}
              emplacements={ex.emplacements || ''}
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
      {zoomTestPhoto && (
        <ImageLightbox
          url={zoomTestPhoto}
          titre={`Test logo DTF ${commandeRef || task.titre}`}
          onClose={() => setZoomTestPhoto(null)}
        />
      )}
    </div>
  );
}

/** Carte compacte pour les commandes DTF non démarrées ou terminées. */
function CompactImpressionRow({
  task,
  userId,
  coupeDoneByCmd,
  conceptions,
  alertesChangement,
  canAssignPresse,
  showPlannedDate = false,
}: {
  task: TacheJour;
  userId: string;
  coupeDoneByCmd: Set<string>;
  conceptions: ConceptionLogo[];
  alertesChangement?: CommandeAlerteChangement[];
  canAssignPresse: boolean;
  showPlannedDate?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);

  const d = task.tache_details;
  const ex = d?.extras ?? {};
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const qte = d?.quantite_prevue ?? (d?.tailles ?? []).reduce((s, t) => s + (Number(t.quantite) || 0), 0);
  const isPf = ex.dtf_support === 'produit_fini' || (!ex.dtf_support && ex.produit_fini === '1');
  const isDone = task.statut === 'termine';
  const isRunning = task.statut === 'en_cours';
  const originBadge = getTaskOriginBadge(task);
  const deliveryDate = getTaskDeliveryDate(task);
  const unackCount = (alertesChangement ?? []).filter((a) => !a.vu_responsable_at).length;
  const titleAlreadyHasClient = Boolean(client && task.titre.toLowerCase().includes(client.toLowerCase()));

  async function quickStart() {
    setStarting(true);
    try {
      const patch: Record<string, unknown> = { statut: 'en_cours' };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, 'Impression DTF : démarrée');
      toast('Impression démarrée ▶ Ouverte dans En cours', 'ok');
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
        <FicheImpressionCard
          task={task}
          userId={userId}
          coupeDoneByCmd={coupeDoneByCmd}
          conceptions={conceptions}
          alertesChangement={alertesChangement}
          canAssignPresse={canAssignPresse}
        />
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl border bg-white px-3 py-2.5 shadow-sm ${
        isRunning
          ? 'border-l-4 border-l-orange-500 border-orange-300'
          : task.priorite === 'haute' && !isDone
            ? 'border-l-4 border-l-brand border-gray-200'
            : 'border-gray-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {commandeRef && (
              <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                {commandeRef}
              </span>
            )}
            {task.priorite === 'haute' && !isDone && (
              <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
                URGENT
              </span>
            )}
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${originBadge.className}`}>
              {originBadge.shortLabel}
            </span>
            {deliveryDate && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                📅 {formatDate(deliveryDate)}
              </span>
            )}
            {showPlannedDate && (
              <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-brand">
                Planifié {formatDate(getTaskPlannedDate(task))}
              </span>
            )}
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${isPf ? 'bg-emerald-50 text-emerald-800' : 'bg-blue-50 text-blue-800'}`}>
              {isPf ? '📦 PF' : '✂ SF'}
            </span>
            {unackCount > 0 && (
              <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                ⚠ {unackCount} alerte{unackCount > 1 ? 's' : ''}
              </span>
            )}
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
            <h3 className="truncate font-serif text-sm font-bold text-ink">{task.titre}</h3>
            {!titleAlreadyHasClient && client && (
              <span className="text-[11px] font-semibold text-gray-600">{client}</span>
            )}
            {qte > 0 && <span className="text-[11px] font-extrabold text-brand">{qte} pcs</span>}
            {isDone && task.finished_at && (
              <span className="text-[11px] font-semibold text-green-700">✔ {formatDateTime(task.finished_at)}</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isDone && !isRunning && (
            <Btn
              variant="orange"
              disabled={starting}
              onClick={quickStart}
              className="!min-h-[34px] px-3 text-xs font-bold"
            >
              {starting ? '…' : '▶ Démarrer'}
            </Btn>
          )}
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-gray-200 bg-surface px-2.5 text-xs font-bold text-ink hover:border-gray-400"
          >
            ▸ Ouvrir
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Impression() {
  const { session, hasAnyRole } = useAuth();
  const canAssignPresse = hasAnyRole(['responsable_impression']);
  const dp = useDateOrPeriodState();
  const [stageFilter, setStageFilter] = useState<ImpressionStepFilter>('all');
  const [searchCmd, setSearchCmd] = useState('');
  const [retardOpen, setRetardOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [showLogosPanel, setShowLogosPanel] = useState(false);

  const { data: roleTasks = [], isLoading } = useTachesRoleJourOuPeriode('responsable_impression', dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: dayTasks = [] } = useTachesJourOuPeriode(dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: conceptions = [] } = useConceptionsLogoByDestination('impression');

  const dtfTasks = useMemo(
    () =>
      roleTasks.filter((t) => {
        const marquage = t.tache_details?.extras?.type_marquage;
        if (marquage && !hasDTF(marquage)) return false;
        if (!searchCmd.trim()) return true;
        const ex = t.tache_details?.extras ?? {};
        return matchesOrderSearch(searchCmd, [
          t.titre,
          t.modele,
          ex.commande_ref,
          t.commandes?.reference,
          ex.client_nom,
          t.commandes?.clients?.nom,
          ex.emplacements,
        ]);
      }),
    [roleTasks, searchCmd],
  );
  const taskCmdIds = useMemo(
    () => new Set(dtfTasks.map((t) => t.commande_id).filter(Boolean) as string[]),
    [dtfTasks],
  );
  const { data: alertesByCmd = {} } = useAlertesChangementMap([...taskCmdIds]);
  const standaloneLogosCount = useMemo(
    () => conceptions.filter((c) => !c.commande_id || !taskCmdIds.has(c.commande_id)).length,
    [conceptions, taskCmdIds],
  );

  const coupeDoneByCmd = useMemo(
    () =>
      new Set(
        dayTasks
          .filter((t) => t.role_cible === 'coupe' && t.statut === 'termine' && t.commande_id)
          .map((t) => t.commande_id as string),
      ),
    [dayTasks],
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
    () => (stageFilter === 'all' ? dtfTasks : dtfTasks.filter((t) => getImpressionCurrentStage(t) === stageFilter)),
    [dtfTasks, stageFilter],
  );

  const today = todayDateStr();
  const allGrouped = useMemo(
    () =>
      groupMatelassageTasks(dtfTasks, {
        mode: dp.mode,
        date: dp.date,
        dateFrom: dp.dateFrom,
        dateTo: dp.dateTo,
        today,
      }),
    [dtfTasks, dp.mode, dp.date, dp.dateFrom, dp.dateTo, today],
  );

  const grouped = useMemo(() => {
    const raw = groupMatelassageTasks(filteredTasks, {
      mode: dp.mode,
      date: dp.date,
      dateFrom: dp.dateFrom,
      dateTo: dp.dateTo,
      today,
    });
    return {
      enCours: sortImpressionTasks(raw.enCours),
      aFaireAujourdhui: sortImpressionTasks(raw.aFaireAujourdhui),
      enRetard: sortImpressionTasks(raw.enRetard),
      terminees: raw.terminees,
    };
  }, [filteredTasks, dp.mode, dp.date, dp.dateFrom, dp.dateTo, today]);

  const activeStageOptions = useMemo(() => {
    const counts = new Map<ImpressionStepFilter, number>();
    for (const t of allGrouped.enCours) {
      const st = getImpressionCurrentStage(t);
      counts.set(st, (counts.get(st) ?? 0) + 1);
    }
    return IMPRESSION_FILTER_OPTIONS.filter(
      (opt) => opt.v !== 'all' && opt.v !== 'a_demarrer' && opt.v !== 'termine' && (counts.get(opt.v) ?? 0) > 0,
    ).map((opt) => ({ ...opt, count: counts.get(opt.v) ?? 0 }));
  }, [allGrouped.enCours]);

  function handleSelectFilter(next: ImpressionStepFilter) {
    setStageFilter(next);
    if (next === 'a_demarrer') setRetardOpen(true);
    if (next === 'termine') setDoneOpen(true);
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
        Impression (DTF)
      </PageTitle>

      {/* Synthèse rapide + Recherche + Filtre organisé par état/étape */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            type="button"
            onClick={() => handleSelectFilter('all')}
            className="rounded-lg border border-orange-200 bg-orange-50/70 px-3 py-2 text-left transition hover:bg-orange-100/70"
          >
            <div className="text-[11px] font-semibold text-orange-800">En cours</div>
            <div className="text-xl font-extrabold text-orange-950">{allGrouped.enCours.length}</div>
          </button>
          <button
            type="button"
            onClick={() => handleSelectFilter('a_demarrer')}
            className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-left transition hover:bg-blue-100/70"
          >
            <div className="text-[11px] font-semibold text-blue-800">À faire</div>
            <div className="text-xl font-extrabold text-blue-950">{allGrouped.aFaireAujourdhui.length}</div>
          </button>
          <button
            type="button"
            onClick={() => {
              setStageFilter('all');
              setRetardOpen((v) => !v);
            }}
            className="rounded-lg border border-red-200 bg-red-50/70 px-3 py-2 text-left transition hover:bg-red-100/70"
          >
            <div className="text-[11px] font-semibold text-red-800">En retard</div>
            <div className="text-xl font-extrabold text-red-950">{allGrouped.enRetard.length}</div>
          </button>
          <button
            type="button"
            onClick={() => handleSelectFilter('termine')}
            className="rounded-lg border border-green-200 bg-green-50/70 px-3 py-2 text-left transition hover:bg-green-100/70"
          >
            <div className="text-[11px] font-semibold text-green-800">Terminées</div>
            <div className="text-xl font-extrabold text-green-950">{allGrouped.terminees.length}</div>
          </button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            type="search"
            placeholder="Rechercher N° commande, client, article, emplacement…"
            value={searchCmd}
            onChange={(e) => setSearchCmd(e.target.value)}
            className="!min-h-[42px] flex-1 text-sm"
          />
          <div className="flex shrink-0 items-center gap-1.5">
            <Select
              aria-label="Filtrer par état ou étape"
              value={stageFilter}
              onChange={(e) => handleSelectFilter(e.target.value as ImpressionStepFilter)}
              className="!min-h-[42px] bg-surface text-xs font-bold text-ink sm:min-w-[230px]"
            >
              <option value="all">Tous les états ({stageCounts.all})</option>
              <optgroup label="Statut">
                <option value="a_demarrer">À démarrer ({stageCounts.a_demarrer})</option>
                <option value="termine">Terminées ({stageCounts.termine})</option>
              </optgroup>
              <optgroup label="Étape en cours">
                <option value="dtf_test_logo">1. Test logo ({stageCounts.dtf_test_logo})</option>
                <option value="dtf_validation_logo">2. Validation logo ({stageCounts.dtf_validation_logo})</option>
                <option value="dtf_lancement_logo">3. Lancement logo ({stageCounts.dtf_lancement_logo})</option>
                <option value="dtf_presse_semi_fini">4. Presse semi-fini ({stageCounts.dtf_presse_semi_fini})</option>
                <option value="dtf_presse_produit_fini">5. Presse produit fini ({stageCounts.dtf_presse_produit_fini})</option>
              </optgroup>
            </Select>
            {stageFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setStageFilter('all')}
                className="min-h-[42px] rounded-md border border-gray-300 bg-white px-2.5 text-xs font-bold text-gray-600 hover:border-brand hover:text-brand"
                title="Réinitialiser le filtre"
              >
                ✕
              </button>
            )}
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
            <span>🎨 Conceptions logo Impression DTF reçues du Graphiste</span>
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
                title="🎨 Conceptions logo Impression DTF reçues du Graphiste"
              />
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-5">
          {/* 1. EN COURS : suivi direct des étapes + raccourcis d'étapes actives */}
          {(stageFilter === 'all' || (stageFilter !== 'a_demarrer' && stageFilter !== 'termine')) && (
            <section
              aria-label="En cours"
              className="rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3 sm:p-4"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="font-serif text-lg font-extrabold text-orange-950">
                    ▶ En cours — Suivi des étapes
                  </h2>
                  <span className="rounded-full bg-orange-600 px-3 py-0.5 text-sm font-extrabold text-white">
                    {grouped.enCours.length}
                  </span>
                </div>

                {activeStageOptions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Raccourcis étapes en cours">
                    <button
                      type="button"
                      onClick={() => setStageFilter('all')}
                      className={`min-h-[32px] rounded-full border px-2.5 text-xs font-bold transition-colors ${
                        stageFilter === 'all'
                          ? 'border-orange-700 bg-orange-700 text-white'
                          : 'border-orange-300 bg-white text-orange-950 hover:bg-orange-100'
                      }`}
                    >
                      Toutes ({allGrouped.enCours.length})
                    </button>
                    {activeStageOptions.map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => setStageFilter(opt.v)}
                        className={`min-h-[32px] rounded-full border px-2.5 text-xs font-bold transition-colors ${
                          stageFilter === opt.v
                            ? 'border-brand bg-brand text-white'
                            : 'border-orange-300 bg-white text-orange-950 hover:bg-orange-100'
                        }`}
                      >
                        {opt.label} ({opt.count})
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {grouped.enCours.length === 0 ? (
                <p className="rounded-xl border border-dashed border-orange-300 bg-white/80 px-4 py-3 text-sm text-orange-900">
                  Aucune tâche d&apos;impression en cours dans ce filtre.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {grouped.enCours.map((t) => (
                    <CompactImpressionRow
                      key={t.id}
                      task={t}
                      userId={session?.user.id ?? ''}
                      coupeDoneByCmd={coupeDoneByCmd}
                      conceptions={conceptions}
                      alertesChangement={t.commande_id ? (alertesByCmd[t.commande_id] ?? []) : []}
                      canAssignPresse={canAssignPresse}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 2. À FAIRE AUJOURD'HUI : cartes compactes */}
          <section aria-label={todoTitle} className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-ink">{todoTitle}</h2>
              <span className="rounded-full bg-ink px-3 py-0.5 text-sm font-extrabold text-white">
                {grouped.aFaireAujourdhui.length}
              </span>
            </div>
            {grouped.aFaireAujourdhui.length === 0 ? (
              <Empty text="Aucune commande DTF à démarrer pour cette date." />
            ) : (
              <div className="flex flex-col gap-3">
                {grouped.aFaireAujourdhui.map((t) => (
                  <CompactImpressionRow
                    key={t.id}
                    task={t}
                    userId={session?.user.id ?? ''}
                    coupeDoneByCmd={coupeDoneByCmd}
                    conceptions={conceptions}
                    alertesChangement={t.commande_id ? (alertesByCmd[t.commande_id] ?? []) : []}
                    canAssignPresse={canAssignPresse}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 3. EN RETARD (replié par défaut) */}
          <section aria-label="En retard" className="rounded-2xl border border-red-200 bg-red-50/40">
            <button
              type="button"
              onClick={() => setRetardOpen((v) => !v)}
              aria-expanded={retardOpen}
              className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-lg font-bold text-brand">{retardOpen ? '▾' : '▸'}</span>
                <span className="font-serif text-lg font-extrabold text-ink">En retard</span>
                <span className={`rounded-full px-3 py-0.5 text-sm font-extrabold ${grouped.enRetard.length > 0 ? 'bg-brand text-white' : 'bg-gray-200 text-gray-600'}`}>
                  {grouped.enRetard.length}
                </span>
              </div>
              <span className="text-xs font-semibold text-gray-500">{retardOpen ? 'Masquer' : 'Afficher'}</span>
            </button>
            {retardOpen && (
              <div className="flex flex-col gap-3 border-t border-red-200/70 p-3 sm:p-4">
                {grouped.enRetard.length === 0 ? (
                  <p className="text-sm text-gray-500">Aucune commande en retard.</p>
                ) : (
                  grouped.enRetard.map((t) => (
                    <CompactImpressionRow
                      key={t.id}
                      task={t}
                      userId={session?.user.id ?? ''}
                      coupeDoneByCmd={coupeDoneByCmd}
                      conceptions={conceptions}
                      alertesChangement={t.commande_id ? (alertesByCmd[t.commande_id] ?? []) : []}
                      canAssignPresse={canAssignPresse}
                      showPlannedDate
                    />
                  ))
                )}
              </div>
            )}
          </section>

          {/* 4. TERMINÉES AUJOURD'HUI (replié par défaut) */}
          <section aria-label={doneTitle} className="rounded-2xl border border-green-200 bg-green-50/40">
            <button
              type="button"
              onClick={() => setDoneOpen((v) => !v)}
              aria-expanded={doneOpen}
              className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-lg font-bold text-green-700">{doneOpen ? '▾' : '▸'}</span>
                <span className="font-serif text-lg font-extrabold text-ink">{doneTitle}</span>
                <span className={`rounded-full px-3 py-0.5 text-sm font-extrabold ${grouped.terminees.length > 0 ? 'bg-green-600 text-white' : 'bg-gray-200 text-gray-600'}`}>
                  {grouped.terminees.length}
                </span>
              </div>
              <span className="text-xs font-semibold text-gray-500">{doneOpen ? 'Masquer' : 'Afficher'}</span>
            </button>
            {doneOpen && (
              <div className="flex flex-col gap-3 border-t border-green-200/70 p-3 sm:p-4">
                {grouped.terminees.length === 0 ? (
                  <p className="text-sm text-gray-500">Aucune commande terminée.</p>
                ) : (
                  grouped.terminees.map((t) => (
                    <CompactImpressionRow
                      key={t.id}
                      task={t}
                      userId={session?.user.id ?? ''}
                      coupeDoneByCmd={coupeDoneByCmd}
                      conceptions={conceptions}
                      alertesChangement={t.commande_id ? (alertesByCmd[t.commande_id] ?? []) : []}
                      canAssignPresse={canAssignPresse}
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
