import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import {
  computeCommandeProgress, formatTailles, mergeTaskAndCommandeImages, todayDateStr,
  useCommandeImages, useTachesRoleJourOuPeriode,
} from '../lib/planJour';
import { getTaskPlannedDate, groupMatelassageTasks } from '../lib/matelassageJournee';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { DESTINATION_LABELS, OPERATEURS_ETIQUETAGE, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatDateTime, formatTaskDuration, matchesOrderSearch } from '../lib/format';
import type { SemiFiniStock, SortieChaine, TacheJour, TaskImage } from '../lib/types';
import { Btn, Empty, Input, PageTitle, Seg, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import ImagePicker, { ClearArticleImages, type PickedImage } from '../components/ImagePicker';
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

/** Fiche Étiquetage complète et focalisée : saisie directement visible, notes/photos/historique repliés par défaut. */
function FicheEtiquetageCard({
  task,
  userId,
  cmdLignes,
  cmdTasks,
  cmdImages,
  highlightActive = false,
}: {
  task: TacheJour;
  userId: string;
  cmdLignes: { id: string; taille: string; couleur: string; quantite: number; modeles?: { nom: string } }[];
  cmdTasks: Pick<TacheJour, 'id' | 'role_cible' | 'statut' | 'modele' | 'tache_details'>[];
  cmdImages?: TaskImage[];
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
  const ofNumero = ex.of_numero || task.ordres_production?.numero || '';
  const sizes = formatTailles(d?.tailles);
  const coupeLignes = ex.coupe_lignes ? parseCoupeLignes(ex.coupe_lignes, modele, d?.tailles) : [];
  const progress = computeCommandeProgress(cmdTasks);
  const coupeTasksForCmd = cmdTasks.filter((t) => t.role_cible === 'coupe');
  const totalCommandePcs = cmdLignes.reduce((s, l) => s + l.quantite, 0);
  const totalCoupePcs = coupeTasksForCmd.reduce((s, ct) => {
    const cTot = parseInt(ct.tache_details?.extras?.coupe_total || '0', 10) || 0;
    return s + (ct.statut === 'termine' ? (cTot || ct.tache_details?.quantite_prevue || 0) : 0);
  }, 0);
  const resteNonCoupe = Math.max(0, totalCommandePcs - totalCoupePcs);
  const mergedImgs = mergeTaskAndCommandeImages(task.task_images, cmdImages);

  const [resteCoupe, setResteCoupe] = useState(ex.etiquetage_reste_coupe ?? '');
  const [pretCouture, setPretCouture] = useState(ex.etiquetage_pret_couture ?? '');
  const [enCoursEtiq, setEnCoursEtiq] = useState(ex.etiquetage_en_cours ?? '');
  const [cestBonQte, setCestBonQte] = useState(ex.etiquetage_cest_bon_qte ?? '');
  const [remarque, setRemarque] = useState(ex.etiquetage_remarque ?? '');
  const [addedImages, setAddedImages] = useState<PickedImage[]>([]);
  const [saving, setSaving] = useState(false);
  const [sendingPerso, setSendingPerso] = useState(false);
  const [showExtras, setShowExtras] = useState(false);

  const persoCible = task.etiquetage_perso_cible && task.etiquetage_perso_cible !== 'aucune'
    ? task.etiquetage_perso_cible
    : null;
  const retourPersoEtat = task.etiquetage_retour_etat || '';

  async function sendToPersoCircuitA(target: 'broderie' | 'dtf') {
    setSendingPerso(true);
    try {
      const targetRole = target === 'broderie' ? 'responsable_broderie' : 'responsable_impression';
      const today = todayDateStr();
      const qte = d?.quantite_prevue ?? (d?.tailles ?? []).reduce((s, t) => s + (Number(t.quantite) || 0), 0);
      const { data: newT, error: tErr } = await supabase
        .from('taches_jour')
        .insert({
          date: today,
          role_cible: targetRole,
          commande_id: task.commande_id ?? null,
          tache_parent_id: task.id,
          modele,
          titre: task.titre,
          instructions: task.instructions || `Envoyé par Étiquetage (semi-fini) → ${target === 'broderie' ? 'Broderie' : 'DTF'}`,
          priorite: task.priorite,
          statut: 'a_faire',
          origine: 'automatique',
          origine_note: `Circuit Semi-fini : Étiquetage → ${target === 'broderie' ? 'Broderie' : 'DTF'}`,
          type_travail: task.type_travail ?? 'fabrication',
          circuit_perso: 'semi_fini',
          etat_perso: 'pret_a_demarrer',
        })
        .select('id')
        .single();
      if (tErr) throw tErr;
      if (newT?.id) {
        const { error: dErr } = await supabase.from('tache_details').insert({
          tache_id: newT.id,
          tissu_ref: d?.tissu_ref ?? '',
          tissu_couleur: d?.tissu_couleur ?? '',
          tailles: d?.tailles ?? [],
          quantite_prevue: qte,
          extras: {
            ...ex,
            broderie_provenance: 'etiquetage',
            type_marquage: target === 'broderie' ? 'Broderie' : 'DTF',
          },
        });
        if (dErr) throw dErr;
      }
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(
        task.commande_id,
        task.id,
        `Étiquetage : semi-fini envoyé en ${target === 'broderie' ? 'Broderie' : 'DTF'}`,
      );
      toast(`Pièces semi-finies envoyées en ${target === 'broderie' ? 'Broderie' : 'DTF'} ✔`, 'ok');
    } catch (e) {
      const msg =
        e instanceof Error
          ? e.message
          : typeof e === 'object' && e !== null && 'message' in e && typeof (e as { message?: unknown }).message === 'string'
            ? (e as { message: string }).message
            : 'Erreur envoi personnalisation';
      toast(msg, 'err');
    } finally {
      setSendingPerso(false);
    }
  }

  const existingImgs: PickedImage[] = mergedImgs.map((im) => ({
    source: im.source,
    url: im.url,
    titre: im.titre,
    produit_url: im.produit_url,
  }));
  const allImages: PickedImage[] = [
    ...existingImgs,
    ...addedImages.filter((a) => !existingImgs.some((e) => e.url === a.url)),
  ];

  const destinationManager = ex.etiquetage_destination ?? '';
  const operateurManager = ex.etiquetage_operateur ?? '';
  const isDone = task.statut === 'termine';
  const hasInstructions = Boolean(task.instructions?.trim());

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

        if (addedImages.length > 0) {
          const rowsToInsert = addedImages.map((im) => ({
            tache_id: task.id,
            commande_id: task.commande_id,
            source: im.source,
            url: im.url,
            titre: im.titre || modele,
            produit_url: im.produit_url ?? null,
          }));
          const { error: imgErr } = await supabase.from('task_images').insert(rowsToInsert);
          if (imgErr) throw imgErr;
          setAddedImages([]);
          qc.invalidateQueries({ queryKey: ['commande_images'] });
        }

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
            {operateurManager && (
              <span className="rounded-md bg-brand px-2.5 py-0.5 text-xs font-bold text-white">
                👤 {operateurManager}
              </span>
            )}
            {destinationManager && (
              <span className="rounded-md bg-green-100 px-2.5 py-0.5 text-xs font-bold text-green-800">
                → {DESTINATION_LABELS[destinationManager] ?? destinationManager}
              </span>
            )}
            <span className={`rounded-md border px-2 py-0.5 text-xs font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
            {persoCible && (
              <span className="rounded-md border border-purple-300 bg-purple-100 px-2 py-0.5 text-xs font-bold text-purple-950">
                🎨 Vers {persoCible === 'les_deux' ? 'Broderie + DTF' : persoCible === 'broderie' ? 'Broderie' : 'DTF'}
              </span>
            )}
            {task.started_at && (
              <span className="rounded-md bg-orange-50 px-2 py-0.5 text-xs font-bold text-orange-900">
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
            )}
          </div>
          {retourPersoEtat && (
            <div className="mt-2 rounded-lg border border-emerald-400 bg-emerald-100 px-3 py-1.5 text-xs font-extrabold text-emerald-950">
              ✔ {retourPersoEtat} — Prêt pour la Chaîne
            </div>
          )}
          {persoCible && !retourPersoEtat && !isDone && (
            <div className="no-print mt-2 flex flex-col gap-2 rounded-lg border border-purple-200 bg-purple-50/70 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-purple-950">
                  Circuit Semi-fini (Ordo) : envoyer les pièces étiquetées en{' '}
                  <strong>{persoCible === 'les_deux' ? 'Broderie + DTF' : persoCible === 'broderie' ? 'Broderie' : 'DTF'}</strong> avant la chaîne.
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(persoCible === 'broderie' || persoCible === 'les_deux') && (
                    <Btn
                      type="button"
                      variant="orange"
                      disabled={sendingPerso}
                      onClick={() => sendToPersoCircuitA('broderie')}
                      className="!min-h-[34px] text-xs font-bold"
                    >
                      {sendingPerso ? 'Envoi…' : '📤 Envoyer en Broderie'}
                    </Btn>
                  )}
                  {(persoCible === 'dtf' || persoCible === 'les_deux') && (
                    <Btn
                      type="button"
                      variant="orange"
                      disabled={sendingPerso}
                      onClick={() => sendToPersoCircuitA('dtf')}
                      className="!min-h-[34px] text-xs font-bold"
                    >
                      {sendingPerso ? 'Envoi…' : '📤 Envoyer en DTF'}
                    </Btn>
                  )}
                </div>
              </div>
              {(ex.etiquetage_qte_broderie || ex.etiquetage_qte_dtf || ex.etiquetage_qte_standard) && (
                <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                  {Number(ex.etiquetage_qte_broderie || 0) > 0 && (
                    <span className="rounded bg-blue-100 px-2 py-0.5 text-blue-900">
                      🧵 Broderie : {ex.etiquetage_qte_broderie} pcs
                    </span>
                  )}
                  {Number(ex.etiquetage_qte_dtf || 0) > 0 && (
                    <span className="rounded bg-purple-100 px-2 py-0.5 text-purple-900">
                      🖨 DTF : {ex.etiquetage_qte_dtf} pcs
                    </span>
                  )}
                  {Number(ex.etiquetage_qte_les_deux || 0) > 0 && (
                    <span className="rounded bg-indigo-100 px-2 py-0.5 text-indigo-900">
                      dont les deux : {ex.etiquetage_qte_les_deux} pcs
                    </span>
                  )}
                  {Number(ex.etiquetage_qte_standard || 0) > 0 && (
                    <span className="rounded bg-gray-100 px-2 py-0.5 text-gray-800">
                      Standard (sans perso) : {ex.etiquetage_qte_standard} pcs
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          <h3 className="mt-2 font-serif text-lg font-bold leading-snug text-ink">{task.titre}</h3>
        </div>
        <div className="no-print shrink-0">
          <PrintFicheBtn cardId={`fiche-${task.id}`} />
        </div>
      </div>

      {/* Résumé 1 ligne : Client, Tailles, Coupe & Destination */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg bg-surface px-3 py-2 text-xs text-gray-800 sm:text-sm">
        {client && <span><span className="text-gray-500">Client :</span> <strong>{client}</strong></span>}
        {sizes && <span><span className="text-gray-500">Tailles :</span> <strong>{sizes}</strong></span>}
        {ex.coupe_total && (
          <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-900">
            ✂ Reçu Coupe : {ex.coupe_total} pcs
          </span>
        )}
        {cmdLignes.length > 0 && (
          <span className="text-xs font-semibold text-gray-700">
            Coupé : <strong className="text-green-700">{totalCoupePcs}</strong>
            {resteNonCoupe > 0 ? <> · Non coupé : <strong className="text-amber-800">{resteNonCoupe}</strong></> : null}
          </span>
        )}
        {ofNumero && <span className="text-xs font-bold text-brand">OF {ofNumero}</span>}
      </div>

      {/* Photo(s) de l'article reçue(s) de Coupe et envoyée(s) vers les Chaînes */}
      <div className="flex flex-col gap-2">
        <ClearArticleImages
          images={allImages}
          title={`${commandeRef ? `${commandeRef} — ` : ''}${modele}`}
          label="🖼 Photo(s) article (Coupe → Étiquetage → Chaîne)"
          compact
        />
        {!isDone && (
          <div className="no-print rounded-lg border border-dashed border-gray-300 bg-surface/50 p-2.5">
            <div className="mb-1 text-[11px] font-bold text-ink">
              📸 Joindre / ajouter une photo pour l&apos;envoi vers {destinationManager ? (DESTINATION_LABELS[destinationManager] ?? destinationManager) : 'la chaîne'}
            </div>
            <ImagePicker images={addedImages} onChange={setAddedImages} />
          </div>
        )}
      </div>

      {/* Suivi Étiquetage : formulaire principal directement visible */}
      <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-surface/60 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-bold text-brand">🏷 Saisie Étiquetage</span>
          <span className="rounded-md border border-green-300 bg-green-50 px-2.5 py-1 text-xs font-bold text-green-900">
            🏭 Destination : {destinationManager ? (DESTINATION_LABELS[destinationManager] ?? destinationManager) : 'Non définie'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <label className="text-[11px] font-bold text-gray-700">Reste coupé</label>
            <Input
              disabled={isDone}
              value={resteCoupe}
              onChange={(e) => setResteCoupe(e.target.value)}
              placeholder="Ex: 20 pcs / S:10, M:10"
              className="mt-0.5 !min-h-[42px] w-full bg-white text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-emerald-800">Prêt à la couture</label>
            <Input
              disabled={isDone}
              value={pretCouture}
              onChange={(e) => setPretCouture(e.target.value)}
              placeholder="Ex: 50 pcs"
              className="mt-0.5 !min-h-[42px] w-full bg-white text-xs font-bold"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-orange-800">En cours d&apos;étiquetage</label>
            <Input
              disabled={isDone}
              value={enCoursEtiq}
              onChange={(e) => setEnCoursEtiq(e.target.value)}
              placeholder="Ex: 30 pcs"
              className="mt-0.5 !min-h-[42px] w-full bg-white text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            disabled={isDone}
            value={cestBonQte}
            onChange={(e) => setCestBonQte(e.target.value)}
            placeholder="Quantité partie en production (ex: 40 pcs)"
            className="!min-h-[42px] bg-white text-xs font-bold"
          />
          <Input
            disabled={isDone}
            value={remarque}
            onChange={(e) => setRemarque(e.target.value)}
            placeholder="Remarque étiquetage (optionnel)"
            className="!min-h-[42px] bg-white text-xs"
          />
        </div>
      </div>

      {!isDone && (
        <div className="no-print flex flex-col gap-2 pt-1 sm:flex-row">
          {task.statut === 'a_faire' && (
            <Btn variant="orange" disabled={saving} onClick={() => saveFiche('en_cours')} className="!min-h-[48px] flex-1 text-sm font-bold">
              ▶ Démarrer
            </Btn>
          )}
          <Btn variant="ghost" disabled={saving} onClick={() => saveFiche()} className="!min-h-[48px] text-xs font-bold">
            💾 Enregistrer
          </Btn>
          <Btn variant="green" disabled={saving} onClick={() => saveFiche('termine')} className="!min-h-[48px] flex-1 text-sm font-bold">
            ✔ Terminer Étiquetage
          </Btn>
        </div>
      )}

      {/* Détails secondaires repliés par défaut */}
      <div className="no-print border-t border-gray-100 pt-2">
        <button
          type="button"
          onClick={() => setShowExtras((v) => !v)}
          className="inline-flex min-h-[40px] flex-wrap items-center gap-2 text-xs font-semibold text-gray-600 hover:text-ink"
        >
          <span>{showExtras ? '▾ Masquer photos, notes & détails commande' : '▸ Voir photos, notes & détails commande'}</span>
          {hasInstructions && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">📝 Consignes</span>
          )}
          {mergedImgs.length > 0 && (
            <span className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-700">🖼 {mergedImgs.length}</span>
          )}
          {coupeLignes.length > 0 && (
            <span className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">✂ Détail coupe</span>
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
              typeMarquage={ex.type_marquage || ''}
              emplacements={ex.emplacements || ''}
              dateMax={ex.date_max || ''}
              modele={modele}
              tailles={d?.tailles}
              images={mergedImgs}
            />

            {cmdLignes.length > 0 && (
              <div className="flex flex-col gap-1.5 rounded-lg border border-gray-200 bg-surface p-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-ink">📋 Contenu commande &amp; avancement Coupe</span>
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

            {coupeLignes.length > 0 && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-2.5 text-xs">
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
    </div>
  );
}

/** Carte compacte pour les fiches Étiquetage non démarrées ou terminées. */
function CompactEtiquetageRow({
  task,
  userId,
  cmdLignes,
  cmdTasks,
  cmdImages,
  showPlannedDate = false,
}: {
  task: TacheJour;
  userId: string;
  cmdLignes: { id: string; taille: string; couleur: string; quantite: number; modeles?: { nom: string } }[];
  cmdTasks: Pick<TacheJour, 'id' | 'role_cible' | 'statut' | 'modele' | 'tache_details'>[];
  cmdImages?: TaskImage[];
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
  const sizes = formatTailles(d?.tailles);
  const destinationManager = ex.etiquetage_destination ?? '';
  const operateurManager = ex.etiquetage_operateur ?? '';
  const isDone = task.statut === 'termine';

  async function quickStart() {
    setStarting(true);
    try {
      const patch: Record<string, unknown> = { statut: 'en_cours' };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, 'Étiquetage : démarré');
      toast('Étiquetage démarré ▶ Fiche ouverte en haut', 'ok');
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
        <FicheEtiquetageCard
          task={task}
          userId={userId}
          cmdLignes={cmdLignes}
          cmdTasks={cmdTasks}
          cmdImages={cmdImages}
        />
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl border bg-white p-4 shadow-sm ${
        task.priorite === 'haute' && !isDone ? 'border-l-4 border-brand' : 'border-gray-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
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
          {operateurManager && (
            <span className="rounded-md bg-brand/10 px-2 py-0.5 text-xs font-bold text-brand">
              👤 {operateurManager}
            </span>
          )}
          {destinationManager && (
            <span className="rounded-md bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">
              → {DESTINATION_LABELS[destinationManager] ?? destinationManager}
            </span>
          )}
          {showPlannedDate && (
            <span className="rounded-md bg-red-50 px-2 py-0.5 text-xs font-bold text-brand">
              {formatDate(getTaskPlannedDate(task))}
            </span>
          )}
        </div>
        <span className={`rounded-md border px-2 py-0.5 text-xs font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
          {STATUT_JOUR_LABELS[task.statut]}
        </span>
      </div>

      <h3 className="mt-2 font-serif text-base font-bold leading-snug text-ink sm:text-lg">
        {task.titre}
      </h3>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-700 sm:text-sm">
        {client && <span><span className="text-gray-500">Client :</span> <strong>{client}</strong></span>}
        {sizes && <span><span className="text-gray-500">Tailles :</span> <strong>{sizes}</strong></span>}
        {ex.coupe_total && (
          <span className="rounded bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-900">
            ✂ {ex.coupe_total} pcs
          </span>
        )}
        {ex.date_max && (
          <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">
            📅 {ex.date_max}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {!isDone ? (
          <Btn
            variant="orange"
            disabled={starting}
            onClick={quickStart}
            className="!min-h-[46px] w-full text-sm font-bold sm:w-auto sm:min-w-[180px]"
          >
            {starting ? '…' : '▶ Démarrer'}
          </Btn>
        ) : (
          <span className="text-xs font-semibold text-green-700">
            ✔ Terminée {task.finished_at ? `(${formatDateTime(task.finished_at)})` : ''}
          </span>
        )}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-gray-200 px-3 text-xs font-semibold text-gray-700 hover:bg-gray-50 hover:text-ink"
        >
          📋 Ouvrir la fiche
        </button>
      </div>
    </div>
  );
}

export default function Etiquetage() {
  const { session } = useAuth();
  const [tab, setTab] = useState<'fiches' | 'semi_fini'>('fiches');
  const [searchCmd, setSearchCmd] = useState('');
  const [operateurFilter, setOperateurFilter] = useState<string>('all');
  const [retardOpen, setRetardOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);

  const dp = useDateOrPeriodState();
  const { data: roleTasks = [], isLoading } = useTachesRoleJourOuPeriode('etiquetage', dp.mode, dp.date, dp.dateFrom, dp.dateTo);

  const etiqTasks = useMemo(() => {
    return roleTasks.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      if (operateurFilter !== 'all' && (ex.etiquetage_operateur ?? '') !== operateurFilter) {
        return false;
      }
      if (!searchCmd.trim()) return true;
      return matchesOrderSearch(searchCmd, [
        t.titre,
        t.modele,
        ex.commande_ref,
        t.commandes?.reference,
        ex.client_nom,
        t.commandes?.clients?.nom,
        ex.etiquetage_operateur,
        ex.etiquetage_destination ? (DESTINATION_LABELS[ex.etiquetage_destination] ?? ex.etiquetage_destination) : '',
      ]);
    });
  }, [roleTasks, operateurFilter, searchCmd]);

  const today = todayDateStr();
  const grouped = useMemo(
    () =>
      groupMatelassageTasks(etiqTasks, {
        mode: dp.mode,
        date: dp.date,
        dateFrom: dp.dateFrom,
        dateTo: dp.dateTo,
        today,
      }),
    [etiqTasks, dp.mode, dp.date, dp.dateFrom, dp.dateTo, today],
  );

  const visibleTasks = useMemo(
    () => [...grouped.enCours, ...grouped.aFaireAujourdhui, ...grouped.enRetard, ...grouped.terminees],
    [grouped],
  );
  const cmdIds = [...new Set(visibleTasks.map((t) => t.commande_id).filter(Boolean) as string[])];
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
        Étiquetage &amp; Semi-fini
      </PageTitle>

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'fiches', label: `Fiches Étiquetage (${visibleTasks.length})` },
          { v: 'semi_fini', label: `Stock Semi-fini (${sfCount})` },
        ]}
      />

      {tab === 'fiches' ? (
        <>
          {/* Recherche + Filtre opérateur */}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              placeholder="Rechercher N° commande, client, article, chaîne…"
              value={searchCmd}
              onChange={(e) => setSearchCmd(e.target.value)}
              className="!min-h-[42px] min-w-[200px] flex-1 text-sm"
            />
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setOperateurFilter('all')}
                className={`min-h-[38px] rounded-lg border px-3 text-xs font-bold ${
                  operateurFilter === 'all' ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink'
                }`}
              >
                Tous
              </button>
              {OPERATEURS_ETIQUETAGE.map((op) => (
                <button
                  key={op}
                  type="button"
                  onClick={() => setOperateurFilter(op)}
                  className={`min-h-[38px] rounded-lg border px-3 text-xs font-bold ${
                    operateurFilter === op ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                  }`}
                >
                  👤 {op}
                </button>
              ))}
            </div>
          </div>

          {isLoading ? (
            <Spinner />
          ) : (
            <div className="flex flex-col gap-5">
              {/* 1. EN COURS : Fiche directement ouverte */}
              <section
                aria-label="En cours"
                className="rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3 sm:p-4"
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="font-serif text-lg font-extrabold text-orange-950">
                    ▶ En cours
                  </h2>
                  <span className="rounded-full bg-orange-600 px-3 py-0.5 text-sm font-extrabold text-white">
                    {grouped.enCours.length}
                  </span>
                </div>
                {grouped.enCours.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-orange-300 bg-white/80 px-4 py-3 text-sm text-orange-900">
                    Aucune fiche d&apos;étiquetage en cours. Appuyez sur <strong>▶ Démarrer</strong> ci-dessous.
                  </p>
                ) : (
                  <div className="flex flex-col gap-4">
                    {grouped.enCours.map((t) => (
                      <FicheEtiquetageCard
                        key={t.id}
                        task={t}
                        userId={session?.user.id ?? ''}
                        cmdLignes={t.commande_id ? cmdLignesAll.filter((l) => l.commande_id === t.commande_id) : []}
                        cmdTasks={t.commande_id ? cmdTasksAll.filter((ct) => ct.commande_id === t.commande_id) : []}
                        cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                        highlightActive
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* 2. À FAIRE AUJOURD'HUI : cartes compactes */}
              <section aria-label={todoTitle} className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-serif text-lg font-extrabold text-ink">{todoTitle}</h2>
                  <span className="rounded-full bg-ink px-3 py-0.5 text-sm font-extrabold text-white">
                    {grouped.aFaireAujourdhui.length}
                  </span>
                </div>
                {grouped.aFaireAujourdhui.length === 0 ? (
                  <Empty text="Aucune fiche Étiquetage à faire pour cette date." />
                ) : (
                  <div className="flex flex-col gap-3">
                    {grouped.aFaireAujourdhui.map((t) => (
                      <CompactEtiquetageRow
                        key={t.id}
                        task={t}
                        userId={session?.user.id ?? ''}
                        cmdLignes={t.commande_id ? cmdLignesAll.filter((l) => l.commande_id === t.commande_id) : []}
                        cmdTasks={t.commande_id ? cmdTasksAll.filter((ct) => ct.commande_id === t.commande_id) : []}
                        cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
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
                      <p className="text-sm text-gray-500">Aucune fiche en retard.</p>
                    ) : (
                      grouped.enRetard.map((t) => (
                        <CompactEtiquetageRow
                          key={t.id}
                          task={t}
                          userId={session?.user.id ?? ''}
                          cmdLignes={t.commande_id ? cmdLignesAll.filter((l) => l.commande_id === t.commande_id) : []}
                          cmdTasks={t.commande_id ? cmdTasksAll.filter((ct) => ct.commande_id === t.commande_id) : []}
                          cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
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
                      <p className="text-sm text-gray-500">Aucune fiche terminée.</p>
                    ) : (
                      grouped.terminees.map((t) => (
                        <CompactEtiquetageRow
                          key={t.id}
                          task={t}
                          userId={session?.user.id ?? ''}
                          cmdLignes={t.commande_id ? cmdLignesAll.filter((l) => l.commande_id === t.commande_id) : []}
                          cmdTasks={t.commande_id ? cmdTasksAll.filter((ct) => ct.commande_id === t.commande_id) : []}
                          cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                        />
                      ))
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      ) : (
        <SemiFiniPanel embedded />
      )}
    </div>
  );
}
