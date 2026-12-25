import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { insertRow, updateRow, usePatched } from '../lib/offline';
import {
  formatTailles, mergeTaskAndCommandeImages, parsePltFiles, requiresCompteRendu,
  useCommandeImages, useTachesJourOuPeriode,
} from '../lib/planJour';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import {
  DESTINATION_LABELS, RAISONS_BLOCAGE, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS,
} from '../lib/constants';
import { formatTaskDuration } from '../lib/format';
import type { StatutTacheJour, TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ImageLightbox, ImageThumbs, uploadToTaskImages } from '../components/ImagePicker';
import { HighlightedNotesBlock, LastUpdateBadge } from '../components/CommandeNotesAndUpdate';
import { MatelassageMaJournee } from '../components/MatelassageMaJournee';
import { useToast } from '../components/Toast';

function TaskCard({ rawTask, userId, cmdImages, onOpenCr }: {
  rawTask: TacheJour;
  userId: string;
  cmdImages?: TaskImage[];
  onOpenCr: (task: TacheJour, targetStatut: StatutTacheJour) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const task = usePatched('taches_jour', rawTask);
  const [busy, setBusy] = useState(false);
  const [showDetails, setShowDetails] = useState(true);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);

  const d = task.tache_details;
  const ex = d?.extras ?? {};
  const mergedImgs = mergeTaskAndCommandeImages(task.task_images, cmdImages);
  const isDone = task.statut === 'termine';
  const isBlocked = task.statut === 'bloque' || task.statut === 'non_fait';

  const isStockRole = task.role_cible === 'responsable_stock';
  const nbPlisVal = d?.nb_plis ?? ((ex.nb_plis_trace ?? '').trim() !== '' ? Number(ex.nb_plis_trace) : null);

  // Résumé court (max 4 infos clés, adapté au rôle)
  const keyFacts = isStockRole
    ? [
        d?.quantite_prevue ? `${d.quantite_prevue} pcs` : null,
        ex.client_nom || task.commandes?.clients?.nom || null,
        ex.commande_ref || task.commandes?.reference || null,
        ex.etiquetage_destination ? (DESTINATION_LABELS[ex.etiquetage_destination] ?? ex.etiquetage_destination) : null,
      ].filter(Boolean).join(' · ')
    : [
        d?.quantite_prevue ? `${d.quantite_prevue} pcs` : null,
        d?.tissu_ref ? `${d.tissu_ref}${d.tissu_couleur ? ` ${d.tissu_couleur}` : ''}` : null,
        d?.laize_cm != null ? `Laise ${d.laize_cm} cm` : null,
        nbPlisVal != null && !isNaN(nbPlisVal) ? `${nbPlisVal} plis` : null,
      ].filter(Boolean).join(' · ');

  const hasMoreDetails = isStockRole
    ? Boolean(
        task.instructions ||
        d?.tailles?.length ||
        ex.consignes_transfert ||
        ex.etiquetage_destination ||
        (mergedImgs.length ?? 0) > 1,
      )
    : Boolean(
        task.instructions ||
        task.origine_note ||
        (nbPlisVal != null && !isNaN(nbPlisVal)) ||
        d?.fournisseur ||
        d?.lot ||
        d?.tissu_dispo_m != null ||
        d?.tailles?.length ||
        ex.fichier_trace_url ||
        parsePltFiles(ex).length > 0 ||
        (mergedImgs.length ?? 0) > 1,
      );

  async function setStatus(next: StatutTacheJour) {
    setBusy(true);
    try {
      const patch: Record<string, unknown> = { statut: next };
      if (!task.assigne_a) patch.assigne_a = userId;
      const { queued } = await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(queued ? 'Enregistré hors ligne' : STATUT_JOUR_LABELS[next], queued ? 'info' : 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={`flex flex-col gap-3 ${isBlocked ? 'border-l-4 border-brand' : task.origine === 'automatique' && !isDone ? 'border-l-4 border-blue-500' : ''}`}>
      {/* Ligne principale : Photo + Titre + Statut */}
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
      <div className="flex items-start gap-3">
        {mergedImgs[0] && (
          <button type="button" onClick={() => setZoomUrl(mergedImgs[0].url)} className="shrink-0">
            <img src={mergedImgs[0].url} alt={task.titre} loading="lazy" referrerPolicy="no-referrer" className="h-14 w-14 rounded border bg-white object-cover" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-semibold text-ink">{task.titre}</h3>
            <span className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
          </div>
          {/* Badges clés toujours visibles (N° commande, client, délai, quantité, couleur) */}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            {(ex.commande_ref || task.commandes?.reference) && (
              <span className="rounded bg-ink px-2 py-0.5 font-mono font-bold text-white">
                {ex.commande_ref || task.commandes?.reference}
              </span>
            )}
            {(ex.client_nom || task.commandes?.clients?.nom) && (
              <span className="rounded bg-surface px-2 py-0.5 font-semibold text-ink">
                👤 {ex.client_nom || task.commandes?.clients?.nom}
                {ex.client_tel ? ` · ${ex.client_tel}` : ''}
              </span>
            )}
            {ex.date_max && (
              <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
                ⚡ {ex.date_max}
              </span>
            )}
          </div>
          {keyFacts && <p className="mt-1 text-xs font-medium text-gray-700">{keyFacts}</p>}
          {!!d?.tailles?.length && (
            <p className="mt-0.5 text-xs text-ink">
              📏 Tailles : <strong>{formatTailles(d.tailles)}</strong>
            </p>
          )}
          {(ex.type_marquage || ex.emplacements) && (
            <p className="mt-0.5 text-[11px] font-semibold text-brand">
              {ex.type_marquage ? `🧵 ${ex.type_marquage}` : ''}
              {ex.type_marquage && ex.emplacements ? ' · ' : ''}
              {ex.emplacements ? `📍 ${ex.emplacements}` : ''}
            </p>
          )}
          {task.started_at && (
            <p className="mt-0.5 text-[11px] font-semibold text-gray-600">
              ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
            </p>
          )}
          {task.origine === 'automatique' && (
            <p className="mt-0.5 text-[11px] font-semibold text-blue-700">⚡ {task.origine_note || 'Automatique'}</p>
          )}
        </div>
      </div>

      {/* Détails & instructions repliables */}
      {hasMoreDetails && (
        <div>
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="text-xs font-semibold text-gray-500 hover:text-ink"
          >
            {showDetails ? '▾ Masquer les détails' : '▸ Voir détails & instructions'}
          </button>

          {showDetails && (
            <div className="mt-2 flex flex-col gap-2 rounded bg-surface p-2.5 text-xs text-gray-700">
              {task.instructions && <p className="font-medium text-ink">{task.instructions}</p>}
              {isStockRole ? (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-gray-600">
                  {!!d?.tailles?.length && <span>Tailles : <strong>{formatTailles(d.tailles)}</strong></span>}
                  {ex.etiquetage_destination && (
                    <span>Destination : <strong>{DESTINATION_LABELS[ex.etiquetage_destination] ?? ex.etiquetage_destination}</strong></span>
                  )}
                  {ex.consignes_transfert && <span>Consignes livraison : <strong>{ex.consignes_transfert}</strong></span>}
                  <Link to="/a-expedier" className="font-semibold text-brand underline">
                    🚚 Ouvrir À expédier / Bon de livraison →
                  </Link>
                </div>
              ) : (
                <>
                  {d && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-gray-600">
                      {nbPlisVal != null && !isNaN(nbPlisVal) && <span>Plis : <strong>{nbPlisVal}</strong></span>}
                      {d.fournisseur && <span>Fournisseur : <strong>{d.fournisseur}</strong></span>}
                      {d.tissu_dispo_m != null && <span>Dispo : <strong>{d.tissu_dispo_m} m</strong></span>}
                      {d.longueur_matelas != null && <span>Matelas : <strong>{d.longueur_matelas} m</strong></span>}
                      {d.lot && <span>Lot : <strong>{d.lot}</strong></span>}
                      {!!d.tailles?.length && <span>Tailles : <strong>{formatTailles(d.tailles)}</strong></span>}
                    </div>
                  )}
                  {parsePltFiles(ex).map((pf) => (
                    <a key={pf.url} href={pf.url} target="_blank" rel="noreferrer" download={pf.nom || undefined} className="font-semibold text-blue-700 underline">
                      📎 {pf.nom || 'Télécharger le fichier .plt (Modéliste)'}
                    </a>
                  ))}
                  {ex.fichier_trace_url && (
                    <a href={ex.fichier_trace_url} target="_blank" rel="noreferrer" download={ex.fichier_trace_nom || undefined} className="font-semibold text-brand underline">
                      📎 {ex.fichier_trace_nom || 'Ouvrir le fichier de tracé'}
                    </a>
                  )}
                </>
              )}
              {mergedImgs.length > 1 && (
                <ImageThumbs images={mergedImgs.map((i) => ({ source: i.source, url: i.url, titre: i.titre, produit_url: i.produit_url }))} />
              )}
            </div>
          )}
        </div>
      )}

      {/* Actions (2 gros boutons max) */}
      {!isDone ? (
        <div className="flex gap-2">
          {task.statut === 'a_faire' ? (
            <Btn variant="orange" disabled={busy} onClick={() => setStatus('en_cours')} className="flex-1">
              ▶ Démarrer
            </Btn>
          ) : task.role_cible === 'coupe' ? (
            <Link
              to="/etape/coupe"
              className="flex min-h-[48px] flex-1 items-center justify-center rounded bg-green-600 px-4 text-center text-sm font-semibold text-white hover:bg-green-700"
            >
              ✂ Saisir tailles & qtés coupées
            </Link>
          ) : (
            <Btn variant="green" disabled={busy} onClick={() => onOpenCr(task, 'termine')} className="flex-1">
              ✔ Terminer
            </Btn>
          )}
          <Btn variant="danger" disabled={busy} onClick={() => onOpenCr(task, 'bloque')} className="px-3 text-xs">
            ⚠ Problème
          </Btn>
        </div>
      ) : (
        <div className="flex items-center justify-between text-xs text-green-700">
          <span className="font-semibold">✔ Terminée</span>
          <button type="button" onClick={() => onOpenCr(task, 'termine')} className="underline">
            + Note
          </button>
        </div>
      )}

      {zoomUrl && <ImageLightbox url={zoomUrl} titre={task.titre} onClose={() => setZoomUrl(null)} />}
    </Card>
  );
}

export default function MaJournee() {
  const { session, profile, hasRole, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const dp = useDateOrPeriodState();
  const compactWorkshopRole: 'matelassage' | 'traceur' | 'responsable_impression' | null =
    profile?.role === 'matelassage'
      ? 'matelassage'
      : profile?.role === 'traceur'
        ? 'traceur'
        : profile?.role === 'responsable_impression'
          ? 'responsable_impression'
          : null;
  const { data: allTasks = [], isLoading } = useTachesJourOuPeriode(dp.mode, dp.date, dp.dateFrom, dp.dateTo);

  const [crModal, setCrModal] = useState<{ task: TacheJour; targetStatut: StatutTacheJour } | null>(null);
  const [crStatut, setCrStatut] = useState<StatutTacheJour>('termine');
  const [qteFaite, setQteFaite] = useState('');
  const [nbPlisInput, setNbPlisInput] = useState('');
  const [probleme, setProbleme] = useState('');
  const [commentaire, setCommentaire] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [savingCr, setSavingCr] = useState(false);
  const [searchCmd, setSearchCmd] = useState('');
  const [showDoneTasks, setShowDoneTasks] = useState(false);

  const uid = session?.user.id ?? '';
  const myTasks = useMemo(() => {
    if (!profile) return [];
    const base = hasAnyRole(['admin', 'responsable'])
      ? allTasks
      : allTasks.filter((t) => t.assigne_a === uid || (!t.assigne_a && t.role_cible !== 'modeliste' && hasRole(t.role_cible)));
    const q = searchCmd.trim().toLowerCase();
    if (!q) return base;
    return base.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      const hay = `${t.titre} ${t.modele} ${ex.commande_ref ?? ''} ${t.commandes?.reference ?? ''} ${ex.client_nom ?? ''} ${t.commandes?.clients?.nom ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allTasks, profile, uid, hasRole, hasAnyRole, searchCmd]);

  const myCmdIds = useMemo(
    () => myTasks.map((t) => t.commande_id).filter(Boolean) as string[],
    [myTasks],
  );
  const { data: imagesByCmd } = useCommandeImages(myCmdIds);

  const activeTasks = useMemo(() => myTasks.filter((t) => t.statut !== 'termine'), [myTasks]);
  const doneTasks = useMemo(() => myTasks.filter((t) => t.statut === 'termine'), [myTasks]);
  const displayedTasks = showDoneTasks ? doneTasks : activeTasks;

  const doneCount = doneTasks.length;
  const pct = myTasks.length ? Math.round((doneCount / myTasks.length) * 100) : 0;

  function openCr(task: TacheJour, targetStatut: StatutTacheJour) {
    setCrModal({ task, targetStatut });
    setCrStatut(targetStatut);
    setQteFaite(task.tache_details?.quantite_prevue ? String(task.tache_details.quantite_prevue) : '');
    setNbPlisInput(task.tache_details?.nb_plis != null ? String(task.tache_details.nb_plis) : '');
    setProbleme(targetStatut === 'bloque' ? RAISONS_BLOCAGE[0] : '');
    setCommentaire('');
    setPhotoUrl('');
  }

  async function handleCrPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const url = await uploadToTaskImages(file, 'comptes-rendus');
      setPhotoUrl(url);
      toast('Photo ajoutée', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur photo', 'err');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  }

  async function submitCr(e: React.FormEvent) {
    e.preventDefault();
    if (!crModal) return;
    const { task } = crModal;
    const prevue = task.tache_details?.quantite_prevue ?? 0;
    const faiteNum = qteFaite !== '' ? parseInt(qteFaite, 10) : null;
    const check = requiresCompteRendu(crStatut, prevue, faiteNum);

    if ((crStatut === 'bloque' || crStatut === 'non_fait') && !probleme.trim() && !commentaire.trim()) {
      return toast('Indiquez la raison', 'err');
    }
    if (check.required && crStatut === 'termine' && !commentaire.trim() && !probleme.trim()) {
      return toast('Quantité différente : ajoutez un court commentaire', 'err');
    }

    setSavingCr(true);
    try {
      if (task.role_cible === 'matelassage' && nbPlisInput !== '') {
        const plis = Math.max(0, parseInt(nbPlisInput, 10) || 0);
        if (navigator.onLine) {
          await supabase.from('tache_details').upsert({ tache_id: task.id, nb_plis: plis }, { onConflict: 'tache_id' });
        }
      }

      if (faiteNum !== null || commentaire.trim() || probleme.trim() || photoUrl) {
        await insertRow('comptes_rendus', {
          tache_id: task.id,
          quantite_faite: faiteNum,
          commentaire: commentaire.trim(),
          probleme: probleme.trim(),
          photo_url: photoUrl || null,
          created_by: uid,
        });
      }

      const patch: Record<string, unknown> = { statut: crStatut };
      if (!task.assigne_a) patch.assigne_a = uid;
      const { queued } = await updateRow('taches_jour', task.id, patch);

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(queued ? 'Enregistré hors ligne' : crStatut === 'termine' ? 'Tâche terminée ✔' : 'Signalement envoyé', queued ? 'info' : 'ok');
      setCrModal(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur', 'err');
    } finally {
      setSavingCr(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {compactWorkshopRole ? (
        <MatelassageMaJournee
          userId={uid}
          role={compactWorkshopRole}
          dp={dp}
          searchCmd={searchCmd}
          onSearchChange={setSearchCmd}
          onOpenCr={openCr}
        />
      ) : (
        <>
          <PageTitle
            right={
              <div className="flex flex-wrap items-center gap-2">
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
                <span className="text-sm font-bold text-brand">{doneCount}/{myTasks.length}</span>
              </div>
            }
          >
            Ma journée
          </PageTitle>

          {/* Barre de progression épurée */}
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-200">
            <div className="h-full rounded-full bg-green-600 transition-all" style={{ width: `${pct}%` }} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              placeholder="Rechercher par N° commande (ex: CMD-…), client, article…"
              value={searchCmd}
              onChange={(e) => setSearchCmd(e.target.value)}
              className="!min-h-[40px] min-w-[200px] flex-1 text-xs"
            />
            <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => setShowDoneTasks(false)}
                className={`min-h-[34px] rounded-md px-3 transition-colors ${
                  !showDoneTasks ? 'bg-ink text-white shadow-sm' : 'text-gray-600 hover:text-ink'
                }`}
              >
                Actives ({activeTasks.length})
              </button>
              <button
                type="button"
                onClick={() => setShowDoneTasks(true)}
                className={`min-h-[34px] rounded-md px-3 transition-colors ${
                  showDoneTasks ? 'bg-emerald-600 text-white shadow-sm' : 'text-emerald-800 hover:text-emerald-950'
                }`}
              >
                📁 Terminées ({doneTasks.length})
              </button>
            </div>
          </div>

          {isLoading ? (
            <Spinner />
          ) : !displayedTasks.length ? (
            <Empty
              text={
                showDoneTasks
                  ? 'Aucune tâche terminée sur cette période.'
                  : doneTasks.length > 0
                    ? 'Toutes vos tâches sont terminées ✔ — retrouvez-les dans « 📁 Terminées ».'
                    : "Aucune tâche prévue aujourd'hui."
              }
            />
          ) : (
            <div className="flex flex-col gap-3">
              {displayedTasks.map((t) => (
                <TaskCard
                  key={t.id}
                  rawTask={t}
                  userId={uid}
                  cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
                  onOpenCr={openCr}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* Modal Compte rendu */}
      {crModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center" onClick={() => setCrModal(null)}>
          <div className="w-full max-w-md rounded-lg bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-serif text-lg font-bold text-ink">
              {crStatut === 'termine' ? 'Terminer la tâche' : 'Signaler un problème'}
            </h2>
            <p className="mb-3 truncate text-xs text-gray-500">{crModal.task.titre}</p>

            <form className="flex flex-col gap-3" onSubmit={submitCr}>
              {crModal.targetStatut !== 'termine' && (
                <div className="flex gap-2">
                  <button type="button" onClick={() => setCrStatut('bloque')} className={`min-h-[42px] flex-1 rounded border text-sm font-semibold ${crStatut === 'bloque' ? 'border-brand bg-brand text-white' : 'border-gray-300'}`}>Bloqué</button>
                  <button type="button" onClick={() => setCrStatut('non_fait')} className={`min-h-[42px] flex-1 rounded border text-sm font-semibold ${crStatut === 'non_fait' ? 'border-brand bg-brand text-white' : 'border-gray-300'}`}>Non fait</button>
                </div>
              )}

              {crStatut === 'termine' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs text-gray-600">Qté faite (prévue {crModal.task.tache_details?.quantite_prevue ?? 0})</label>
                    <Input type="number" min={0} value={qteFaite} onChange={(e) => setQteFaite(e.target.value)} className="w-full" />
                  </div>
                  {crModal.task.role_cible === 'matelassage' && (
                    <div>
                      <label className="mb-1 block text-xs text-gray-600">Nb plis</label>
                      <Input type="number" min={0} value={nbPlisInput} onChange={(e) => setNbPlisInput(e.target.value)} className="w-full" />
                    </div>
                  )}
                </div>
              )}

              {(crStatut === 'bloque' || crStatut === 'non_fait') && (
                <div className="flex flex-wrap gap-1.5">
                  {RAISONS_BLOCAGE.map((r) => (
                    <button key={r} type="button" onClick={() => setProbleme(r)} className={`rounded border px-2.5 py-1.5 text-xs font-semibold ${probleme === r ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white text-ink'}`}>
                      {r}
                    </button>
                  ))}
                </div>
              )}

              <textarea
                rows={2}
                placeholder="Commentaire (optionnel)…"
                value={commentaire}
                onChange={(e) => setCommentaire(e.target.value)}
                className="rounded border border-gray-300 p-2.5 text-sm"
              />

              <label className="flex min-h-[44px] cursor-pointer items-center justify-center rounded border border-dashed border-gray-300 px-3 text-xs font-semibold text-gray-600 hover:border-brand">
                <span>{uploadingPhoto ? 'Envoi…' : photoUrl ? '✔ Photo jointe' : '📸 Ajouter une photo'}</span>
                <input type="file" accept="image/*" capture="environment" className="hidden" disabled={uploadingPhoto} onChange={handleCrPhoto} />
              </label>

              <div className="flex gap-2">
                <Btn type="button" variant="ghost" onClick={() => setCrModal(null)} className="flex-1">Annuler</Btn>
                <Btn type="submit" variant={crStatut === 'termine' ? 'green' : 'primary'} disabled={savingCr} className="flex-1">
                  {savingCr ? '…' : 'Valider'}
                </Btn>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
