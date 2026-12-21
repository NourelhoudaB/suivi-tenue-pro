import { useEffect, useState } from 'react';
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
import { useToast } from '../components/Toast';

type Provenance = 'etiquetage' | 'stock';

function FicheBroderieCard({ task, userId, conceptions }: { task: TacheJour; userId: string; conceptions: ConceptionLogo[] }) {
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
  const [saving, setSaving] = useState(false);
  const [, setTick] = useState(0);

  const isDone = task.statut === 'termine';
  const isRunning = task.statut === 'en_cours';

  // Rafraîchir la durée affichée chaque minute pendant la broderie
  useEffect(() => {
    if (!isRunning) return;
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, [isRunning]);

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        broderie_provenance: provenance,
        broderie_remarque: remarque.trim(),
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
      await recordLastUpdate(
        task.commande_id,
        task.id,
        nextStatut === 'termine' ? 'Machine Broderie : terminée' : nextStatut === 'en_cours' ? 'Machine Broderie : démarrée' : 'Machine Broderie : fiche mise à jour',
      );
      toast(
        nextStatut === 'termine'
          ? 'Broderie terminée ✔ (durée enregistrée automatiquement)'
          : nextStatut === 'en_cours'
            ? 'Broderie démarrée ▶ (chronomètre lancé)'
            : 'Fiche Machine Broderie enregistrée',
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

      {/* Conceptions logo reçues du Graphiste */}
      <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />

      {/* Infos Wilcom reçues du Responsable Picage */}
      {(ex.wilcom_fiche_url || ex.wilcom_fiche_notes) && (
        <div className="flex flex-col gap-1 rounded border border-blue-200 bg-blue-50/70 p-2.5 text-xs">
          <div className="font-bold text-blue-900">🧵 Fiche technique Wilcom (Picage)</div>
          {ex.wilcom_fiche_notes && <p className="text-ink">{ex.wilcom_fiche_notes}</p>}
          {ex.wilcom_fiche_url && (
            <a
              href={ex.wilcom_fiche_url}
              target="_blank"
              rel="noreferrer"
              download={ex.wilcom_fiche_nom || undefined}
              className="w-fit rounded border border-blue-300 bg-white px-2.5 py-1 font-semibold text-blue-800 hover:border-brand hover:text-brand"
            >
              ⬇ Télécharger {ex.wilcom_fiche_nom || 'fiche Wilcom'}
            </a>
          )}
        </div>
      )}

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

      {/* Provenance automatique depuis la commande : Étiquetage (production) ou Stock (produit fini) */}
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

      {/* Boutons Démarrer / Terminer avec calcul automatique du temps */}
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
            ✔ Terminer
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Broderie() {
  const { session } = useAuth();
  const dp = useDateOrPeriodState();
  const { data: tasks = [], isLoading } = useTachesRoleJourOuPeriode('responsable_broderie', dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: conceptions = [] } = useConceptionsLogoByDestination('broderie');

  // Ne montrer que les commandes dont la personnalisation inclut Broderie
  const broderieTasks = tasks.filter((t) => {
    const marquage = t.tache_details?.extras?.type_marquage;
    return !marquage || hasBroderie(marquage);
  });
  const taskCmdIds = new Set(broderieTasks.map((t) => t.commande_id).filter(Boolean) as string[]);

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
        broderieTasks.map((t) => (
          <FicheBroderieCard key={t.id} task={t} userId={session?.user.id ?? ''} conceptions={conceptions} />
        ))
      )}
    </div>
  );
}
