import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { formatTailles, todayDateStr, useTachesRoleJourOuPeriode } from '../lib/planJour';
import { getTaskPlannedDate, groupMatelassageTasks } from '../lib/matelassageJournee';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { hasBroderie, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatTaskDuration, matchesOrderSearch } from '../lib/format';
import { getTaskDeliveryDate, getTaskOriginBadge, sortPersoTasks } from '../lib/impressionSort';
import type { ConceptionLogo, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { StandaloneConceptionsLogoPanel, TaskConceptionsLogo, useConceptionsLogoByDestination } from '../components/ConceptionsLogoBlock';
import { uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

function getPicageProgress(task: TacheJour) {
  const ex = task.tache_details?.extras ?? {};
  const test = ex.picage_test_logo === '1';
  const validation = ex.picage_validation_logo === '1';
  const wilcom = ex.picage_wilcom_validee === '1' || Boolean(ex.wilcom_fiche_url);
  return {
    test,
    validation,
    wilcom,
    count: [test, validation, wilcom].filter(Boolean).length,
    hasWilcomFile: Boolean(ex.wilcom_fiche_url),
  };
}

function getTaskQty(task: TacheJour): number {
  const d = task.tache_details;
  if (d?.quantite_prevue && d.quantite_prevue > 0) return d.quantite_prevue;
  return (d?.tailles ?? []).reduce((s, t) => s + (Number(t.quantite) || 0), 0);
}

function FichePicageCard({
  task,
  userId,
  conceptions,
  highlightActive = false,
}: {
  task: TacheJour;
  userId: string;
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
  const taskLogos = conceptions.filter((c) => c.commande_id && c.commande_id === task.commande_id);
  const photoCount = (task.task_images ?? []).length;
  const hasNote = Boolean(task.instructions?.trim());

  const [testLogo, setTestLogo] = useState(ex.picage_test_logo === '1');
  const [validationLogo, setValidationLogo] = useState(ex.picage_validation_logo === '1');
  const [wilcomValidee, setWilcomValidee] = useState(ex.picage_wilcom_validee === '1' || Boolean(ex.wilcom_fiche_url));
  const [wilcomNotes, setWilcomNotes] = useState(ex.wilcom_fiche_notes ?? '');
  const [wilcomUrl, setWilcomUrl] = useState(ex.wilcom_fiche_url ?? '');
  const [wilcomNom, setWilcomNom] = useState(ex.wilcom_fiche_nom ?? '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const isDone = task.statut === 'termine';
  const isUrgent = task.priorite === 'haute';
  const completedCount = [testLogo, validationLogo, wilcomValidee].filter(Boolean).length;
  const allValidated = testLogo && validationLogo && wilcomValidee;

  async function persist(
    next: { test: boolean; validation: boolean; wilcom: boolean; url?: string; nom?: string },
    nextStatut?: 'en_cours' | 'termine',
    msg?: string,
  ) {
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        picage_test_logo: next.test ? '1' : '',
        picage_validation_logo: next.validation ? '1' : '',
        picage_wilcom_validee: next.wilcom ? '1' : '',
        wilcom_fiche_notes: wilcomNotes.trim(),
        wilcom_fiche_url: next.url ?? wilcomUrl,
        wilcom_fiche_nom: next.nom ?? wilcomNom,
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
      await recordLastUpdate(task.commande_id, task.id, `Picage : ${msg ?? 'fiche mise à jour'}`);
      toast(msg ?? 'Fiche Picage enregistrée ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleWilcomUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToTaskImages(file, 'wilcom');
      setWilcomUrl(url);
      setWilcomNom(file.name);
      setWilcomValidee(true);
      await persist(
        { test: testLogo, validation: validationLogo, wilcom: true, url, nom: file.name },
        task.statut === 'a_faire' ? 'en_cours' : undefined,
        `Fiche technique Wilcom « ${file.name} » insérée ✔`,
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload', 'err');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  return (
    <Card
      id={`fiche-${task.id}`}
      className={`fiche-card flex flex-col gap-3 ${highlightActive ? 'border-2 border-orange-400 bg-white shadow-sm' : ''}`}
    >
      {/* En-tête lisible */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {isUrgent && (
              <span className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-bold uppercase text-white">
                Urgent
              </span>
            )}
            {(() => {
              const ob = getTaskOriginBadge(task);
              const deliv = getTaskDeliveryDate(task);
              return (
                <>
                  <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${ob.className}`}>
                    {ob.label}
                  </span>
                  {deliv && (
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                      📅 Livr. {formatDate(deliv)}
                    </span>
                  )}
                </>
              );
            })()}
            <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-gray-700">
            {commandeRef && <span className="rounded bg-surface px-2 py-0.5 text-ink">Cmd : {commandeRef}</span>}
            {client && <span className="rounded bg-surface px-2 py-0.5 text-ink">👤 {client}</span>}
            {totalQty > 0 && <span className="rounded bg-surface px-2 py-0.5 text-ink">{totalQty} pcs</span>}
            {sizes && <span className="rounded bg-surface px-2 py-0.5 text-gray-700">{sizes}</span>}
            {emplacements && <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-900">📍 {emplacements}</span>}
            {ex.date_max && <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-900">⏳ {formatDate(ex.date_max)}</span>}
            {task.started_at && (
              <span className="rounded bg-orange-50 px-2 py-0.5 text-orange-800">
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

      {/* Bloc principal : 3 étapes Picage & Fiche Wilcom */}
      <div className="flex flex-col gap-2 rounded-lg border border-gray-300 bg-surface/50 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="font-bold text-brand">🧵 Validation Picage &amp; Fiche Wilcom</div>
          <span className="font-bold text-ink">{completedCount} / 3</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
          <div
            className="h-full rounded-full bg-brand transition-all"
            style={{ width: `${Math.round((completedCount / 3) * 100)}%` }}
          />
        </div>

        {/* Étape 1 : Test logo */}
        <div className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${testLogo ? 'border-green-300 bg-green-50/70 text-green-900' : 'border-brand bg-white font-semibold text-ink'}`}>
          <div className="flex items-center gap-2">
            <span>{testLogo ? '✔' : '▶'}</span>
            <span>1. Test logo</span>
          </div>
          {testLogo ? (
            <span className="text-[11px] font-bold text-green-700">Fait</span>
          ) : !isDone ? (
            <Btn
              type="button"
              variant="green"
              disabled={saving}
              onClick={() => {
                setTestLogo(true);
                persist({ test: true, validation: validationLogo, wilcom: wilcomValidee }, task.statut === 'a_faire' ? 'en_cours' : undefined, '1. Test logo validé ✔');
              }}
              className="!min-h-[38px] px-3 text-xs"
            >
              ✔ Valider
            </Btn>
          ) : null}
        </div>

        {/* Étape 2 : Validation logo */}
        <div className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${validationLogo ? 'border-green-300 bg-green-50/70 text-green-900' : testLogo && !isDone ? 'border-brand bg-white font-semibold text-ink' : 'border-gray-200 bg-gray-50 text-gray-400'}`}>
          <div className="flex items-center gap-2">
            <span>{validationLogo ? '✔' : testLogo ? '▶' : '🔒'}</span>
            <span>2. Validation logo</span>
          </div>
          {validationLogo ? (
            <span className="text-[11px] font-bold text-green-700">Fait</span>
          ) : testLogo && !isDone ? (
            <Btn
              type="button"
              variant="green"
              disabled={saving}
              onClick={() => {
                setValidationLogo(true);
                persist({ test: testLogo, validation: true, wilcom: wilcomValidee }, task.statut === 'a_faire' ? 'en_cours' : undefined, '2. Validation logo effectuée ✔');
              }}
              className="!min-h-[38px] px-3 text-xs"
            >
              ✔ Valider
            </Btn>
          ) : (
            <span className="text-[10px]">Test logo requis</span>
          )}
        </div>

        {/* Étape 3 : Insertion de la fiche technique Wilcom */}
        <div className={`flex flex-col gap-2 rounded-lg border p-2.5 ${wilcomValidee ? 'border-green-300 bg-green-50/70' : validationLogo && !isDone ? 'border-brand bg-white' : 'border-gray-200 bg-gray-50 text-gray-400'}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-ink">
              <span>{wilcomValidee ? '✔' : validationLogo ? '▶' : '🔒'}</span>
              <span>3. Insertion de la fiche technique Wilcom</span>
            </div>
            {wilcomValidee && <span className="text-[11px] font-bold text-green-700">Fait</span>}
          </div>

          <Input
            disabled={isDone || !validationLogo}
            value={wilcomNotes}
            onChange={(e) => setWilcomNotes(e.target.value)}
            placeholder="Nombre de points, couleurs fil, densité, remarques Wilcom…"
            className="!min-h-[40px] bg-white text-xs"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            {wilcomUrl ? (
              <a href={wilcomUrl} target="_blank" rel="noreferrer" download={wilcomNom || undefined} className="font-semibold text-brand underline">
                📎 {wilcomNom || 'Télécharger fiche Wilcom'}
              </a>
            ) : (
              <span className="text-gray-400">Aucun fichier Wilcom inséré</span>
            )}
            {!isDone && validationLogo && (
              <div className="no-print flex flex-wrap items-center gap-1.5">
                <label className="cursor-pointer rounded border border-dashed border-gray-400 bg-white px-3 py-2 font-semibold text-ink hover:border-brand">
                  {uploading ? 'Envoi…' : wilcomUrl ? '↻ Remplacer Wilcom' : '📎 Insérer Wilcom (.EMB / .DST / .PES / PDF)'}
                  <input type="file" accept=".emb,.EMB,.dst,.DST,.pes,.PES,.pdf,application/pdf,image/*" className="hidden" disabled={uploading} onChange={handleWilcomUpload} />
                </label>
                {!wilcomValidee && (
                  <Btn
                    type="button"
                    variant="green"
                    disabled={saving}
                    onClick={() => {
                      setWilcomValidee(true);
                      persist({ test: testLogo, validation: validationLogo, wilcom: true }, task.statut === 'a_faire' ? 'en_cours' : undefined, '3. Fiche technique Wilcom validée ✔');
                    }}
                    className="!min-h-[38px] px-3 text-xs"
                  >
                    ✔ Valider
                  </Btn>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Actions principales */}
      {!isDone && (
        <div className="no-print flex flex-wrap gap-2">
          <Btn
            variant="ghost"
            disabled={saving}
            onClick={() => persist({ test: testLogo, validation: validationLogo, wilcom: wilcomValidee }, undefined, 'Fiche Picage enregistrée')}
            className="!min-h-[44px] text-xs"
          >
            💾 Enregistrer
          </Btn>
          <Btn
            variant="green"
            disabled={saving || !allValidated}
            onClick={() => persist({ test: testLogo, validation: validationLogo, wilcom: wilcomValidee }, 'termine', 'Picage terminé → Envoyé à Machine Broderie ✔')}
            className="!min-h-[44px] flex-1"
          >
            {allValidated ? '✔ Terminer → Machine Broderie' : `Validez les 3 étapes (${completedCount}/3)`}
          </Btn>
        </div>
      )}

      {/* Tiroir secondaire (replié par défaut) : Fiche commande, logos graphiste, notes, historique */}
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

function CompactPicageRow({
  task,
  userId,
  conceptions,
  isOverdue = false,
}: {
  task: TacheJour;
  userId: string;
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
  const progress = getPicageProgress(task);
  const isUrgent = task.priorite === 'haute';
  const isDone = task.statut === 'termine';
  const taskLogosCount = conceptions.filter((c) => c.commande_id && c.commande_id === task.commande_id).length;
  const hasNote = Boolean(task.instructions?.trim());
  const plannedDate = getTaskPlannedDate(task);

  async function handleStart() {
    setStarting(true);
    try {
      const patch: Record<string, unknown> = { statut: 'en_cours' };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, 'Picage : tâche démarrée');
      toast('Tâche déplacée dans « En cours » ✔', 'ok');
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
            {totalQty > 0 && <span className="font-semibold">{totalQty} pcs</span>}
            {sizes && <span className="text-gray-600">({sizes})</span>}
            {emplacements && <span className="text-blue-800">📍 {emplacements}</span>}
            {ex.date_max && <span className="font-medium text-amber-800">⏳ {formatDate(ex.date_max)}</span>}
            {isOverdue && <span className="font-semibold text-red-700">Prévu le {formatDate(plannedDate)}</span>}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded-full bg-surface px-2 py-0.5 font-bold text-ink">
              🧵 {progress.count}/3 étapes
            </span>
            {progress.hasWilcomFile && (
              <span className="rounded-full bg-green-100 px-2 py-0.5 font-semibold text-green-800">
                📎 Wilcom prêt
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
          <FichePicageCard task={task} userId={userId} conceptions={conceptions} />
        </div>
      )}
    </div>
  );
}

export default function Picage() {
  const { session } = useAuth();
  const dp = useDateOrPeriodState();
  const [search, setSearch] = useState('');
  const [showOverdue, setShowOverdue] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [showLogosPanel, setShowLogosPanel] = useState(false);

  const { data: tasks = [], isLoading } = useTachesRoleJourOuPeriode(
    'responsable_picage',
    dp.mode,
    dp.date,
    dp.dateFrom,
    dp.dateTo,
  );
  const { data: conceptions = [] } = useConceptionsLogoByDestination('broderie');

  const picageTasks = useMemo(
    () =>
      tasks.filter((t) => {
        const marquage = t.tache_details?.extras?.type_marquage;
        return !marquage || hasBroderie(marquage);
      }),
    [tasks],
  );

  const taskCmdIds = useMemo(
    () => new Set(picageTasks.map((t) => t.commande_id).filter(Boolean) as string[]),
    [picageTasks],
  );

  const standaloneLogosCount = useMemo(
    () => conceptions.filter((c) => !c.commande_id || !taskCmdIds.has(c.commande_id)).length,
    [conceptions, taskCmdIds],
  );

  const filteredTasks = useMemo(() => {
    const q = search.trim();
    if (!q) return picageTasks;
    return picageTasks.filter((t) => {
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
      ]);
    });
  }, [picageTasks, search]);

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
        Picage (Broderie)
      </PageTitle>

      {/* Synthèse rapide + Recherche */}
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

        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher par commande, client, modèle, emplacement ou Wilcom…"
          className="!min-h-[42px] text-sm"
        />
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
                title="🎨 Conceptions logo Broderie / Picage reçues du Graphiste"
              />
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-5">
          {/* 1. EN COURS */}
          <section
            aria-label="En cours"
            className="rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3 sm:p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-extrabold text-orange-950">▶ En cours</h2>
              <span className="rounded-full bg-orange-600 px-3 py-0.5 text-sm font-extrabold text-white">
                {grouped.enCours.length}
              </span>
            </div>
            {grouped.enCours.length === 0 ? (
              <p className="rounded-xl border border-dashed border-orange-300 bg-white/80 px-3 py-2.5 text-sm text-orange-900">
                Aucune tâche de picage en cours. Appuyez sur <strong>▶ Démarrer</strong> sur une tâche ci-dessous.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {grouped.enCours.map((t) => (
                  <FichePicageCard
                    key={t.id}
                    task={t}
                    userId={userId}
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
              <Empty text="Aucune commande Broderie en picage à démarrer pour cette date." />
            ) : (
              <div className="flex flex-col gap-2.5">
                {grouped.aFaireAujourdhui.map((t) => (
                  <CompactPicageRow key={t.id} task={t} userId={userId} conceptions={conceptions} />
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
                    <CompactPicageRow key={t.id} task={t} userId={userId} conceptions={conceptions} isOverdue />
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
                    <CompactPicageRow key={t.id} task={t} userId={userId} conceptions={conceptions} />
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
