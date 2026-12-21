import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { useTachesRoleJourOuPeriode } from '../lib/planJour';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { hasBroderie, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatTaskDuration } from '../lib/format';
import type { ConceptionLogo, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { StandaloneConceptionsLogoPanel, TaskConceptionsLogo, useConceptionsLogoByDestination } from '../components/ConceptionsLogoBlock';
import { uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

function FichePicageCard({ task, userId, conceptions }: { task: TacheJour; userId: string; conceptions: ConceptionLogo[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const telephone = ex.client_tel || '';
  const modele = task.modele || task.titre;
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';

  const [testLogo, setTestLogo] = useState(ex.picage_test_logo === '1');
  const [validationLogo, setValidationLogo] = useState(ex.picage_validation_logo === '1');
  const [wilcomValidee, setWilcomValidee] = useState(ex.picage_wilcom_validee === '1' || Boolean(ex.wilcom_fiche_url));
  const [wilcomNotes, setWilcomNotes] = useState(ex.wilcom_fiche_notes ?? '');
  const [wilcomUrl, setWilcomUrl] = useState(ex.wilcom_fiche_url ?? '');
  const [wilcomNom, setWilcomNom] = useState(ex.wilcom_fiche_nom ?? '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const isDone = task.statut === 'termine';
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
    <Card id={`fiche-${task.id}`} className="fiche-card flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            {commandeRef && <span className="rounded bg-surface px-2 py-0.5 text-ink">Cmd : {commandeRef}</span>}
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
        typeMarquage={ex.type_marquage || 'Broderie'}
        emplacements={ex.emplacements || ''}
        dateMax={ex.date_max || ''}
        modele={modele}
        tailles={d?.tailles}
        images={task.task_images}
      />

      {/* Validation des 3 étapes Picage : Test logo, Validation logo, Insertion fiche technique Wilcom */}
      <div className="flex flex-col gap-2 rounded border border-gray-300 bg-surface/50 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="font-bold text-brand">🧵 Validation Picage & Fiche Wilcom</div>
          <span className="font-bold text-ink">{completedCount} / 3</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
          <div
            className="h-full rounded-full bg-brand transition-all"
            style={{ width: `${Math.round((completedCount / 3) * 100)}%` }}
          />
        </div>

        {/* Étape 1 : Test logo */}
        <div className={`flex items-center justify-between gap-2 rounded border px-3 py-2 ${testLogo ? 'border-green-300 bg-green-50/70 text-green-900' : 'border-brand bg-white font-semibold text-ink'}`}>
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
              className="!min-h-[34px] px-3 text-xs"
            >
              ✔ Valider
            </Btn>
          ) : null}
        </div>

        {/* Étape 2 : Validation logo */}
        <div className={`flex items-center justify-between gap-2 rounded border px-3 py-2 ${validationLogo ? 'border-green-300 bg-green-50/70 text-green-900' : testLogo && !isDone ? 'border-brand bg-white font-semibold text-ink' : 'border-gray-200 bg-gray-50 text-gray-400'}`}>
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
              className="!min-h-[34px] px-3 text-xs"
            >
              ✔ Valider
            </Btn>
          ) : (
            <span className="text-[10px]">Test logo requis</span>
          )}
        </div>

        {/* Étape 3 : Insertion de la fiche technique Wilcom */}
        <div className={`flex flex-col gap-2 rounded border p-2.5 ${wilcomValidee ? 'border-green-300 bg-green-50/70' : validationLogo && !isDone ? 'border-brand bg-white' : 'border-gray-200 bg-gray-50 text-gray-400'}`}>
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
            className="!min-h-[38px] text-xs"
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
                <label className="cursor-pointer rounded border border-dashed border-gray-400 bg-white px-3 py-1.5 font-semibold text-ink hover:border-brand">
                  {uploading ? 'Envoi…' : wilcomUrl ? 'Remplacer fichier Wilcom' : '📎 Insérer fiche Wilcom (.emb / .dst / PDF / Image)'}
                  <input type="file" accept=".emb,.EMB,.dst,.DST,.pdf,application/pdf,image/*" className="hidden" disabled={uploading} onChange={handleWilcomUpload} />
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
                    className="!min-h-[34px] px-3 text-xs"
                  >
                    ✔ Valider
                  </Btn>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {!isDone && (
        <div className="no-print flex flex-wrap gap-2 pt-1">
          <Btn
            variant="ghost"
            disabled={saving}
            onClick={() => persist({ test: testLogo, validation: validationLogo, wilcom: wilcomValidee }, undefined, 'Fiche Picage enregistrée')}
            className="text-xs"
          >
            💾 Enregistrer
          </Btn>
          <Btn
            variant="green"
            disabled={saving || !allValidated}
            onClick={() => persist({ test: testLogo, validation: validationLogo, wilcom: wilcomValidee }, 'termine', 'Picage terminé → Envoyé à Machine Broderie ✔')}
            className="flex-1"
          >
            {allValidated ? '✔ Terminer → Machine Broderie' : `Validez les 3 étapes (${completedCount}/3)`}
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Picage() {
  const { session } = useAuth();
  const dp = useDateOrPeriodState();
  const { data: tasks = [], isLoading } = useTachesRoleJourOuPeriode('responsable_picage', dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: conceptions = [] } = useConceptionsLogoByDestination('broderie');

  // Ne montrer que les commandes dont la personnalisation inclut Broderie
  const picageTasks = tasks.filter((t) => {
    const marquage = t.tache_details?.extras?.type_marquage;
    return !marquage || hasBroderie(marquage);
  });
  const taskCmdIds = new Set(picageTasks.map((t) => t.commande_id).filter(Boolean) as string[]);

  return (
    <div className="flex flex-col gap-4">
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
        Commandes Picage (Broderie)
      </PageTitle>

      <StandaloneConceptionsLogoPanel
        conceptions={conceptions}
        excludeCommandeIds={taskCmdIds}
        title="🎨 Conceptions logo Broderie / Picage reçues du Graphiste"
      />

      {isLoading ? (
        <Spinner />
      ) : !picageTasks.length ? (
        <Empty text="Aucune commande Broderie en picage pour cette date." />
      ) : (
        picageTasks.map((t) => (
          <FichePicageCard key={t.id} task={t} userId={session?.user.id ?? ''} conceptions={conceptions} />
        ))
      )}
    </div>
  );
}
