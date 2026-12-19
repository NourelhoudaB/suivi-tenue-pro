import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { computeCommandeDetailedProgress, computeCommandeProgress, useCommandeImages, type BranchStatus } from '../lib/planJour';
import { DESTINATION_LABELS, isRdOrExpress } from '../lib/constants';
import { formatDate } from '../lib/format';
import type { StatutLigne, TacheJour, TypeLigne } from '../lib/types';
import { Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ImageThumbs } from '../components/ImagePicker';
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
  rd_express_travail_fait?: boolean;
  rd_express_finition?: boolean;
  clients?: { nom: string } | null;
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    expedie: boolean;
    type_ligne?: TypeLigne;
    statut_ligne?: StatutLigne;
    qte_reservee?: number;
    qte_manquante?: number;
    modele_base_type?: string | null;
    rd_express_qte_faite?: number;
    rd_express_qte_finition?: number;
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
  compact = false,
}: {
  compact?: boolean;
}) {
  const { hasAnyRole } = useAuth();
  const canValidateFinition = hasAnyRole(['admin', 'responsable', 'etiquetage', 'responsable_stock', 'responsable_rd_express']);
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'en_cours' | 'livree'>('all');

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'suivi'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, statut, notes, commercial_nom, chaine_production, rd_express_travail_fait, rd_express_finition, clients(nom), commande_lignes(id, taille, couleur, quantite, expedie, type_ligne, statut_ligne, qte_reservee, qte_manquante, modele_base_type, rd_express_qte_faite, rd_express_qte_finition, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as CommandeSuiviRow[];
    },
  });

  const updateRdExpress = useMutation({
    mutationFn: async ({
      commandeId,
      patch,
    }: {
      commandeId: string;
      patch: { rd_express_travail_fait?: boolean; rd_express_finition?: boolean };
    }) => {
      const { error } = await supabase.from('commandes').update(patch).eq('id', commandeId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast('Suivi R&D / Chaîne Express mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const cmdIds = useMemo(() => commandes.map((c) => c.id), [commandes]);
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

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
        const detailed = computeCommandeDetailedProgress(tasks, c.commande_lignes ?? [], c.chaine_production);
        const totalPcs = (c.commande_lignes ?? []).reduce((s, l) => s + l.quantite, 0);
        const expPcs = (c.commande_lignes ?? []).filter((l) => l.expedie).reduce((s, l) => s + l.quantite, 0);
        return { cmd: c, progress, detailed, totalPcs, expPcs };
      })
      .filter(({ cmd, progress, detailed }) => {
        if (statusFilter === 'livree' && !progress.livree) return false;
        if (statusFilter === 'en_cours' && progress.livree) return false;
        if (!q) return true;
        const hay = `${cmd.reference} ${cmd.clients?.nom ?? ''} ${cmd.commercial_nom ?? ''} ${progress.etapeCourante} ${detailed.resume} ${cmd.notes ?? ''}`.toLowerCase();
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
              {rows.map(({ cmd, progress, detailed, totalPcs, expPcs }) => {
                const cmdImgs = imagesByCmd?.[cmd.id] ?? [];
                const typeBadge =
                  detailed.typeCommande === 'mixte'
                    ? { label: 'Mixte', cls: 'bg-purple-100 text-purple-900' }
                    : detailed.typeCommande === 'standard'
                      ? { label: 'Standard', cls: 'bg-blue-100 text-blue-900' }
                      : { label: 'Personnalisée', cls: 'bg-amber-100 text-amber-900' };
                return (
                  <tr key={cmd.id} className={`hover:bg-surface/40 ${detailed.bloqueesCount > 0 ? 'bg-red-50/20' : ''}`}>
                    <td className="px-3 py-2.5 align-top">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-ink">{cmd.clients?.nom || '—'}</span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${typeBadge.cls}`}>
                          {typeBadge.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-gray-500">
                        {cmd.reference} · {totalPcs} pcs{expPcs > 0 ? ` (${expPcs} liv.)` : ''}
                      </div>
                      {cmdImgs.length > 0 && (
                        <div className="mt-1.5">
                          <ImageThumbs
                            images={cmdImgs.map((im) => ({
                              source: im.source,
                              url: im.url,
                              titre: im.titre,
                              produit_url: im.produit_url,
                            }))}
                          />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              progress.livree
                                ? 'border-green-500 bg-green-100 text-green-800'
                                : detailed.bloqueesCount > 0
                                  ? 'border-brand bg-red-50 text-brand'
                                  : 'border-blue-300 bg-blue-50 text-blue-900'
                            }`}
                          >
                            {detailed.resume}
                          </span>
                        </div>
                        {detailed.lignes.length > 0 && (
                          <div className="flex flex-col gap-1">
                            {detailed.lignes.map((ln) => (
                              <div
                                key={ln.id}
                                className={`flex flex-wrap items-center justify-between gap-1 rounded border px-2 py-1 text-[11px] ${
                                  ln.bloquee
                                    ? 'border-brand bg-red-50 font-semibold text-brand'
                                    : ln.livree || ln.pret
                                      ? 'border-green-200 bg-green-50/50 text-ink'
                                      : 'border-gray-200 bg-surface/50 text-ink'
                                }`}
                              >
                                <span className="truncate">
                                  {ln.bloquee ? '⚠ ' : ''}
                                  <strong>{ln.quantite}×</strong> {ln.article} ({ln.taille}{ln.couleur ? ` · ${ln.couleur}` : ''})
                                </span>
                                <span className="shrink-0 font-semibold">
                                  {ln.etape}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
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
                      <div className="flex flex-col gap-1.5">
                        <span className="font-semibold text-ink">
                          {cmd.chaine_production ? (DESTINATION_LABELS[cmd.chaine_production] ?? cmd.chaine_production) : '—'}
                        </span>
                        {isRdOrExpress(cmd.chaine_production) && (() => {
                          const lns = cmd.commande_lignes ?? [];
                          const tot = lns.reduce((s, l) => s + l.quantite, 0);
                          const faitPcs = lns.reduce((s, l) => s + Number(l.rd_express_qte_faite ?? 0), 0);
                          const finPcs = lns.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
                          const hasPerLine = faitPcs > 0 || finPcs > 0;
                          return (
                            <div className="flex flex-col gap-1 rounded border border-emerald-200 bg-emerald-50/50 p-1.5 text-[11px]">
                              {tot > 0 && (
                                <div className="flex flex-wrap gap-1 text-[10px] font-bold">
                                  <span className="rounded bg-white px-1.5 py-0.5 text-emerald-900">
                                    Fait : {faitPcs}/{tot} pcs
                                  </span>
                                  <span className={`rounded px-1.5 py-0.5 ${finPcs >= tot ? 'bg-green-600 text-white' : finPcs > 0 ? 'bg-blue-100 text-blue-900' : 'bg-white text-gray-600'}`}>
                                    Finition : {finPcs}/{tot} pcs
                                  </span>
                                </div>
                              )}
                              {hasPerLine && lns.length > 0 && (
                                <div className="flex flex-col gap-0.5 text-[10px] text-gray-700">
                                  {lns.map((l) => {
                                    const lf = Number(l.rd_express_qte_faite ?? 0);
                                    const lfin = Number(l.rd_express_qte_finition ?? 0);
                                    return (
                                      <div key={l.id} className="truncate">
                                        {l.modeles?.nom ?? 'Article'} ({l.taille}): <strong>{lf}/{l.quantite}</strong> fait · <strong className="text-green-800">{lfin}/{l.quantite}</strong> fin.
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              <label className="flex items-center gap-1.5 font-medium text-ink">
                                <input
                                  type="checkbox"
                                  disabled={!canValidateFinition || updateRdExpress.isPending}
                                  checked={Boolean(cmd.rd_express_travail_fait)}
                                  onChange={(e) =>
                                    updateRdExpress.mutate({
                                      commandeId: cmd.id,
                                      patch: { rd_express_travail_fait: e.target.checked },
                                    })
                                  }
                                  className="h-3.5 w-3.5 accent-emerald-600"
                                />
                                <span>Tout terminé</span>
                              </label>
                              <label className="flex items-center gap-1.5 font-medium text-ink">
                                <input
                                  type="checkbox"
                                  disabled={!canValidateFinition || updateRdExpress.isPending}
                                  checked={Boolean(cmd.rd_express_finition)}
                                  onChange={(e) =>
                                    updateRdExpress.mutate({
                                      commandeId: cmd.id,
                                      patch: { rd_express_finition: e.target.checked },
                                    })
                                  }
                                  className="h-3.5 w-3.5 accent-emerald-600"
                                />
                                <span>Tout en finition</span>
                              </label>
                            </div>
                          );
                        })()}
                      </div>
                    </td>
                    {!compact && (
                      <td className="px-3 py-2.5 align-top text-[11px] text-gray-600">
                        {cmd.date_livraison ? formatDate(cmd.date_livraison) : '—'}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function SuiviCommandes() {
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Suivi des commandes</PageTitle>
      <Card className="p-3 text-xs text-gray-600">
        Vue en temps réel de l'état de chaque ligne et de l'état global de chaque commande, avec les branches de personnalisation (Broderie / DTF) et la destination choisie par le Manager.
      </Card>
      <CommandesStatusTable />
    </div>
  );
}
