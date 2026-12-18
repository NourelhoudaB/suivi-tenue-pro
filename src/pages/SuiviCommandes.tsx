import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { computeCommandeProgress, type BranchStatus } from '../lib/planJour';
import { DESTINATION_LABELS, DESTINATIONS_ETIQUETAGE } from '../lib/constants';
import { formatDate } from '../lib/format';
import type { TacheJour } from '../lib/types';
import { Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

interface CommandeSuiviRow {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  statut: string;
  notes: string | null;
  commercial_nom: string | null;
  chaine_production: string | null;
  clients?: { nom: string } | null;
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    expedie: boolean;
    modeles?: { nom: string } | null;
  }[];
}

const BRANCH_LABELS: Record<BranchStatus, string> = {
  absent: '—',
  a_faire: 'À faire',
  en_cours: 'En cours',
  termine: 'Terminé ✔',
  bloque: 'Bloqué ⚠',
};

const BRANCH_CLASSES: Record<BranchStatus, string> = {
  absent: 'bg-gray-100 text-gray-400 border-gray-200',
  a_faire: 'bg-gray-100 text-gray-700 border-gray-300',
  en_cours: 'bg-orange-100 text-orange-800 border-orange-300',
  termine: 'bg-green-100 text-green-800 border-green-400',
  bloque: 'bg-red-50 text-brand border-brand',
};

export function CommandesStatusTable({
  canAssignChaine = false,
  compact = false,
}: {
  canAssignChaine?: boolean;
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'en_cours' | 'livree'>('all');

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'suivi'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, statut, notes, commercial_nom, chaine_production, clients(nom), commande_lignes(id, taille, couleur, quantite, expedie, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as CommandeSuiviRow[];
    },
  });

  const { data: allTasks = [], isLoading: loadingTasks } = useQuery({
    queryKey: ['taches_jour', 'suivi_commandes'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, commande_id, role_cible, statut, modele, tache_details(extras)')
        .not('commande_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as unknown as Pick<TacheJour, 'id' | 'commande_id' | 'role_cible' | 'statut' | 'modele' | 'tache_details'>[];
    },
  });

  const updateChaine = useMutation({
    mutationFn: async ({ commandeId, chaine }: { commandeId: string; chaine: string | null }) => {
      const { error } = await supabase
        .from('commandes')
        .update({ chaine_production: chaine })
        .eq('id', commandeId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast('Chaîne de production mise à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const tasksByCommande = useMemo(() => {
    const map = new Map<string, typeof allTasks>();
    for (const t of allTasks) {
      if (!t.commande_id) continue;
      const arr = map.get(t.commande_id) ?? [];
      arr.push(t);
      map.set(t.commande_id, arr);
    }
    return map;
  }, [allTasks]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return commandes
      .map((c) => {
        const tasks = tasksByCommande.get(c.id) ?? [];
        const progress = computeCommandeProgress(tasks, c.commande_lignes);
        const totalPcs = (c.commande_lignes ?? []).reduce((s, l) => s + l.quantite, 0);
        const expPcs = (c.commande_lignes ?? []).filter((l) => l.expedie).reduce((s, l) => s + l.quantite, 0);
        return { cmd: c, progress, totalPcs, expPcs };
      })
      .filter(({ cmd, progress }) => {
        if (statusFilter === 'livree' && !progress.livree) return false;
        if (statusFilter === 'en_cours' && progress.livree) return false;
        if (!q) return true;
        const hay = `${cmd.reference} ${cmd.clients?.nom ?? ''} ${cmd.commercial_nom ?? ''} ${progress.etapeCourante} ${cmd.notes ?? ''}`.toLowerCase();
        return hay.includes(q);
      });
  }, [commandes, tasksByCommande, search, statusFilter]);

  if (loadingCmds || loadingTasks) return <Spinner />;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          placeholder="Rechercher référence, client, étape…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!min-h-[40px] flex-1 text-xs"
        />
        <div className="flex gap-1">
          {([
            ['all', `Toutes (${commandes.length})`],
            ['en_cours', 'En cours'],
            ['livree', 'Livrées'],
          ] as const).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              onClick={() => setStatusFilter(v)}
              className={`min-h-[38px] rounded border px-2.5 text-xs font-semibold ${
                statusFilter === v ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {!rows.length ? (
        <Empty text="Aucune commande à afficher." />
      ) : (
        <div className="overflow-x-auto rounded border border-gray-200 bg-white">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-gray-200 bg-surface text-[11px] uppercase tracking-wider text-gray-600">
              <tr>
                <th className="px-3 py-2">Commande / Client</th>
                <th className="px-3 py-2">Étape actuelle</th>
                <th className="px-3 py-2">Personnalisation</th>
                <th className="px-3 py-2">Chaîne prod.</th>
                {!compact && <th className="px-3 py-2">Livraison</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map(({ cmd, progress, totalPcs, expPcs }) => (
                <tr key={cmd.id} className="hover:bg-surface/40">
                  <td className="px-3 py-2.5 align-top">
                    <div className="font-bold text-ink">{cmd.clients?.nom || '—'}</div>
                    <div className="text-[11px] text-gray-500">
                      {cmd.reference} · {totalPcs} pcs{expPcs > 0 ? ` (${expPcs} liv.)` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <span
                      className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${
                        progress.livree
                          ? 'border-green-500 bg-green-100 text-green-800'
                          : 'border-blue-300 bg-blue-50 text-blue-900'
                      }`}
                    >
                      {progress.etapeCourante}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex flex-wrap gap-1">
                      {progress.broderieStatut !== 'absent' && (
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${BRANCH_CLASSES[progress.broderieStatut]}`}>
                          Broderie : {BRANCH_LABELS[progress.broderieStatut]}
                        </span>
                      )}
                      {progress.dtfStatut !== 'absent' && (
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${BRANCH_CLASSES[progress.dtfStatut]}`}>
                          DTF : {BRANCH_LABELS[progress.dtfStatut]}
                        </span>
                      )}
                      {progress.broderieStatut === 'absent' && progress.dtfStatut === 'absent' && (
                        <span className="text-[11px] text-gray-400">Sans perso.</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    {canAssignChaine ? (
                      <Select
                        value={cmd.chaine_production ?? ''}
                        onChange={(e) =>
                          updateChaine.mutate({
                            commandeId: cmd.id,
                            chaine: e.target.value || null,
                          })
                        }
                        className="!min-h-[34px] text-[11px]"
                        aria-label={`Chaîne de production pour ${cmd.reference}`}
                      >
                        <option value="">— Non assignée —</option>
                        {DESTINATIONS_ETIQUETAGE.map((d) => (
                          <option key={d.v} value={d.v}>{d.label}</option>
                        ))}
                      </Select>
                    ) : (
                      <span className="font-semibold text-ink">
                        {cmd.chaine_production ? (DESTINATION_LABELS[cmd.chaine_production] ?? cmd.chaine_production) : '—'}
                      </span>
                    )}
                  </td>
                  {!compact && (
                    <td className="px-3 py-2.5 align-top text-[11px] text-gray-600">
                      {cmd.date_livraison ? formatDate(cmd.date_livraison) : '—'}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function SuiviCommandes() {
  const { hasAnyRole } = useAuth();
  const canAssign = hasAnyRole(['admin', 'responsable']);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Suivi des commandes</PageTitle>
      <Card className="p-3 text-xs text-gray-600">
        Vue en temps réel de l'état d'avancement de chaque commande, de son étape actuelle et des branches de personnalisation (Broderie / DTF).
      </Card>
      <CommandesStatusTable canAssignChaine={canAssign} />
    </div>
  );
}
