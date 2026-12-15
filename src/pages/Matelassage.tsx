import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { todayDateStr, useTachesJour } from '../lib/planJour';
import { STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import type { Etape, Ordre, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ORDRE_SELECT } from '../components/Ordre';
import {
  FicheCommandeCard, FichePapierTable, parseFicheRows,
  type FicheHeaderData, type FicheMatelassageRow,
} from '../components/FicheTenuePro';
import { useToast } from '../components/Toast';

/** Ordres d'une étape : un ouvrier voit ses ordres, un responsable voit tout. */
export function useOrdresEtape(stage: Etape) {
  const { profile, hasAnyRole } = useAuth();
  return useQuery({
    queryKey: ['ordres', 'stage', stage, profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      let q = supabase.from('ordres_production').select(ORDRE_SELECT).eq('stage', stage);
      if (profile && !hasAnyRole(['admin', 'responsable'])) q = q.eq('assigned_to', profile.id);
      const { data, error } = await q.order('due_date', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as unknown as Ordre[];
    },
  });
}

function FicheMatelassageCard({ task, userId }: { task: TacheJour; userId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const [header, setHeader] = useState<FicheHeaderData>({
    client: ex.client_nom || task.commandes?.clients?.nom || 'Stock',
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

  const isDone = task.statut === 'termine';
  const totalPlis = rows.reduce((s, r) => s + (parseInt(r.n_plis, 10) || 0), 0);
  const totalMetrage = rows.reduce((s, r) => s + (parseFloat(r.metrage.replace(',', '.')) || 0), 0);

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
      toast(
        nextStatut === 'termine'
          ? `Matelassage terminé (${totalPlis} plis) → Coupe déclenchée ✔`
          : 'Fiche Matelassage enregistrée',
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
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          {task.origine === 'automatique' && (
            <p className="text-[11px] font-semibold text-blue-700">⚡ {task.origine_note}</p>
          )}
        </div>
        <span className={`shrink-0 rounded border px-2 py-0.5 text-xs font-semibold ${STATUT_JOUR_CLASSES[task.statut]}`}>
          {STATUT_JOUR_LABELS[task.statut]}
        </span>
      </div>

      {/* Si des photos ou quantités commande existent, afficher le bandeau photo */}
      {(!!task.task_images?.length || header.type_marquage || ex.emplacements) && (
        <FicheCommandeCard
          client={header.client}
          telephone={header.telephone}
          typeMarquage={header.type_marquage}
          emplacements={ex.emplacements}
          dateMax={header.date_max}
          modele={header.modele}
          tailles={d?.tailles}
          images={task.task_images}
        />
      )}

      {/* Fiche papier Tenue Pro : Client | N°T/Ref | Modèle + Taille | Couleur | N°Rolo | Métrage | N°plis | Rester | Imp/Bro */}
      <FichePapierTable
        header={header}
        onHeaderChange={(patch) => setHeader((h) => ({ ...h, ...patch }))}
        rows={rows}
        onRowsChange={setRows}
        readOnly={isDone}
      />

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
          <Btn variant="green" disabled={saving || totalPlis <= 0} onClick={() => saveFiche('termine')} className="flex-1">
            {totalPlis > 0 ? `✔ Terminer (${totalPlis} plis)` : 'Saisir N°plis'}
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Matelassage() {
  const { session } = useAuth();
  const [date, setDate] = useState(() => todayDateStr());
  const { data: tasks = [], isLoading } = useTachesJour(date);
  const matTasks = tasks.filter((t) => t.role_cible === 'matelassage');

  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!min-h-[40px] text-xs font-semibold" />}>
        Fiche Matelassage
      </PageTitle>

      {isLoading ? (
        <Spinner />
      ) : !matTasks.length ? (
        <Empty text="Aucune fiche de matelassage pour cette date." />
      ) : (
        matTasks.map((t) => <FicheMatelassageCard key={t.id} task={t} userId={session?.user.id ?? ''} />)
      )}
    </div>
  );
}
