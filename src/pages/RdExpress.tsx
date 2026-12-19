import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { DESTINATION_LABELS, isRdOrExpress } from '../lib/constants';
import { useCommandeImages } from '../lib/planJour';
import { formatDate } from '../lib/format';
import type { TacheJour } from '../lib/types';
import { Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ImageThumbs } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

interface RdExpressCommande {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  chaine_production: string | null;
  rd_express_travail_fait: boolean;
  rd_express_finition: boolean;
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

export default function RdExpress() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [destFilter, setDestFilter] = useState<'all' | 'rd' | 'chaine_express'>('all');
  const [stateFilter, setStateFilter] = useState<'all' | 'a_valider' | 'finition'>('all');

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'rd_express'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, chaine_production, rd_express_travail_fait, rd_express_finition, clients(nom), commande_lignes(id, taille, couleur, quantite, expedie, modeles(nom))')
        .in('chaine_production', ['rd', 'chaine_express'])
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as RdExpressCommande[];
    },
  });

  const { data: etiqTasks = [], isLoading: loadingTasks } = useQuery({
    queryKey: ['taches_jour', 'rd_express_standalone'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, date, titre, modele, statut, commande_id, tache_details(*), task_images(*)')
        .eq('role_cible', 'etiquetage')
        .is('commande_id', null)
        .order('date', { ascending: false })
        .limit(100);
      if (error) return [] as TacheJour[];
      return ((data ?? []) as unknown as TacheJour[]).filter((t) =>
        isRdOrExpress(t.tache_details?.extras?.etiquetage_destination),
      );
    },
  });

  const cmdIds = useMemo(() => commandes.map((c) => c.id), [commandes]);
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const toggleCommande = useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: { rd_express_travail_fait?: boolean; rd_express_finition?: boolean };
    }) => {
      const { error } = await supabase.from('commandes').update(patch).eq('id', id);
      if (error) throw new Error(error.message);
      return patch;
    },
    onSuccess: (patch) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast(
        patch.rd_express_finition
          ? '✔ Pièces descendues à la finition — Manager notifié !'
          : 'Statut mis à jour ✔',
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const toggleStandaloneTask = useMutation({
    mutationFn: async ({
      task,
      field,
      checked,
    }: {
      task: TacheJour;
      field: 'rd_express_travail_fait' | 'rd_express_finition';
      checked: boolean;
    }) => {
      const prevExtras = task.tache_details?.extras ?? {};
      const nextExtras = { ...prevExtras, [field]: checked ? '1' : '' };
      const { error } = await supabase
        .from('tache_details')
        .update({ extras: nextExtras })
        .eq('tache_id', task.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast('Statut mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const filteredCmds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return commandes.filter((c) => {
      if (destFilter !== 'all' && c.chaine_production !== destFilter) return false;
      if (stateFilter === 'finition' && !c.rd_express_finition) return false;
      if (stateFilter === 'a_valider' && c.rd_express_finition) return false;
      if (!q) return true;
      const hay = `${c.reference} ${c.clients?.nom ?? ''} ${(c.commande_lignes ?? []).map((l) => `${l.modeles?.nom ?? ''} ${l.couleur} ${l.taille}`).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [commandes, search, destFilter, stateFilter]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return etiqTasks.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      const dest = ex.etiquetage_destination;
      const fin = ex.rd_express_finition === '1';
      if (destFilter !== 'all' && dest !== destFilter) return false;
      if (stateFilter === 'finition' && !fin) return false;
      if (stateFilter === 'a_valider' && fin) return false;
      if (!q) return true;
      return `${t.titre} ${t.modele} ${ex.etiquetage_operateur ?? ''}`.toLowerCase().includes(q);
    });
  }, [etiqTasks, search, destFilter, stateFilter]);

  const isLoading = loadingCmds || loadingTasks;
  const totalCount = filteredCmds.length + filteredTasks.length;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>R&amp;D &amp; Chaîne Express</PageTitle>

      <Card className="p-3 text-xs text-gray-600">
        Validez le travail terminé et confirmez la descente des pièces à la <strong>finition</strong> pour les commandes et lots assignés à <strong>R&amp;D</strong> ou <strong>Chaîne Express</strong>. Le Manager est automatiquement notifié dès qu'une pièce descend en finition.
      </Card>

      {/* Recherche & filtres */}
      <div className="flex flex-col gap-2">
        <Input
          type="search"
          placeholder="Rechercher commande, client, article…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!min-h-[42px] text-xs"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {([
              ['all', 'Toutes'],
              ['rd', 'R&D'],
              ['chaine_express', 'Chaîne Express'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setDestFilter(v)}
                className={`min-h-[34px] rounded-full border px-3 text-xs font-semibold ${
                  destFilter === v ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ['all', 'Tous statuts'],
              ['a_valider', 'En cours / À valider'],
              ['finition', '✔ En finition'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setStateFilter(v)}
                className={`min-h-[34px] rounded-full border px-3 text-xs font-semibold ${
                  stateFilter === v ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? (
        <Spinner />
      ) : totalCount === 0 ? (
        <Empty text="Aucune commande ou lot assigné à R&D / Chaîne Express." />
      ) : (
        <div className="flex flex-col gap-3">
          {filteredCmds.map((c) => {
            const imgs = imagesByCmd?.[c.id] ?? [];
            const lines = c.commande_lignes ?? [];
            const totalPcs = lines.reduce((s, l) => s + l.quantite, 0);
            const destLabel = c.chaine_production ? (DESTINATION_LABELS[c.chaine_production] ?? c.chaine_production) : '';
            const done = c.rd_express_travail_fait && c.rd_express_finition;
            return (
              <Card
                key={c.id}
                className={`flex flex-col gap-3 border-l-4 ${done ? 'border-l-green-600 bg-green-50/20' : 'border-l-brand'}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base font-bold text-ink">{c.clients?.nom || 'Client'}</span>
                      <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                        {destLabel}
                      </span>
                      {done && (
                        <span className="rounded bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">
                          ✔ Descendue en finition
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-gray-500">
                      {c.reference} · {totalPcs} pcs
                      {c.date_livraison ? ` · Livraison : ${formatDate(c.date_livraison)}` : ''}
                    </div>
                  </div>
                </div>

                {lines.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {lines.map((l) => (
                      <span key={l.id} className="rounded border border-gray-200 bg-surface/60 px-2.5 py-1 text-xs text-ink">
                        <strong>{l.quantite}×</strong> {l.modeles?.nom ?? 'Article'} · {l.taille} ({l.couleur})
                      </span>
                    ))}
                  </div>
                )}

                {imgs.length > 0 && (
                  <ImageThumbs
                    images={imgs.map((im) => ({
                      source: im.source,
                      url: im.url,
                      titre: im.titre,
                      produit_url: im.produit_url,
                    }))}
                  />
                )}

                <div className="grid gap-2 border-t border-gray-200 pt-3 sm:grid-cols-2">
                  <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                    c.rd_express_travail_fait ? 'border-emerald-400 bg-emerald-50 text-emerald-900' : 'border-gray-200 bg-surface text-ink'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={toggleCommande.isPending}
                      checked={Boolean(c.rd_express_travail_fait)}
                      onChange={(e) =>
                        toggleCommande.mutate({
                          id: c.id,
                          patch: { rd_express_travail_fait: e.target.checked },
                        })
                      }
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span>✔ Travail terminé ({destLabel})</span>
                  </label>

                  <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                    c.rd_express_finition ? 'border-green-500 bg-green-100 text-green-900' : 'border-gray-200 bg-surface text-ink'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={toggleCommande.isPending}
                      checked={Boolean(c.rd_express_finition)}
                      onChange={(e) =>
                        toggleCommande.mutate({
                          id: c.id,
                          patch: {
                            rd_express_finition: e.target.checked,
                            ...(e.target.checked ? { rd_express_travail_fait: true } : {}),
                          },
                        })
                      }
                      className="h-4 w-4 accent-green-600"
                    />
                    <span>⬇ Pièce descendue à la finition</span>
                  </label>
                </div>
              </Card>
            );
          })}

          {/* Lots Étiquetage R&D / Chaîne Express sans commande liée */}
          {filteredTasks.map((t) => {
            const ex = t.tache_details?.extras ?? {};
            const destLabel = DESTINATION_LABELS[ex.etiquetage_destination] ?? ex.etiquetage_destination;
            const travailFait = ex.rd_express_travail_fait === '1';
            const finition = ex.rd_express_finition === '1';
            return (
              <Card
                key={t.id}
                className={`flex flex-col gap-3 border-l-4 ${finition ? 'border-l-green-600 bg-green-50/20' : 'border-l-brand'}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base font-bold text-ink">{t.titre}</span>
                      <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">{destLabel}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-gray-500">
                      {formatDate(t.date)}
                      {t.tache_details?.quantite_prevue ? ` · ${t.tache_details.quantite_prevue} pcs` : ''}
                      {ex.etiquetage_operateur ? ` · Étiquetage : ${ex.etiquetage_operateur}` : ''}
                    </div>
                  </div>
                </div>

                <div className="grid gap-2 border-t border-gray-200 pt-3 sm:grid-cols-2">
                  <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold ${
                    travailFait ? 'border-emerald-400 bg-emerald-50 text-emerald-900' : 'border-gray-200 bg-surface text-ink'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={toggleStandaloneTask.isPending}
                      checked={travailFait}
                      onChange={(e) =>
                        toggleStandaloneTask.mutate({ task: t, field: 'rd_express_travail_fait', checked: e.target.checked })
                      }
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span>✔ Travail terminé ({destLabel})</span>
                  </label>

                  <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold ${
                    finition ? 'border-green-500 bg-green-100 text-green-900' : 'border-gray-200 bg-surface text-ink'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={toggleStandaloneTask.isPending}
                      checked={finition}
                      onChange={(e) =>
                        toggleStandaloneTask.mutate({ task: t, field: 'rd_express_finition', checked: e.target.checked })
                      }
                      className="h-4 w-4 accent-green-600"
                    />
                    <span>⬇ Pièce descendue à la finition</span>
                  </label>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
