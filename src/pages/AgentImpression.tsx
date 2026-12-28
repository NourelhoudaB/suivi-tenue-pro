import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatTailles, useCommandeImages } from '../lib/planJour';
import { PRESSE_ROLES, ROLE_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatTaskDuration, matchesOrderSearch } from '../lib/format';
import { getTaskDeliveryDate, getTaskOriginBadge, sortImpressionTasks } from '../lib/impressionSort';
import type { CommandeAlerteChangement, ConceptionLogo, PresseRole, TacheJour, TaskImage } from '../lib/types';
import { Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ClearArticleImages } from '../components/ImagePicker';
import { HighlightedNotesBlock, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { TaskConceptionsLogo, useConceptionsLogoByDestination } from '../components/ConceptionsLogoBlock';
import { CommandeClientPaletteBadge } from '../components/ClientPaletteBlock';
import { PersoExecutionPanel } from '../components/PersoExecutionPanel';
import { PresseLoadPicker } from '../components/PresseLoadPicker';
import { CommandeAlertesChangementBlock, useAlertesChangementMap } from '../components/CommandeAlertesChangementBlock';
import { useToast } from '../components/Toast';

function resolveTaskPresse(task: TacheJour): PresseRole | '' {
  if (PRESSE_ROLES.includes(task.presse_assignee as PresseRole)) return task.presse_assignee as PresseRole;
  if (PRESSE_ROLES.includes(task.role_cible as PresseRole)) return task.role_cible as PresseRole;
  return '';
}

function PresseTaskCard({
  task,
  userId,
  userName,
  canAssignPresse,
  conceptions,
  alertesChangement,
  cmdImages,
}: {
  task: TacheJour;
  userId: string;
  userName: string;
  canAssignPresse: boolean;
  conceptions: ConceptionLogo[];
  alertesChangement?: CommandeAlerteChangement[];
  cmdImages?: TaskImage[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const sizes = formatTailles(d?.tailles);
  const qte = d?.quantite_prevue ?? (d?.tailles ?? []).reduce((s, t) => s + (Number(t.quantite) || 0), 0);
  const assignedPresse = resolveTaskPresse(task);

  const [reassigning, setReassigning] = useState(false);
  const [showPressePicker, setShowPressePicker] = useState(false);
  const [draftPresse, setDraftPresse] = useState<PresseRole | ''>(assignedPresse);
  const [showMore, setShowMore] = useState(false);
  const [showPhotos, setShowPhotos] = useState(false);
  const [logosRecusInput, setLogosRecusInput] = useState(
    ex.dtf_logos_recus_presse || ex.dtf_logos_sortis_qte || (qte > 0 ? String(qte) : ''),
  );
  const [savingLogosRecus, setSavingLogosRecus] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    setDraftPresse(assignedPresse);
  }, [assignedPresse]);

  const isRunning = task.statut === 'en_cours';
  const isDone = task.statut === 'termine';
  const canReassign = canAssignPresse && task.statut !== 'termine';
  const originBadge = getTaskOriginBadge(task);
  const deliveryDate = getTaskDeliveryDate(task);
  const logoValide = ex.dtf_validation_logo === '1';
  const logosSortis = ex.dtf_lancement_logo === '1';
  const blockStartReason =
    task.statut === 'a_faire' && (!logoValide || !logosSortis)
      ? !logoValide
        ? 'Démarrage bloqué : en attente de la validation du test logo (Resp. Impression / Machine DTF).'
        : 'Démarrage bloqué : en attente de la sortie des logos par le Responsable Machine DTF.'
      : null;
  const alertCount = alertesChangement?.length ?? 0;
  const titleAlreadyHasClient = Boolean(client && task.titre.toLowerCase().includes(client.toLowerCase()));

  useEffect(() => {
    if (!isRunning) return;
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, [isRunning]);

  const imgs = useMemo(() => {
    const seen = new Set<string>();
    const out: { source: TaskImage['source']; url: string; titre: string; produit_url: string | null }[] = [];
    for (const im of [...(task.task_images ?? []), ...(cmdImages ?? [])]) {
      if (!im?.url || seen.has(im.url)) continue;
      seen.add(im.url);
      out.push({ source: im.source, url: im.url, titre: im.titre || task.titre, produit_url: im.produit_url });
    }
    return out;
  }, [task.task_images, cmdImages, task.titre]);

  async function handleAssignPresse(nextPresse: PresseRole) {
    setReassigning(true);
    try {
      const { error } = await supabase
        .from('taches_jour')
        .update({
          role_cible: nextPresse,
          presse_assignee: nextPresse,
        })
        .eq('id', task.id);
      if (error) throw error;
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commande_alertes_changement'] });
      await recordLastUpdate(task.commande_id, task.id, `Responsable Impression : tâche DTF affectée à ${ROLE_LABELS[nextPresse]}`);
      toast(`Tâche dispatchée vers ${ROLE_LABELS[nextPresse]} ✔`, 'ok');
      setShowPressePicker(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur affectation presse', 'err');
    } finally {
      setReassigning(false);
    }
  }

  async function handleSaveLogosRecus() {
    const qtyVal = parseInt(logosRecusInput, 10);
    if (!Number.isFinite(qtyVal) || qtyVal < 0) {
      toast('Indiquez une quantité valide de logos reçus', 'err');
      return;
    }
    setSavingLogosRecus(true);
    try {
      const { error } = await supabase.from('tache_details').upsert(
        {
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
          extras: {
            ...ex,
            dtf_logos_recus_presse: String(qtyVal),
            dtf_logos_recus_at: new Date().toISOString(),
            dtf_logos_recus_by: userName || (assignedPresse ? ROLE_LABELS[assignedPresse] : 'Presse'),
          },
        },
        { onConflict: 'tache_id' },
      );
      if (error) throw new Error(error.message);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(
        task.commande_id,
        task.id,
        `${assignedPresse ? ROLE_LABELS[assignedPresse] : 'Presse'} : ${qtyVal} logo(s) DTF reçu(s)`,
      );
      toast(`🎟 ${qtyVal} logo(s) DTF reçu(s) enregistré(s) ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur enregistrement logos reçus', 'err');
    } finally {
      setSavingLogosRecus(false);
    }
  }

  async function handleUnassignPresse() {
    if (!assignedPresse) return;
    if (!window.confirm(`Retirer cette tâche de ${ROLE_LABELS[assignedPresse]} et annuler le dispatch ?`)) {
      return;
    }
    setReassigning(true);
    try {
      const { error } = await supabase
        .from('taches_jour')
        .update({
          role_cible: 'responsable_impression',
          presse_assignee: null,
        })
        .eq('id', task.id);
      if (error) throw error;
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commande_alertes_changement'] });
      await recordLastUpdate(task.commande_id, task.id, `Responsable Impression : retirée de ${ROLE_LABELS[assignedPresse]} (dispatch annulé)`);
      toast(`↩ Tâche retirée de ${ROLE_LABELS[assignedPresse]} ✔`, 'ok');
      setShowPressePicker(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur retrait presse', 'err');
    } finally {
      setReassigning(false);
    }
  }

  const borderCls = isDone
    ? 'border-l-green-600 bg-green-50/20'
    : isRunning
      ? 'border-l-orange-500 border-orange-300'
      : task.priorite === 'haute'
        ? 'border-l-brand'
        : 'border-l-ink';

  return (
    <Card className={`flex flex-col gap-2 border-l-4 p-2.5 ${borderCls}`}>
      {/* En-tête compact (1-2 lignes par défaut ; détails & exécution au clic) */}
      <div className="flex items-center gap-2.5">
        {imgs[0]?.url ? (
          <img
            src={imgs[0].url}
            alt={task.titre}
            className="h-11 w-11 shrink-0 rounded-lg border border-gray-200 bg-surface object-cover"
          />
        ) : (
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-gray-200 bg-surface text-sm text-gray-400">
            🖨
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1">
            {commandeRef && (
              <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                {commandeRef}
              </span>
            )}
            {assignedPresse ? (
              <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-950">
                🖨 {ROLE_LABELS[assignedPresse]}
              </span>
            ) : (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                Presse à choisir
              </span>
            )}
            {task.priorite === 'haute' && !isDone && (
              <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
                Urgent
              </span>
            )}
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${originBadge.className}`}>
              {originBadge.shortLabel}
            </span>
            {deliveryDate && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                📅 {formatDate(deliveryDate)}
              </span>
            )}
            {alertCount > 0 && (
              <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                ⚠ {alertCount}
              </span>
            )}
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
            {task.started_at && (
              <span className="text-[10px] font-bold text-orange-800">
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
            <h3 className="truncate font-serif text-sm font-bold text-ink">{task.titre}</h3>
            {!titleAlreadyHasClient && client && (
              <span className="text-[11px] font-semibold text-gray-600">{client}</span>
            )}
            {qte > 0 && <span className="text-[11px] font-extrabold text-brand">{qte} pcs</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canReassign && (
            <button
              type="button"
              onClick={() => setShowPressePicker((v) => !v)}
              className="min-h-[30px] rounded border border-indigo-300 bg-indigo-50 px-2 text-[11px] font-bold text-indigo-900 hover:bg-indigo-700 hover:text-white"
            >
              {showPressePicker ? '▴' : '🖨 Affecter'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="min-h-[30px] rounded border border-gray-200 bg-surface px-2 text-[11px] font-bold text-ink hover:border-gray-400"
          >
            {showMore ? '▴ Fermer' : '▸ Ouvrir'}
          </button>
        </div>
      </div>

      {/* Affectation / réaffectation volontaire de presse (repliée par défaut) */}
      {canReassign && showPressePicker && (
        <div className="flex flex-col gap-2 rounded-lg border border-indigo-200 bg-indigo-50/40 p-2.5">
          <PresseLoadPicker
            value={draftPresse}
            onChange={setDraftPresse}
            disabled={reassigning}
            label="Choisir la Presse puis confirmer le dispatch :"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {assignedPresse ? (
              <button
                type="button"
                disabled={reassigning}
                onClick={() => void handleUnassignPresse()}
                className="min-h-[34px] rounded-md border border-red-300 bg-white px-2.5 text-xs font-bold text-brand hover:bg-red-50 disabled:opacity-50"
              >
                ↩ Retirer de {ROLE_LABELS[assignedPresse]}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              disabled={reassigning || !draftPresse || draftPresse === assignedPresse}
              onClick={() => draftPresse && void handleAssignPresse(draftPresse)}
              className="min-h-[34px] rounded-md bg-brand px-3 text-xs font-bold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              {reassigning
                ? 'Dispatch…'
                : draftPresse && draftPresse !== assignedPresse
                  ? `📤 Confirmer dispatch (${ROLE_LABELS[draftPresse]})`
                  : 'Choisissez une autre presse'}
            </button>
          </div>
        </div>
      )}

      {/* Alertes de changement (Commerciaux / Graphistes) — visibles dès qu'il y en a */}
      <CommandeAlertesChangementBlock commandeId={task.commande_id} alertes={alertesChangement} compact />

      {/* Détails & Exécution (repliés par défaut, sans redondance) */}
      {showMore && (
        <div className="flex flex-col gap-2 border-t border-gray-100 pt-2">
          {/* 1 seule ligne de synthèse technique (sans doublons) */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface px-2.5 py-1.5 text-[11px] text-gray-700">
            {sizes && <span><strong className="text-ink">Tailles :</strong> {sizes}</span>}
            {ex.type_marquage && (
              <span className="rounded bg-purple-100 px-1.5 py-0.5 font-bold text-purple-900">
                {ex.type_marquage}
              </span>
            )}
            {ex.emplacements && <span className="font-semibold text-brand">📍 {ex.emplacements}</span>}
            <span className="text-gray-400">Planifié le {formatDate(task.date)}</span>
          </div>

          {/* Consigne unique (si présente) */}
          {task.instructions?.trim() && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 px-2.5 py-1.5 text-xs text-amber-950">
              <strong>Note :</strong> {task.instructions}
            </div>
          )}

          {/* Palette de couleurs du client */}
          <CommandeClientPaletteBadge commandeId={task.commande_id} compact />

          {/* Logos Graphiste / Commercial */}
          <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />

          {/* Photos article repliables en miniatures (pour ne pas encombrer) */}
          {imgs.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setShowPhotos((v) => !v)}
                className="text-[11px] font-bold text-gray-600 hover:text-brand"
              >
                {showPhotos ? `▾ Masquer les photos (${imgs.length})` : `▸ Voir les photos article (${imgs.length})`}
              </button>
              {showPhotos && (
                <div className="mt-1.5">
                  <ClearArticleImages images={imgs} title={task.titre} label="Photos article" compact />
                </div>
              )}
            </div>
          )}

          <HighlightedNotesBlock commandeId={task.commande_id} tacheId={task.id} allowAdd={false} collapseLegacy />

          {/* 1. Quantité de logos DTF reçus par la Presse */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/50 px-2.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-bold text-indigo-950">🎟 Logos DTF reçus :</span>
              {ex.dtf_logos_sortis_qte && (
                <span className="text-[11px] text-gray-600">Sortis Machine DTF : <strong>{ex.dtf_logos_sortis_qte}</strong></span>
              )}
              {ex.dtf_logos_recus_presse && (
                <span className="rounded bg-green-100 px-1.5 py-0.5 text-[11px] font-bold text-green-800">
                  ✔ Reçus : {ex.dtf_logos_recus_presse}
                  {ex.dtf_logos_sortis_qte && Number(ex.dtf_logos_recus_presse) !== Number(ex.dtf_logos_sortis_qte)
                    ? ` (Écart ${Number(ex.dtf_logos_recus_presse) - Number(ex.dtf_logos_sortis_qte)})`
                    : ''}
                </span>
              )}
            </div>
            {!isDone && (
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min={0}
                  value={logosRecusInput}
                  onChange={(e) => setLogosRecusInput(e.target.value)}
                  placeholder="Qté logos"
                  className="!min-h-[32px] w-20 bg-white text-center text-xs font-bold"
                />
                <button
                  type="button"
                  disabled={savingLogosRecus}
                  onClick={() => void handleSaveLogosRecus()}
                  className="min-h-[32px] rounded-md bg-indigo-700 px-2.5 text-[11px] font-bold text-white hover:bg-indigo-800 disabled:opacity-50"
                >
                  {savingLogosRecus ? '…' : '✔ Noter logos reçus'}
                </button>
              </div>
            )}
          </div>

          {/* 2. Quantité de pièces à imprimer reçues + Exécution Presse */}
          <div className="flex flex-col gap-1">
            <div className="text-[11px] font-bold uppercase tracking-wide text-gray-600">
              📦 Pièces à imprimer reçues &amp; exécution
            </div>
            <PersoExecutionPanel
            task={task}
            userId={userId}
            userName={userName}
            serviceLabel={assignedPresse ? ROLE_LABELS[assignedPresse] : 'DTF / Presse'}
            etapeReception="presse"
            blockStartReason={blockStartReason}
          />
          </div>
        </div>
      )}
    </Card>
  );
}

export default function AgentImpression() {
  const { session, profile, hasAnyRole } = useAuth();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'a_faire' | 'en_cours' | 'termine' | 'all'>('a_faire');
  const [presseFilter, setPresseFilter] = useState<'all' | PresseRole | 'unassigned' | 'historique'>('all');

  const userPresse: PresseRole | null = PRESSE_ROLES.includes(profile?.role as PresseRole)
    ? (profile?.role as PresseRole)
    : null;
  const isLegacyAgent = profile?.role === 'agent_impression';
  const canAssignPresse = hasAnyRole(['responsable_impression']);
  const canFilterPresses = hasAnyRole(['ordo', 'responsable', 'admin', 'responsable_impression']);

  const { data: rawTasks = [], isLoading } = useQuery({
    queryKey: ['taches_jour', 'presses_queue', userPresse ?? profile?.role ?? 'all'],
    queryFn: async () => {
      let q = supabase
        .from('taches_jour')
        .select('*, tache_details(*), task_images(*), commandes(reference, date_livraison, clients(nom))')
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(180);

      if (userPresse) {
        // Isolation stricte : la tâche apparaît uniquement chez la presse choisie
        q = q.or(`role_cible.eq.${userPresse},presse_assignee.eq.${userPresse}`);
      } else if (isLegacyAgent) {
        q = q.eq('role_cible', 'agent_impression');
      } else {
        q = q.in('role_cible', ['presse_1', 'presse_2', 'presse_3', 'responsable_impression', 'agent_impression']);
      }

      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as TacheJour[];
    },
  });

  const tasks = useMemo(() => {
    const parentIds = new Set(
      rawTasks
        .filter((t) => (t.role_cible === 'agent_impression' || PRESSE_ROLES.includes(t.role_cible as PresseRole)) && t.tache_parent_id)
        .map((t) => t.tache_parent_id as string),
    );
    return rawTasks.filter((t) => !(t.role_cible === 'responsable_impression' && parentIds.has(t.id)));
  }, [rawTasks]);

  const { data: conceptions = [] } = useConceptionsLogoByDestination('impression');
  const cmdIds = useMemo(
    () => [...new Set(tasks.map((t) => t.commande_id).filter(Boolean) as string[])],
    [tasks],
  );
  const { data: imagesByCmd } = useCommandeImages(cmdIds);
  const { data: alertesByCmd = {} } = useAlertesChangementMap(cmdIds);

  const presseFiltered = useMemo(() => {
    if (userPresse || isLegacyAgent || presseFilter === 'all') return tasks;
    if (presseFilter === 'unassigned') {
      return tasks.filter((t) => !resolveTaskPresse(t) && t.role_cible !== 'agent_impression');
    }
    if (presseFilter === 'historique') {
      return tasks.filter((t) => t.role_cible === 'agent_impression');
    }
    return tasks.filter((t) => resolveTaskPresse(t) === presseFilter);
  }, [tasks, userPresse, isLegacyAgent, presseFilter]);

  const counts = useMemo(() => {
    let aFaire = 0;
    let enCours = 0;
    let termine = 0;
    for (const t of presseFiltered) {
      if (t.statut === 'en_cours') enCours++;
      else if (t.statut === 'termine') termine++;
      else aFaire++;
    }
    return { aFaire, enCours, termine, all: presseFiltered.length };
  }, [presseFiltered]);

  const filtered = useMemo(() => {
    const q = search.trim();
    const list = presseFiltered.filter((t) => {
      if (filter === 'a_faire' && (t.statut === 'en_cours' || t.statut === 'termine')) return false;
      if (filter === 'en_cours' && t.statut !== 'en_cours') return false;
      if (filter === 'termine' && t.statut !== 'termine') return false;
      if (!q) return true;
      const ex = t.tache_details?.extras ?? {};
      return matchesOrderSearch(q, [
        t.titre,
        t.modele,
        t.commandes?.reference,
        t.commandes?.clients?.nom,
        ex.commande_ref,
        ex.client_nom,
      ]);
    });
    return filter === 'termine' ? list : sortImpressionTasks(list);
  }, [presseFiltered, filter, search]);

  const pageTitle = userPresse
    ? `Poste ${ROLE_LABELS[userPresse]} (DTF)`
    : isLegacyAgent
      ? 'Agent Impression (Historique)'
      : 'Presses DTF (Presse 1 · 2 · 3)';

  return (
    <div className="flex flex-col gap-3">
      <PageTitle>{pageTitle}</PageTitle>

      {/* Filtre par presse pour Responsable Impression / Ordo / Responsable / Admin */}
      {canFilterPresses && !userPresse && (
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/50 p-2.5">
          {([
            ['all', 'Toutes les presses'],
            ['presse_1', '🖨 Presse 1'],
            ['presse_2', '🖨 Presse 2'],
            ['presse_3', '🖨 Presse 3'],
            ['unassigned', '⚠ Non affectées'],
            ['historique', '📁 Historique Agent'],
          ] as const).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              onClick={() => setPresseFilter(v)}
              className={`min-h-[30px] rounded-full border px-3 text-xs font-semibold ${
                presseFilter === v
                  ? 'border-indigo-700 bg-indigo-700 text-white'
                  : 'border-indigo-200 bg-white text-indigo-950 hover:border-indigo-500'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2 rounded-xl border border-gray-200 bg-white p-2.5">
        <Input
          type="search"
          placeholder="Rechercher réf, client, article…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!min-h-[38px] w-full text-xs"
        />

        <div className="flex flex-wrap gap-1.5">
          {([
            ['a_faire', `À commencer / À venir (${counts.aFaire})`],
            ['en_cours', `En cours (${counts.enCours})`],
            ['termine', `✔ Terminées (${counts.termine})`],
            ['all', `Toutes (${counts.all})`],
          ] as const).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              onClick={() => setFilter(v)}
              className={`min-h-[30px] rounded-full border px-3 text-xs font-semibold ${
                filter === v
                  ? 'border-ink bg-ink text-white'
                  : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Spinner />
      ) : filtered.length === 0 ? (
        <Empty text={userPresse ? `Aucune tâche affectée à ${ROLE_LABELS[userPresse]}.` : 'Aucune tâche Presse / DTF trouvée.'} />
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((t) => (
            <PresseTaskCard
              key={t.id}
              task={t}
              userId={session?.user.id ?? ''}
              userName={profile?.full_name ?? ''}
              canAssignPresse={canAssignPresse}
              conceptions={conceptions}
              alertesChangement={t.commande_id ? (alertesByCmd[t.commande_id] ?? []) : []}
              cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
