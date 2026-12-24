import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { formatTailles, useCommandeImages } from '../lib/planJour';
import { STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatTaskDuration, matchesOrderSearch } from '../lib/format';
import type { ConceptionLogo, TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ClearArticleImages } from '../components/ImagePicker';
import { ArticleSpecsBadges } from '../components/ArticleSpecsBadges';
import { extractSpecsFromTask } from '../lib/articleSpecs';
import { HighlightedNotesBlock, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { TaskConceptionsLogo, useConceptionsLogoByDestination } from '../components/ConceptionsLogoBlock';
import { useToast } from '../components/Toast';

function AgentImpressionCard({
  task,
  userId,
  conceptions,
  cmdImages,
}: {
  task: TacheJour;
  userId: string;
  conceptions: ConceptionLogo[];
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

  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);

  const isRunning = task.statut === 'en_cours';
  const isDone = task.statut === 'termine';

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

  async function handleStart() {
    setBusy(true);
    try {
      const patch: Record<string, unknown> = {
        statut: 'en_cours',
        started_at: task.started_at || new Date().toISOString(),
      };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, 'Agent Impression : impression commencée ▶');
      toast('Impression commencée ▶', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleFinish() {
    if (!window.confirm(`Confirmer la FIN d'impression pour ${commandeRef || task.titre} et alerter le Responsable Stock ?`)) {
      return;
    }
    setBusy(true);
    try {
      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = {
        statut: 'termine',
        started_at: task.started_at || nowIso,
        finished_at: nowIso,
      };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast('✔ Impression terminée → Responsable Stock alerté pour préparation !', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setBusy(false);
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
    <Card className={`flex flex-col gap-3 border-l-4 p-4 ${borderCls}`}>
      {/* En-tête */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {commandeRef && (
              <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                {commandeRef}
              </span>
            )}
            {task.priorite === 'haute' && !isDone && (
              <span className="rounded bg-brand px-2 py-0.5 text-[11px] font-extrabold uppercase text-white">
                Urgent
              </span>
            )}
            <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
            {task.started_at && (
              <span className="rounded bg-orange-50 px-2 py-0.5 text-[11px] font-bold text-orange-900">
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
            )}
          </div>
          <h3 className="mt-1.5 font-serif text-base font-bold text-ink">{task.titre}</h3>
          <ArticleSpecsBadges {...extractSpecsFromTask(task)} compact />
        </div>
        <span className="shrink-0 text-xs font-semibold text-gray-500">{formatDate(task.date)}</span>
      </div>

      {/* Résumé infos commande */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-surface px-3 py-2 text-xs text-gray-800">
        {client && <span>Client : <strong>{client}</strong></span>}
        {qte > 0 && <span>Qté : <strong className="text-brand">{qte} pcs</strong></span>}
        {sizes && <span>Tailles : <strong>{sizes}</strong></span>}
        {ex.emplacements && <span className="font-semibold text-brand">📍 {ex.emplacements}</span>}
        {ex.date_max && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-950">📅 {ex.date_max}</span>}
      </div>

      {/* Conception(s) logo du Graphiste */}
      <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />

      {/* Photos article */}
      {imgs.length > 0 && (
        <ClearArticleImages images={imgs} title={task.titre} label="Photos article" compact />
      )}

      {/* Instructions & notes */}
      {task.instructions?.trim() && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2 text-xs text-amber-950">
          <strong>Consigne :</strong> {task.instructions}
        </div>
      )}
      <HighlightedNotesBlock commandeId={task.commande_id} tacheId={task.id} allowAdd={false} collapseLegacy />

      {/* Boutons d'action simples : COMMENCER puis FIN */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
        {isDone ? (
          <div className="flex items-center gap-2 text-xs font-bold text-green-800">
            <span>✔ Impression terminée · Responsable Stock alerté pour préparation</span>
          </div>
        ) : !isRunning ? (
          <Btn
            type="button"
            disabled={busy}
            onClick={handleStart}
            className="!min-h-[44px] w-full text-sm font-extrabold sm:w-auto sm:px-6"
          >
            {busy ? 'Démarrage…' : '▶ Commencer l’impression'}
          </Btn>
        ) : (
          <Btn
            type="button"
            variant="green"
            disabled={busy}
            onClick={handleFinish}
            className="!min-h-[44px] w-full text-sm font-extrabold sm:w-auto sm:px-6"
          >
            {busy ? 'Enregistrement…' : '✔ Fin — Alerter Responsable Stock'}
          </Btn>
        )}
      </div>
    </Card>
  );
}

export default function AgentImpression() {
  const { session } = useAuth();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'a_faire' | 'en_cours' | 'termine' | 'all'>('a_faire');

  // Charge toutes les commandes envoyées à l'impression (agent_impression + responsable_impression)
  const { data: rawTasks = [], isLoading } = useQuery({
    queryKey: ['taches_jour', 'agent_impression_queue'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('*, tache_details(*), task_images(*), commandes(reference, clients(nom))')
        .in('role_cible', ['agent_impression', 'responsable_impression'])
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(150);
      if (error) throw error;
      return (data ?? []) as unknown as TacheJour[];
    },
  });

  // Si une tâche responsable_impression a déjà été dupliquée vers agent_impression (tache_parent_id), on évite le doublon
  const tasks = useMemo(() => {
    const parentIds = new Set(
      rawTasks
        .filter((t) => t.role_cible === 'agent_impression' && t.tache_parent_id)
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

  const counts = useMemo(() => {
    let aFaire = 0;
    let enCours = 0;
    let termine = 0;
    for (const t of tasks) {
      if (t.statut === 'en_cours') enCours++;
      else if (t.statut === 'termine') termine++;
      else aFaire++;
    }
    return { aFaire, enCours, termine, all: tasks.length };
  }, [tasks]);

  const filtered = useMemo(() => {
    const q = search.trim();
    return tasks.filter((t) => {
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
  }, [tasks, filter, search]);

  return (
    <div className="flex flex-col gap-3">
      <PageTitle>Poste Agent Impression</PageTitle>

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
            ['a_faire', `À commencer (${counts.aFaire})`],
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
        <Empty text="Aucune commande envoyée à l'Agent Impression sur cette période." />
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((t) => (
            <AgentImpressionCard
              key={t.id}
              task={t}
              userId={session?.user.id ?? ''}
              conceptions={conceptions}
              cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
