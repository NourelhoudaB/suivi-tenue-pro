import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { todayDateStr, useTachesJour, useTachesRoleActiveOrDate } from '../lib/planJour';
import { hasDTF, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatTaskDuration } from '../lib/format';
import type { TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { FicheCommandeCard } from '../components/FicheTenuePro';
import { useToast } from '../components/Toast';

function FicheImpressionCard({
  task,
  userId,
  coupeDoneByCmd,
}: {
  task: TacheJour;
  userId: string;
  coupeDoneByCmd: Set<string>;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const telephone = ex.client_tel || '';
  const modele = task.modele || task.titre;
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const isProduitFini = ex.produit_fini === '1';
  const coupeTerminee = ex.coupe_terminee === '1' || (task.commande_id ? coupeDoneByCmd.has(task.commande_id) : false);

  const [testLogo, setTestLogo] = useState(ex.dtf_test_logo === '1');
  const [validationLogo, setValidationLogo] = useState(ex.dtf_validation_logo === '1');
  const [lancementLogo, setLancementLogo] = useState(ex.dtf_lancement_logo === '1');
  const [presseSemiFini, setPresseSemiFini] = useState(ex.dtf_presse_semi_fini === '1');
  const [presseProduitFini, setPresseProduitFini] = useState(ex.dtf_presse_produit_fini === '1');
  const [remarque, setRemarque] = useState(ex.dtf_remarque ?? '');
  const [saving, setSaving] = useState(false);

  const isDone = task.statut === 'termine';

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        dtf_test_logo: testLogo ? '1' : '',
        dtf_validation_logo: validationLogo ? '1' : '',
        dtf_lancement_logo: lancementLogo ? '1' : '',
        dtf_presse_semi_fini: presseSemiFini ? '1' : '',
        dtf_presse_produit_fini: presseProduitFini ? '1' : '',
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
      toast(
        nextStatut === 'termine'
          ? 'Impression DTF terminée ✔'
          : nextStatut === 'en_cours'
            ? 'Impression DTF démarrée ▶'
            : 'Fiche Impression enregistrée',
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3">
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
        <span className={`shrink-0 rounded border px-2 py-0.5 text-xs font-semibold ${STATUT_JOUR_CLASSES[task.statut]}`}>
          {STATUT_JOUR_LABELS[task.statut]}
        </span>
      </div>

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

      {/* 5 étapes Responsable Impression (DTF) */}
      <div className="flex flex-col gap-2 rounded border border-gray-300 bg-surface/50 p-3 text-xs">
        <div className="font-bold text-brand">🖨 Étapes Impression DTF</div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex items-center gap-2 rounded border border-gray-200 bg-white px-3 py-2 font-semibold text-ink">
            <input type="checkbox" disabled={isDone} checked={testLogo} onChange={(e) => setTestLogo(e.target.checked)} className="h-4 w-4 accent-red-600" />
            1. Test logo
          </label>
          <label className="flex items-center gap-2 rounded border border-gray-200 bg-white px-3 py-2 font-semibold text-ink">
            <input type="checkbox" disabled={isDone} checked={validationLogo} onChange={(e) => setValidationLogo(e.target.checked)} className="h-4 w-4 accent-red-600" />
            2. Validation logo
          </label>
          <label className="flex items-center gap-2 rounded border border-gray-200 bg-white px-3 py-2 font-semibold text-ink">
            <input type="checkbox" disabled={isDone} checked={lancementLogo} onChange={(e) => setLancementLogo(e.target.checked)} className="h-4 w-4 accent-red-600" />
            3. Lancement logo
          </label>
          <label className={`flex items-center gap-2 rounded border px-3 py-2 font-semibold ${!isProduitFini ? 'border-blue-300 bg-blue-50/50 text-ink' : 'border-gray-200 bg-white text-gray-500'}`}>
            <input type="checkbox" disabled={isDone} checked={presseSemiFini} onChange={(e) => setPresseSemiFini(e.target.checked)} className="h-4 w-4 accent-red-600" />
            4. Presse logo semi-fini {!isProduitFini && !coupeTerminee ? '(après coupe)' : ''}
          </label>
          <label className={`flex items-center gap-2 rounded border px-3 py-2 font-semibold sm:col-span-2 ${isProduitFini ? 'border-emerald-300 bg-emerald-50/50 text-ink' : 'border-gray-200 bg-white text-gray-500'}`}>
            <input type="checkbox" disabled={isDone} checked={presseProduitFini} onChange={(e) => setPresseProduitFini(e.target.checked)} className="h-4 w-4 accent-red-600" />
            5. Presse logo produit fini
          </label>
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
        <div className="flex flex-wrap gap-2 pt-1">
          {task.statut === 'a_faire' && (
            <Btn variant="orange" disabled={saving} onClick={() => saveFiche('en_cours')} className="flex-1">
              ▶ Démarrer
            </Btn>
          )}
          <Btn variant="ghost" disabled={saving} onClick={() => saveFiche()} className="text-xs">
            💾 Enregistrer
          </Btn>
          <Btn variant="green" disabled={saving} onClick={() => saveFiche('termine')} className="flex-1">
            ✔ Terminer Impression DTF
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Impression() {
  const { session } = useAuth();
  const [date, setDate] = useState(() => todayDateStr());
  const { data: roleTasks = [], isLoading } = useTachesRoleActiveOrDate('responsable_impression', date);
  const { data: dayTasks = [] } = useTachesJour(date);

  // Ne montrer que les commandes dont la personnalisation inclut DTF
  const dtfTasks = roleTasks.filter((t) => {
    const marquage = t.tache_details?.extras?.type_marquage;
    return !marquage || hasDTF(marquage);
  });

  const coupeDoneByCmd = new Set(
    dayTasks
      .filter((t) => t.role_cible === 'coupe' && t.statut === 'termine' && t.commande_id)
      .map((t) => t.commande_id as string),
  );

  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!min-h-[40px] text-xs font-semibold" />}>
        Responsable Impression (DTF)
      </PageTitle>

      {isLoading ? (
        <Spinner />
      ) : !dtfTasks.length ? (
        <Empty text="Aucune commande DTF à imprimer pour cette date." />
      ) : (
        dtfTasks.map((t) => (
          <FicheImpressionCard
            key={t.id}
            task={t}
            userId={session?.user.id ?? ''}
            coupeDoneByCmd={coupeDoneByCmd}
          />
        ))
      )}
    </div>
  );
}
