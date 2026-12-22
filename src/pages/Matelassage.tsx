import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { mergeTaskAndCommandeImages, todayDateStr, useCommandeImages, useTachesJourOuPeriode } from '../lib/planJour';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { formatTaskDuration } from '../lib/format';
import { STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import type { Etape, Ordre, TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ORDRE_SELECT } from '../components/Ordre';
import {
  FicheCommandeCard, FichePapierTable, parseFicheRows, PrintFicheBtn,
  type FicheHeaderData, type FicheMatelassageRow,
} from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { useToast } from '../components/Toast';

/** Ordres d'une étape : un ouvrier voit ses ordres, un responsable voit tout. */
export function useOrdresEtape(stage: Etape) {
  const { profile, hasAnyRole } = useAuth();
  return useQuery({
    queryKey: ['ordres', 'stage', stage, profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      let q = supabase.from('ordres_production').select(ORDRE_SELECT).eq('stage', stage);
      if (profile && !hasAnyRole(['admin', 'responsable', 'ordo'])) q = q.eq('assigned_to', profile.id);
      const { data, error } = await q.order('due_date', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as unknown as Ordre[];
    },
  });
}

function FicheMatelassageCard({
  task,
  userId,
  commandeTraces,
  cmdImages,
}: {
  task: TacheJour;
  userId: string;
  commandeTraces: TacheJour[];
  cmdImages?: TaskImage[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const [header, setHeader] = useState<FicheHeaderData>({
    client: ex.client_nom || task.commandes?.clients?.nom || '',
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
      await recordLastUpdate(
        task.commande_id,
        task.id,
        nextStatut === 'termine'
          ? `Matelassage : terminé (${totalPlis} plis)`
          : nextStatut === 'en_cours'
            ? 'Matelassage : démarré'
            : `Matelassage : fiche mise à jour (${totalPlis} plis)`,
      );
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
    <Card id={`fiche-${task.id}`} className="fiche-card flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
            <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
              📚 Nombre de plis : {totalPlis > 0 ? totalPlis : (d?.nb_plis ?? ex.nb_plis_trace ?? '—')}
            </span>
            {task.started_at && (
              <span className="rounded bg-surface px-2 py-0.5 text-gray-600">
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
            )}
            {task.origine === 'automatique' && (
              <span className="text-blue-700">⚡ {task.origine_note}</span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <PrintFicheBtn cardId={`fiche-${task.id}`} format="a5" label="🖨 Imprimer A5" />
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

      {/* Détails techniques saisis par Modéliste / Traceur, affichés par tracé */}
      {commandeTraces.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded border border-blue-200 bg-blue-50/60 p-2.5 text-xs">
          <div className="font-bold text-blue-900">
            📐 Détails techniques par tracé ({commandeTraces.length})
          </div>
          <div className="flex flex-col gap-1.5">
            {commandeTraces.map((tr) => {
              const td = tr.tache_details;
              const tex = td?.extras ?? {};
              const besoinTissu = tex.besoin_tissu_m;
              const qteEstimee = tex.conso_estimee;
              const longueur = tex.longueur_trace_m;
              const plis = td?.nb_plis ?? (tex.nb_plis_trace ? Number(tex.nb_plis_trace) : null);
              const nbEmp = tex.nb_emplacements_perso;
              const saisiPar = tex.tech_details_by_role || 'Traceur';
              return (
                <div key={tr.id} className="flex flex-col gap-1 rounded bg-white px-2.5 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <div className="font-semibold text-ink">
                      {tex.nt_ref ? `[${tex.nt_ref}] ` : ''}{tr.titre}
                      {td?.tissu_ref ? ` · ${td.tissu_ref}` : ''}
                      {td?.tissu_couleur ? ` (${td.tissu_couleur})` : ''}
                      {td?.laize_cm ? ` · Laize ${td.laize_cm}cm` : ''}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-900">
                        👤 Saisi par : {saisiPar}
                      </span>
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${STATUT_JOUR_CLASSES[tr.statut]}`}>
                        {STATUT_JOUR_LABELS[tr.statut]}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`rounded px-2 py-0.5 font-bold ${qteEstimee ? 'bg-amber-100 text-amber-950' : 'bg-gray-100 text-gray-500'}`}>
                      Qté estimée : {qteEstimee ? `${qteEstimee} m` : '—'}
                    </span>
                    <span className={`rounded px-2 py-0.5 font-bold ${besoinTissu ? 'bg-amber-100 text-amber-950' : 'bg-gray-100 text-gray-500'}`}>
                      🧵 Calcul besoin : {besoinTissu ? `${besoinTissu} m` : '—'}
                    </span>
                    {tex.rendement && (
                      <span className="rounded bg-surface px-1.5 py-0.5 font-semibold text-gray-800">Rendement : {tex.rendement}%</span>
                    )}
                    {nbEmp && (
                      <span className="rounded bg-purple-50 px-2 py-0.5 font-semibold text-purple-900">
                        📍 Emplacements perso : {nbEmp}
                      </span>
                    )}
                    {longueur && (
                      <span className="rounded bg-surface px-1.5 py-0.5 font-semibold text-ink">Long. tracé : {longueur} m</span>
                    )}
                    {plis != null && (
                      <span className="rounded bg-surface px-1.5 py-0.5 font-bold text-ink">{plis} plis</span>
                    )}
                    {tex.tissu_sorti_stock === '1' && (
                      <span className="rounded bg-green-100 px-1.5 py-0.5 font-bold text-green-800">✔ Tissu remis</span>
                    )}
                  </div>
                  {tex.besoin_tissu_note && (
                    <div className="text-[11px] italic text-gray-600">Note ({saisiPar}) : {tex.besoin_tissu_note}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Si des photos ou quantités commande existent, afficher le bandeau photo */}
      {(() => {
        const mergedImgs = mergeTaskAndCommandeImages(task.task_images, cmdImages);
        if (!mergedImgs.length && !header.type_marquage && !ex.emplacements) return null;
        return (
          <FicheCommandeCard
            client={header.client}
            telephone={header.telephone}
            typeMarquage={header.type_marquage}
            emplacements={ex.emplacements}
            dateMax={header.date_max}
            modele={header.modele}
            tailles={d?.tailles}
            images={mergedImgs}
          />
        );
      })()}

      {/* Fiche papier Tenue Pro : Client | N°T/Ref | Modèle + Taille | Couleur | N°Rolo | Métrage | N°plis | Rester | Imp/Bro */}
      <FichePapierTable
        header={header}
        onHeaderChange={(patch) => setHeader((h) => ({ ...h, ...patch }))}
        rows={rows}
        onRowsChange={setRows}
        readOnly={isDone}
      />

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
  const dp = useDateOrPeriodState();
  const { data: tasks = [], isLoading } = useTachesJourOuPeriode(dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const matTasks = tasks.filter((t) => t.role_cible === 'matelassage');

  const cmdIds = [...new Set(matTasks.map((t) => t.commande_id).filter(Boolean) as string[])];
  const linkedTraceIds = [
    ...new Set(
      matTasks
        .flatMap((t) => [t.tache_parent_id, t.tache_details?.extras?.ref_trace_tache_id])
        .filter(Boolean) as string[],
    ),
  ];
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const { data: allCommandeTraces = [] } = useQuery({
    queryKey: ['taches_jour', 'traces_par_commande', cmdIds.join(','), linkedTraceIds.join(',')],
    enabled: cmdIds.length > 0 || linkedTraceIds.length > 0,
    queryFn: async () => {
      const results: TacheJour[] = [];
      const seen = new Set<string>();
      if (cmdIds.length > 0) {
        const { data, error } = await supabase
          .from('taches_jour')
          .select('id, commande_id, titre, modele, statut, date, tache_details(*)')
          .eq('role_cible', 'traceur')
          .in('commande_id', cmdIds)
          .order('created_at', { ascending: true });
        if (error) throw error;
        for (const r of (data ?? []) as unknown as TacheJour[]) {
          if (!seen.has(r.id)) { seen.add(r.id); results.push(r); }
        }
      }
      if (linkedTraceIds.length > 0) {
        const { data, error } = await supabase
          .from('taches_jour')
          .select('id, commande_id, titre, modele, statut, date, tache_details(*)')
          .eq('role_cible', 'traceur')
          .in('id', linkedTraceIds)
          .order('created_at', { ascending: true });
        if (error) throw error;
        for (const r of (data ?? []) as unknown as TacheJour[]) {
          if (!seen.has(r.id)) { seen.add(r.id); results.push(r); }
        }
      }
      return results;
    },
  });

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
        Fiche Matelassage
      </PageTitle>

      {isLoading ? (
        <Spinner />
      ) : !matTasks.length ? (
        <Empty text="Aucune fiche de matelassage pour cette date." />
      ) : (
        matTasks.map((t) => {
          const tracesForTask = allCommandeTraces.filter(
            (tr) =>
              (t.commande_id && tr.commande_id === t.commande_id) ||
              tr.id === t.tache_parent_id ||
              tr.id === t.tache_details?.extras?.ref_trace_tache_id,
          );
          return (
            <FicheMatelassageCard
              key={t.id}
              task={t}
              userId={session?.user.id ?? ''}
              commandeTraces={tracesForTask}
              cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
            />
          );
        })
      )}
    </div>
  );
}
