import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { computeCommandeProgress, mergeTaskAndCommandeImages, todayDateStr, useCommandeImages, useTachesJourOuPeriode } from '../lib/planJour';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { DESTINATION_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatTaskDuration } from '../lib/format';
import type { SemiFiniStock, SortieChaine, TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { parseCoupeLignes } from './Coupe';
import { SemiFiniPanel } from './SemiFini';
import { useToast } from '../components/Toast';

function parseFirstPositiveInt(raw: string): number {
  const m = raw.match(/\d+/);
  if (!m) return 0;
  const n = parseInt(m[0], 10);
  return isNaN(n) || n <= 0 ? 0 : n;
}

function FicheEtiquetageCard({
  task,
  userId,
  cmdLignes,
  cmdTasks,
  cmdImages,
}: {
  task: TacheJour;
  userId: string;
  cmdLignes: { id: string; taille: string; couleur: string; quantite: number; modeles?: { nom: string } }[];
  cmdTasks: Pick<TacheJour, 'id' | 'role_cible' | 'statut' | 'modele' | 'tache_details'>[];
  cmdImages?: TaskImage[];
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
  const [remarque, setRemarque] = useState(ex.etiquetage_remarque ?? '');
  const [saving, setSaving] = useState(false);

  const destinationManager = ex.etiquetage_destination ?? '';
  const operateurManager = ex.etiquetage_operateur ?? '';
  const isDone = task.statut === 'termine';

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const qteEtiqueteeNow = parseFirstPositiveInt(pretCouture);
      const qteProdNow = parseFirstPositiveInt(cestBonQte);
      const prevDeduitEtiq = parseInt(ex.sf_deduit_etiquete || '0', 10) || 0;
      const prevDeduitProd = parseInt(ex.sf_deduit_production || '0', 10) || 0;
      const deltaEtiq = Math.max(0, qteEtiqueteeNow - prevDeduitEtiq);
      const deltaProd = Math.max(0, qteProdNow - prevDeduitProd);

      const nextExtras: Record<string, string> = {
        ...ex,
        etiquetage_reste_coupe: resteCoupe.trim(),
        etiquetage_pret_couture: pretCouture.trim(),
        etiquetage_en_cours: enCoursEtiq.trim(),
        etiquetage_cest_bon_qte: cestBonQte.trim(),
        etiquetage_remarque: remarque.trim(),
        sf_deduit_etiquete: String(prevDeduitEtiq + deltaEtiq),
        sf_deduit_production: String(prevDeduitProd + deltaProd),
      };
      if (navigator.onLine) {
        // Cas A : Ordo a déjà remis et déduit un lot semi-fini pour cette tâche -> ne pas redéduire semi_fini_stock,
        //         mais bloquer toute quantité dépassant la quantité remise par Ordo.
        // Cas B : Pas de remise préalable -> vérifier et déduire semi_fini_stock atomiquement (UI + DB).
        const remiseOrdo = parseInt(ex.semi_fini_qte_remise_deduite || '0', 10) || 0;
        const totalDelta = deltaEtiq + deltaProd;
        const today = todayDateStr();
        let sfRow: SemiFiniStock | null = null;

        if (remiseOrdo > 0) {
          if (qteEtiqueteeNow > remiseOrdo) {
            throw new Error(`Quantité étiquetée (${qteEtiqueteeNow}) supérieure aux ${remiseOrdo} pièce(s) remise(s) par Ordo`);
          }
          if (qteProdNow > remiseOrdo) {
            throw new Error(`Quantité envoyée en production (${qteProdNow}) supérieure aux ${remiseOrdo} pièce(s) remise(s) par Ordo`);
          }
        } else if (totalDelta > 0) {
          if (ex.semi_fini_stock_id) {
            const { data } = await supabase
              .from('semi_fini_stock')
              .select('*')
              .eq('id', ex.semi_fini_stock_id)
              .maybeSingle();
            if (data) sfRow = data as unknown as SemiFiniStock;
          } else if (modele) {
            const { data } = await supabase
              .from('semi_fini_stock')
              .select('*')
              .ilike('article', `%${modele.trim()}%`)
              .neq('etat', 'sorti')
              .order('date_entree', { ascending: false })
              .limit(1);
            if (data?.[0]) sfRow = data[0] as unknown as SemiFiniStock;
          }

          if (sfRow && sfRow.qte_coupe_initial != null) {
            const existingSorties: SortieChaine[] = Array.isArray(sfRow.sorties) ? sfRow.sorties : [];
            const dejaSorti = existingSorties.reduce((s, x) => s + (Number(x.quantite) || 0), 0);
            const dispo = Math.max(0, sfRow.qte_coupe_initial - dejaSorti);
            if (totalDelta > dispo) {
              throw new Error(`Stock semi-fini insuffisant pour « ${sfRow.article} » : ${dispo} pièce(s) disponible(s), ${totalDelta} demandée(s)`);
            }
          }
        }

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

        if (totalDelta > 0) {
          if (sfRow && remiseOrdo === 0) {
            if (deltaEtiq > 0) {
              const { error: e1 } = await supabase.rpc('deduire_stock_semi_fini', {
                p_semi_fini_id: sfRow.id,
                p_quantite: deltaEtiq,
                p_type_mouvement: 'etiquete',
                p_commande_id: task.commande_id,
                p_tache_id: task.id,
                p_destination: destinationManager,
                p_operateur: operateurManager,
                p_note: `Étiqueté · ${task.titre}`,
                p_date: today,
              });
              if (e1) throw new Error(e1.message);
            }
            if (deltaProd > 0) {
              const { error: e2 } = await supabase.rpc('deduire_stock_semi_fini', {
                p_semi_fini_id: sfRow.id,
                p_quantite: deltaProd,
                p_type_mouvement: 'production',
                p_commande_id: task.commande_id,
                p_tache_id: task.id,
                p_destination: destinationManager,
                p_operateur: operateurManager,
                p_note: `Parti en production (${DESTINATION_LABELS[destinationManager] ?? (destinationManager || 'Chaîne')})`,
                p_date: today,
              });
              if (e2) throw new Error(e2.message);
            }
          } else {
            if (deltaEtiq > 0) {
              await supabase.from('semi_fini_mouvements').insert({
                date_mouvement: today,
                semi_fini_id: ex.semi_fini_stock_id || null,
                tache_id: task.id,
                commande_id: task.commande_id,
                type_mouvement: 'etiquete',
                article: modele,
                couleur: d?.tissu_couleur || '',
                taille: '',
                quantite: deltaEtiq,
                destination: destinationManager,
                operateur: operateurManager,
                note: `Étiqueté · ${task.titre}`,
              });
            }
            if (deltaProd > 0) {
              await supabase.from('semi_fini_mouvements').insert({
                date_mouvement: today,
                semi_fini_id: ex.semi_fini_stock_id || null,
                tache_id: task.id,
                commande_id: task.commande_id,
                type_mouvement: 'production',
                article: modele,
                couleur: d?.tissu_couleur || '',
                taille: '',
                quantite: deltaProd,
                destination: destinationManager,
                operateur: operateurManager,
                note: `Parti en production (${DESTINATION_LABELS[destinationManager] ?? (destinationManager || 'Chaîne')})`,
              });
            }
          }
        }
      }

      if (nextStatut) {
        const patch: Record<string, unknown> = { statut: nextStatut };
        if (!task.assigne_a && userId) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);

        // Transition automatique de l'état semi-fini :
        // Démarrer -> 'en cours' (En cours d'étiquetage)
        // Terminer -> 'pret a couture' (Prêt à couture)
        if (navigator.onLine) {
          const nextSfEtat = nextStatut === 'en_cours' ? 'en cours' : 'pret a couture';
          const linkedIds = [
            ...(ex.semi_fini_stock_ids ? ex.semi_fini_stock_ids.split(',').map((s) => s.trim()).filter(Boolean) : []),
            ...(ex.semi_fini_stock_id ? [ex.semi_fini_stock_id] : []),
          ];
          const uniqueIds = [...new Set(linkedIds)];

          if (uniqueIds.length > 0) {
            await supabase
              .from('semi_fini_stock')
              .update({ etat: nextSfEtat })
              .in('id', uniqueIds)
              .neq('etat', 'sorti');
          } else if (modele) {
            const { data: matchingSf } = await supabase
              .from('semi_fini_stock')
              .select('id')
              .ilike('article', `%${modele.trim()}%`)
              .neq('etat', 'sorti')
              .order('date_entree', { ascending: false })
              .limit(10);
            const fallbackIds = (matchingSf ?? []).map((r: { id: string }) => r.id);
            if (fallbackIds.length > 0) {
              await supabase
                .from('semi_fini_stock')
                .update({ etat: nextSfEtat })
                .in('id', fallbackIds)
                .neq('etat', 'sorti');
            }
          }
        }
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
      const updParts = [
        deltaEtiq > 0 ? `${deltaEtiq} pièces étiquetées` : '',
        deltaProd > 0 ? `${deltaProd} pièces envoyées en production` : '',
        nextStatut === 'termine' ? 'terminé' : nextStatut === 'en_cours' ? 'démarré' : '',
      ].filter(Boolean);
      await recordLastUpdate(task.commande_id, task.id, `Étiquetage : ${updParts.join(' · ') || 'fiche mise à jour'}`);
      toast(
        nextStatut === 'termine'
          ? 'Étiquetage terminé ✔'
          : nextStatut === 'en_cours'
            ? 'Étiquetage démarré ▶'
            : 'Fiche Étiquetage enregistrée (stock semi-fini mis à jour)',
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
            {operateurManager && (
              <span className="rounded bg-brand px-2 py-0.5 font-bold text-white">
                👤 {operateurManager}
              </span>
            )}
            {destinationManager && (
              <span className="rounded bg-green-100 px-2 py-0.5 font-bold text-green-800">
                → Destination : {DESTINATION_LABELS[destinationManager] ?? destinationManager}
              </span>
            )}
            {ex.semi_fini_etat && (
              <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-800">
                📦 Semi-fini : {ex.semi_fini_etat}
              </span>
            )}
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

      {/* Détails commande + Personnalisation (Broderie / Impression & Places) */}
      <FicheCommandeCard
        client={client}
        telephone={telephone}
        typeMarquage={ex.type_marquage || ''}
        emplacements={ex.emplacements || ''}
        dateMax={ex.date_max || ''}
        modele={modele}
        tailles={d?.tailles}
        images={mergeTaskAndCommandeImages(task.task_images, cmdImages)}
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

        {/* Destination choisie par le Manager (lecture seule pour Étiquetage) */}
        <div className="flex flex-col gap-2 border-t border-gray-200 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-green-300 bg-green-50/70 px-3 py-2">
            <span className="font-bold text-green-900">🏭 Destination après étiquetage (décision Manager) :</span>
            <span className="rounded bg-white px-2.5 py-0.5 font-bold text-ink shadow-sm">
              {destinationManager ? (DESTINATION_LABELS[destinationManager] ?? destinationManager) : 'Non encore définie par le Manager'}
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              disabled={isDone}
              value={cestBonQte}
              onChange={(e) => setCestBonQte(e.target.value)}
              placeholder="Quantité partie en production (ex: 40 pcs)"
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
  const dp = useDateOrPeriodState();
  const { data: tasks = [], isLoading } = useTachesJourOuPeriode(dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const etiqTasks = tasks.filter((t) => t.role_cible === 'etiquetage');
  const cmdIds = [...new Set(etiqTasks.map((t) => t.commande_id).filter(Boolean) as string[])];
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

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
              cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
            />
          ))
        )
      ) : (
        <SemiFiniPanel embedded />
      )}
    </div>
  );
}
