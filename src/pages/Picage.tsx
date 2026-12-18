import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { todayDateStr, useTachesRoleActiveOrDate } from '../lib/planJour';
import { hasBroderie, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatTaskDuration } from '../lib/format';
import type { TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

function FichePicageCard({ task, userId }: { task: TacheJour; userId: string }) {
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
  const [wilcomNotes, setWilcomNotes] = useState(ex.wilcom_fiche_notes ?? '');
  const [wilcomUrl, setWilcomUrl] = useState(ex.wilcom_fiche_url ?? '');
  const [wilcomNom, setWilcomNom] = useState(ex.wilcom_fiche_nom ?? '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const isDone = task.statut === 'termine';

  async function handleWilcomUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToTaskImages(file, 'wilcom');
      setWilcomUrl(url);
      setWilcomNom(file.name);
      toast(`Fiche Wilcom ${file.name} jointe ✔`, 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload', 'err');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        picage_test_logo: testLogo ? '1' : '',
        picage_validation_logo: validationLogo ? '1' : '',
        wilcom_fiche_notes: wilcomNotes.trim(),
        wilcom_fiche_url: wilcomUrl,
        wilcom_fiche_nom: wilcomNom,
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
      toast(
        nextStatut === 'termine'
          ? 'Picage terminé → Envoyé à Machine Broderie ✔'
          : nextStatut === 'en_cours'
            ? 'Picage démarré ▶'
            : 'Fiche Picage enregistrée',
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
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

      {/* Détails Picage : Test logo, Validation logo, Fiche technique logiciel Wilcom */}
      <div className="flex flex-col gap-2.5 rounded border border-gray-300 bg-surface/50 p-3 text-xs">
        <div className="font-bold text-brand">🧵 Étapes Picage & Fiche Wilcom</div>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex items-center gap-2 rounded border border-gray-200 bg-white px-3 py-2 font-semibold text-ink">
            <input type="checkbox" disabled={isDone} checked={testLogo} onChange={(e) => setTestLogo(e.target.checked)} className="h-4 w-4 accent-red-600" />
            1. Test logo
          </label>
          <label className="flex items-center gap-2 rounded border border-gray-200 bg-white px-3 py-2 font-semibold text-ink">
            <input type="checkbox" disabled={isDone} checked={validationLogo} onChange={(e) => setValidationLogo(e.target.checked)} className="h-4 w-4 accent-red-600" />
            2. Validation logo
          </label>
        </div>

        <div className="flex flex-col gap-2 rounded border border-gray-200 bg-white p-2.5">
          <div className="font-semibold text-ink">3. Fiche technique logiciel Wilcom</div>
          <Input
            disabled={isDone}
            value={wilcomNotes}
            onChange={(e) => setWilcomNotes(e.target.value)}
            placeholder="Nombre de points, couleurs fil, densité, remarques Wilcom…"
            className="!min-h-[40px] text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {wilcomUrl ? (
              <a href={wilcomUrl} target="_blank" rel="noreferrer" download={wilcomNom || undefined} className="font-semibold text-brand underline">
                📎 {wilcomNom || 'Télécharger fiche Wilcom'}
              </a>
            ) : (
              <span className="text-gray-400">Aucun fichier Wilcom joint</span>
            )}
            {!isDone && (
              <label className="cursor-pointer rounded border border-dashed border-gray-400 px-3 py-1.5 font-semibold text-ink hover:border-brand">
                {uploading ? 'Envoi…' : wilcomUrl ? 'Remplacer fiche Wilcom' : '📎 Joindre fiche Wilcom (.emb / .dst / PDF / Image)'}
                <input type="file" accept=".emb,.EMB,.dst,.DST,.pdf,application/pdf,image/*" className="hidden" disabled={uploading} onChange={handleWilcomUpload} />
              </label>
            )}
          </div>
        </div>
      </div>

      {!isDone && (
        <div className="no-print flex flex-wrap gap-2 pt-1">
          {task.statut === 'a_faire' && (
            <Btn variant="orange" disabled={saving} onClick={() => saveFiche('en_cours')} className="flex-1">
              ▶ Démarrer
            </Btn>
          )}
          <Btn variant="ghost" disabled={saving} onClick={() => saveFiche()} className="text-xs">
            💾 Enregistrer
          </Btn>
          <Btn variant="green" disabled={saving} onClick={() => saveFiche('termine')} className="flex-1">
            ✔ Terminer → Machine Broderie
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Picage() {
  const { session } = useAuth();
  const [date, setDate] = useState(() => todayDateStr());
  const { data: tasks = [], isLoading } = useTachesRoleActiveOrDate('responsable_picage', date);

  // Ne montrer que les commandes dont la personnalisation inclut Broderie
  const picageTasks = tasks.filter((t) => {
    const marquage = t.tache_details?.extras?.type_marquage;
    return !marquage || hasBroderie(marquage);
  });

  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!min-h-[40px] text-xs font-semibold" />}>
        Responsable Picage (Broderie)
      </PageTitle>

      {isLoading ? (
        <Spinner />
      ) : !picageTasks.length ? (
        <Empty text="Aucune commande Broderie en picage pour cette date." />
      ) : (
        picageTasks.map((t) => <FichePicageCard key={t.id} task={t} userId={session?.user.id ?? ''} />)
      )}
    </div>
  );
}
