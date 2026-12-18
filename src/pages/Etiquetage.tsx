import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { computeCommandeProgress, todayDateStr, useTachesJour } from '../lib/planJour';
import { DESTINATIONS_ETIQUETAGE, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatTaskDuration } from '../lib/format';
import type { TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { parseCoupeLignes } from './Coupe';
import { SemiFiniPanel } from './SemiFini';
import { useToast } from '../components/Toast';

function FicheEtiquetageCard({
  task,
  userId,
  cmdLignes,
  cmdTasks,
}: {
  task: TacheJour;
  userId: string;
  cmdLignes: { id: string; taille: string; couleur: string; quantite: number; modeles?: { nom: string } }[];
  cmdTasks: Pick<TacheJour, 'id' | 'role_cible' | 'statut' | 'modele' | 'tache_details'>[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const telephone = ex.client_tel || '';
  const modele = task.modele || task.titre;
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const ofNumero = ex.of_numero || task.ordres_production?.numero || '';
  const coupeLignes = ex.coupe_lignes ? parseCoupeLignes(ex.coupe_lignes, modele, d?.tailles) : [];
  const progress = computeCommandeProgress(cmdTasks);
  const coupeTasksForCmd = cmdTasks.filter((t) => t.role_cible === 'coupe');
  const totalCommandePcs = cmdLignes.reduce((s, l) => s + l.quantite, 0);
  const totalCoupePcs = coupeTasksForCmd.reduce((s, ct) => {
    const cTot = parseInt(ct.tache_details?.extras?.coupe_total || '0', 10) || 0;
    return s + (ct.statut === 'termine' ? (cTot || ct.tache_details?.quantite_prevue || 0) : 0);
  }, 0);
  const resteNonCoupe = Math.max(0, totalCommandePcs - totalCoupePcs);

  const [resteCoupe, setResteCoupe] = useState(ex.etiquetage_reste_coupe ?? '');
  const [pretCouture, setPretCouture] = useState(ex.etiquetage_pret_couture ?? '');
  const [enCoursEtiq, setEnCoursEtiq] = useState(ex.etiquetage_en_cours ?? '');
  const [cestBonQte, setCestBonQte] = useState(ex.etiquetage_cest_bon_qte ?? '');
  const [destination, setDestination] = useState<string>(ex.etiquetage_destination ?? '');
  const [remarque, setRemarque] = useState(ex.etiquetage_remarque ?? '');
  const [saving, setSaving] = useState(false);

  const isDone = task.statut === 'termine';

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        etiquetage_reste_coupe: resteCoupe.trim(),
        etiquetage_pret_couture: pretCouture.trim(),
        etiquetage_en_cours: enCoursEtiq.trim(),
        etiquetage_cest_bon_qte: cestBonQte.trim(),
        etiquetage_destination: destination,
        etiquetage_remarque: remarque.trim(),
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

      if (navigator.onLine && task.commande_id && destination) {
        await supabase.from('commandes').update({ chaine_production: destination }).eq('id', task.commande_id);
      }

      if (nextStatut) {
        const patch: Record<string, unknown> = { statut: nextStatut };
        if (!task.assigne_a && userId) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast(
        nextStatut === 'termine'
          ? 'Étiquetage terminé ✔'
          : nextStatut === 'en_cours'
            ? 'Étiquetage démarré ▶'
            : 'Fiche Étiquetage enregistrée',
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
            {ofNumero && <span className="rounded bg-surface px-2 py-0.5 text-brand">OF : {ofNumero}</span>}
            {task.started_at && (
              <span className="rounded bg-surface px-2 py-0.5 text-gray-600">
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
            )}
            {task.origine === 'automatique' && task.origine_note && (
              <span className="text-blue-700">⚡ {task.origine_note}</span>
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

      {/* Détails commande + Personnalisation (Broderie / Impression & Places) */}
      <FicheCommandeCard
        client={client}
        telephone={telephone}
        typeMarquage={ex.type_marquage || ''}
        emplacements={ex.emplacements || ''}
        dateMax={ex.date_max || ''}
        modele={modele}
        tailles={d?.tailles}
        images={task.task_images}
      />

      {/* Contenu de la commande : ce qui est coupé vs non coupé + branches personnalisation */}
      {cmdLignes.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded border border-gray-200 bg-surface p-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-ink">📋 Contenu commande & avancement Coupe</span>
            <div className="flex gap-1.5 text-[11px] font-semibold">
              <span className="rounded bg-green-100 px-2 py-0.5 text-green-800">Coupé : {totalCoupePcs} pcs</span>
              <span className={`rounded px-2 py-0.5 ${resteNonCoupe > 0 ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-600'}`}>
                Non coupé : {resteNonCoupe} pcs
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {cmdLignes.map((l) => (
              <span key={l.id} className="rounded border border-gray-200 bg-white px-2 py-0.5 text-[11px]">
                <strong>{l.modeles?.nom ?? 'Article'}</strong> · {l.taille} ({l.couleur}) : <strong>{l.quantite}</strong>
              </span>
            ))}
          </div>
          {(progress.broderieStatut !== 'absent' || progress.dtfStatut !== 'absent') && (
            <div className="flex flex-wrap gap-1.5 border-t border-gray-200 pt-1.5 text-[11px] font-semibold">
              {progress.broderieStatut !== 'absent' && (
                <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-900">
                  🧵 Broderie : {progress.broderieStatut === 'termine' ? 'Terminé ✔' : progress.broderieStatut === 'en_cours' ? 'En cours' : 'À faire'}
                </span>
              )}
              {progress.dtfStatut !== 'absent' && (
                <span className="rounded border border-purple-200 bg-purple-50 px-2 py-0.5 text-purple-900">
                  🖨 DTF : {progress.dtfStatut === 'termine' ? 'Terminé ✔' : progress.dtfStatut === 'en_cours' ? 'En cours' : 'À faire'}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pièces coupées reçues de la Coupe */}
      {coupeLignes.length > 0 && (
        <div className="rounded border border-blue-200 bg-blue-50/60 p-2.5 text-xs">
          <div className="mb-1 font-bold text-blue-900">
            ✂ Reçu de la Coupe{ex.coupe_total ? ` (${ex.coupe_total} pcs)` : ''}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {coupeLignes.map((l, i) => (
              <span key={i} className="rounded bg-white px-2 py-0.5 font-semibold text-ink">
                {l.article} · {l.taille || 'U'} : <strong className="text-brand">{l.quantite || 0}</strong>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Suivi Étiquetage : Reste coupé / Prêt à la couture / En cours / C'est bon → Chaîne */}
      <div className="flex flex-col gap-3 rounded border border-gray-300 bg-surface/50 p-3 text-xs">
        <div className="font-bold text-brand">🏷 État d'avancement Étiquetage</div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <label className="text-[10px] font-bold text-gray-700">Reste coupé</label>
            <Input
              disabled={isDone}
              value={resteCoupe}
              onChange={(e) => setResteCoupe(e.target.value)}
              placeholder="Ex: 20 pcs / S:10, M:10"
              className="mt-0.5 !min-h-[40px] w-full text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-emerald-800">Prêt à la couture</label>
            <Input
              disabled={isDone}
              value={pretCouture}
              onChange={(e) => setPretCouture(e.target.value)}
              placeholder="Ex: 50 pcs"
              className="mt-0.5 !min-h-[40px] w-full text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-orange-800">En cours d'étiquetage</label>
            <Input
              disabled={isDone}
              value={enCoursEtiq}
              onChange={(e) => setEnCoursEtiq(e.target.value)}
              placeholder="Ex: 30 pcs"
              className="mt-0.5 !min-h-[40px] w-full text-xs"
            />
          </div>
        </div>

        {/* C'est bon : Chaîne Express / Chaîne Réassort / Échantillon */}
        <div className="flex flex-col gap-2 border-t border-gray-200 pt-2.5">
          <div className="font-bold text-green-800">✔ « C'est bon » — Destination :</div>
          <div className="flex flex-wrap gap-1.5">
            {DESTINATIONS_ETIQUETAGE.map((dest) => {
              const active = destination === dest.v;
              return (
                <button
                  key={dest.v}
                  type="button"
                  disabled={isDone}
                  onClick={() => setDestination(active ? '' : dest.v)}
                  className={`min-h-[38px] rounded-full border px-3 text-xs font-semibold ${
                    active ? 'border-green-600 bg-green-600 text-white' : 'border-gray-300 bg-white text-ink'
                  } disabled:opacity-60`}
                >
                  {active ? '✔ ' : ''}{dest.label}
                </button>
              );
            })}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              disabled={isDone}
              value={cestBonQte}
              onChange={(e) => setCestBonQte(e.target.value)}
              placeholder="Quantité « C'est bon » (ex: 40 pcs)"
              className="!min-h-[40px] text-xs"
            />
            <Input
              disabled={isDone}
              value={remarque}
              onChange={(e) => setRemarque(e.target.value)}
              placeholder="Remarque étiquetage (optionnel)"
              className="!min-h-[40px] text-xs"
            />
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
            ✔ Terminer Étiquetage
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Etiquetage() {
  const { session } = useAuth();
  const [tab, setTab] = useState<'fiches' | 'semi_fini'>('fiches');
  const [date, setDate] = useState(() => todayDateStr());
  const { data: tasks = [], isLoading } = useTachesJour(date);
  const etiqTasks = tasks.filter((t) => t.role_cible === 'etiquetage');
  const cmdIds = [...new Set(etiqTasks.map((t) => t.commande_id).filter(Boolean) as string[])];

  const { data: cmdLignesAll = [] } = useQuery({
    queryKey: ['commande_lignes', 'etiquetage', cmdIds.join(',')],
    enabled: cmdIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commande_lignes')
        .select('id, commande_id, taille, couleur, quantite, modeles(nom)')
        .in('commande_id', cmdIds);
      if (error) throw error;
      return (data ?? []) as unknown as { id: string; commande_id: string; taille: string; couleur: string; quantite: number; modeles?: { nom: string } }[];
    },
  });

  const { data: cmdTasksAll = [] } = useQuery({
    queryKey: ['taches_jour', 'etiquetage_progress', cmdIds.join(',')],
    enabled: cmdIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, commande_id, role_cible, statut, modele, tache_details(quantite_prevue, extras)')
        .in('commande_id', cmdIds);
      if (error) throw error;
      return (data ?? []) as unknown as Pick<TacheJour, 'id' | 'commande_id' | 'role_cible' | 'statut' | 'modele' | 'tache_details'>[];
    },
  });

  const { data: sfCount = 0 } = useQuery({
    queryKey: ['semi_fini_stock', 'count'],
    queryFn: async () => {
      const { count, error } = await supabase.from('semi_fini_stock').select('id', { count: 'exact', head: true });
      if (error) return 0;
      return count ?? 0;
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          tab === 'fiches' ? (
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!min-h-[40px] text-xs font-semibold" />
          ) : undefined
        }
      >
        Étiquetage & Semi-fini
      </PageTitle>

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'fiches', label: `Fiches Étiquetage (${etiqTasks.length})` },
          { v: 'semi_fini', label: `Stock Semi-fini (${sfCount})` },
        ]}
      />

      {tab === 'fiches' ? (
        isLoading ? (
          <Spinner />
        ) : !etiqTasks.length ? (
          <Empty text="Aucune fiche Étiquetage prévue pour cette date." />
        ) : (
          etiqTasks.map((t) => (
            <FicheEtiquetageCard
              key={t.id}
              task={t}
              userId={session?.user.id ?? ''}
              cmdLignes={t.commande_id ? cmdLignesAll.filter((l) => l.commande_id === t.commande_id) : []}
              cmdTasks={t.commande_id ? cmdTasksAll.filter((ct) => ct.commande_id === t.commande_id) : []}
            />
          ))
        )
      ) : (
        <SemiFiniPanel embedded />
      )}
    </div>
  );
}
