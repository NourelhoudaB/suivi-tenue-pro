import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { todayDateStr, useTachesJour } from '../lib/planJour';
import { STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate } from '../lib/format';
import type { Bundle, SemiFiniStock, SortieChaine, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner, StatusBadge } from '../components/ui';
import { BundlePicker } from '../components/BundlePicker';
import { useToast } from '../components/Toast';

const ETATS_SF = ['coupé', 'pret a couture', 'en cours', 'sorti', ''] as const;

function etatLabel(e: string) {
  if (!e) return 'Non précisé';
  if (e === 'pret a couture') return 'Prêt à couture';
  return e.charAt(0).toUpperCase() + e.slice(1);
}

function etatClass(e: string) {
  switch (e.toLowerCase()) {
    case 'pret a couture':
      return 'bg-emerald-100 text-emerald-800 border-emerald-400';
    case 'coupé':
      return 'bg-blue-50 text-blue-800 border-blue-300';
    case 'en cours':
      return 'bg-orange-100 text-orange-800 border-orange-400';
    case 'sorti':
      return 'bg-gray-200 text-gray-700 border-gray-300';
    default:
      return 'bg-amber-50 text-amber-800 border-amber-300';
  }
}

function sumSorties(sorties?: SortieChaine[]): number {
  return (sorties ?? []).reduce((s, x) => s + (Number(x.quantite) || 0), 0);
}

function StockRowCard({
  row,
  open,
  onToggle,
}: {
  row: SemiFiniStock;
  open: boolean;
  onToggle: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [sortieDate, setSortieDate] = useState(() => todayDateStr());
  const [sortieQte, setSortieQte] = useState('');
  const [editEtat, setEditEtat] = useState(row.etat);
  const [editQte, setEditQte] = useState(row.qte_coupe_initial != null ? String(row.qte_coupe_initial) : '');
  const [editRemarque, setEditRemarque] = useState(row.remarque);

  const sorties = Array.isArray(row.sorties) ? row.sorties : [];
  const totalSorti = sumSorties(sorties);
  const restant = row.qte_coupe_initial != null ? Math.max(0, row.qte_coupe_initial - totalSorti) : null;

  const updateStock = useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      const { error } = await supabase.from('semi_fini_stock').update(patch).eq('id', row.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      toast('Stock mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteStock = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('semi_fini_stock').delete().eq('id', row.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      toast('Ligne supprimée', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  function addSortie() {
    const q = parseInt(sortieQte, 10);
    if (!q || q <= 0) return toast('Indiquez une quantité sortie > 0', 'err');
    const nextSorties: SortieChaine[] = [...sorties, { date: sortieDate || todayDateStr(), quantite: q }];
    const nextTotal = sumSorties(nextSorties);
    const nextEtat =
      row.qte_coupe_initial != null && nextTotal >= row.qte_coupe_initial ? 'sorti' : row.etat;
    updateStock.mutate({ sorties: nextSorties, etat: nextEtat });
    setSortieQte('');
  }

  function removeSortie(idx: number) {
    const nextSorties = sorties.filter((_, i) => i !== idx);
    updateStock.mutate({ sorties: nextSorties });
  }

  function saveMeta() {
    updateStock.mutate({
      etat: editEtat,
      qte_coupe_initial: editQte !== '' ? Math.max(0, parseInt(editQte, 10) || 0) : null,
      remarque: editRemarque.trim(),
    });
  }

  return (
    <div className={`rounded border bg-white ${restant === 0 && row.qte_coupe_initial ? 'border-gray-200 opacity-75' : 'border-gray-200'}`}>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-start justify-between gap-2 p-3 text-left"
      >
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-ink">{row.article}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-600">
            {row.couleur && <span>🎨 {row.couleur}</span>}
            {row.taille && <span>📏 {row.taille}</span>}
            <span className="text-[11px] text-gray-400">{formatDate(row.date_entree)}</span>
          </div>
          {row.remarque && <div className="mt-1 text-[11px] italic text-brand">💬 {row.remarque}</div>}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${etatClass(row.etat)}`}>
            {etatLabel(row.etat)}
          </span>
          <div className="text-right text-xs">
            <span className="font-bold text-ink">
              {restant != null ? `${restant} rest.` : 'Qté ?'}
            </span>
            <span className="ml-1 text-[11px] text-gray-500">
              (init {row.qte_coupe_initial ?? '—'}{totalSorti > 0 ? ` · sorti ${totalSorti}` : ''})
            </span>
          </div>
        </div>
      </button>

      {open && (
        <div className="flex flex-col gap-3 border-t border-gray-100 bg-surface/60 px-3 py-3 text-xs">
          {/* Sorties chaîne enregistrées */}
          <div className="flex flex-col gap-1.5">
            <div className="font-bold text-ink">Sorties chaîne ({sorties.length})</div>
            {sorties.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {sorties.map((s, i) => (
                  <span
                    key={`${s.date}-${i}`}
                    className="inline-flex items-center gap-1.5 rounded border border-gray-300 bg-white px-2.5 py-1 font-medium text-ink"
                  >
                    <span>📅 {formatDate(s.date)}</span>
                    <strong className="text-brand">−{s.quantite}</strong>
                    <button
                      type="button"
                      onClick={() => removeSortie(i)}
                      className="text-gray-400 hover:text-brand"
                      aria-label="Supprimer sortie"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <span className="text-gray-400">Aucune sortie chaîne enregistrée.</span>
            )}

            {/* Ajouter une sortie chaîne */}
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={sortieDate}
                onChange={(e) => setSortieDate(e.target.value)}
                className="!min-h-[40px] text-xs"
                title="Date sortie chaîne"
              />
              <Input
                type="number"
                min={1}
                placeholder="Qté sortie"
                value={sortieQte}
                onChange={(e) => setSortieQte(e.target.value)}
                className="!min-h-[40px] w-28 text-xs"
              />
              <Btn
                type="button"
                variant="green"
                disabled={updateStock.isPending}
                onClick={addSortie}
                className="!min-h-[40px] px-3 text-xs"
              >
                + Sortie chaîne
              </Btn>
            </div>
          </div>

          {/* Modifier État / Qté initiale / Remarque */}
          <div className="grid gap-2 border-t border-gray-200 pt-2.5 sm:grid-cols-3">
            <div>
              <label className="mb-0.5 block text-[10px] font-bold text-gray-600">État</label>
              <Select
                value={editEtat}
                onChange={(e) => setEditEtat(e.target.value)}
                className="!min-h-[40px] w-full text-xs"
              >
                {ETATS_SF.map((et) => (
                  <option key={et || 'empty'} value={et}>{etatLabel(et)}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Qté coupée initiale</label>
              <Input
                type="number"
                min={0}
                value={editQte}
                onChange={(e) => setEditQte(e.target.value)}
                placeholder="Ex: 20"
                className="!min-h-[40px] w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Remarque</label>
              <Input
                value={editRemarque}
                onChange={(e) => setEditRemarque(e.target.value)}
                placeholder="Remarque…"
                className="!min-h-[40px] w-full text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => { if (confirm('Supprimer cet article du stock semi-fini ?')) deleteStock.mutate(); }}
              className="min-h-[36px] rounded border border-red-200 bg-white px-3 font-semibold text-brand"
            >
              Supprimer
            </button>
            <Btn
              type="button"
              disabled={updateStock.isPending}
              onClick={saveMeta}
              className="!min-h-[38px] px-4 text-xs"
            >
              💾 Enregistrer
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function SemiFiniTaskCard({ task, userId }: { task: TacheJour; userId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const d = task.tache_details;
  const isDone = task.statut === 'termine';

  async function setStatus(next: 'en_cours' | 'termine') {
    setBusy(true);
    try {
      const patch: Record<string, unknown> = { statut: next };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(next === 'termine' ? 'Tâche terminée ✔' : 'Tâche démarrée ▶', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-ink">{task.titre}</div>
          <div className="text-xs text-gray-500">
            {d?.quantite_prevue ? `${d.quantite_prevue} pcs` : ''}
            {d?.tissu_couleur ? ` · ${d.tissu_couleur}` : ''}
            {task.instructions ? ` · ${task.instructions}` : ''}
          </div>
        </div>
        <span className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_JOUR_CLASSES[task.statut]}`}>
          {STATUT_JOUR_LABELS[task.statut]}
        </span>
      </div>
      {!isDone && (
        <div className="flex gap-2">
          {task.statut === 'a_faire' && (
            <Btn variant="orange" disabled={busy} onClick={() => setStatus('en_cours')} className="!min-h-[42px] flex-1 text-xs">
              ▶ Démarrer
            </Btn>
          )}
          <Btn variant="green" disabled={busy} onClick={() => setStatus('termine')} className="!min-h-[42px] flex-1 text-xs">
            ✔ Terminer
          </Btn>
        </div>
      )}
    </Card>
  );
}

export function SemiFiniPanel({ embedded = false }: { embedded?: boolean }) {
  const { session } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'stock' | 'taches'>('stock');
  const [search, setSearch] = useState('');
  const [etatFilter, setEtatFilter] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  // Formulaire ajout article stock semi-fini
  const [dateEntree, setDateEntree] = useState(() => todayDateStr());
  const [article, setArticle] = useState('');
  const [couleur, setCouleur] = useState('');
  const [taille, setTaille] = useState('');
  const [qteInit, setQteInit] = useState('');
  const [etat, setEtat] = useState('coupé');
  const [remarque, setRemarque] = useState('');

  const { data: stock = [], isLoading: loadingStock } = useQuery({
    queryKey: ['semi_fini_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_stock')
        .select('*')
        .order('date_entree', { ascending: false })
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as SemiFiniStock[];
    },
  });

  const { data: dayTasks = [], isLoading: loadingTasks } = useTachesJour(todayDateStr());
  const sfTasks = useMemo(() => dayTasks.filter((t) => t.role_cible === 'semi_fini'), [dayTasks]);

  const { data: bundles, isLoading: loadingBundles } = useQuery({
    queryKey: ['bundles', 'semi_fini'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bundles')
        .select('*, ordres_production!inner(numero, stage, status, commandes(reference, clients(nom)), modeles(code))')
        .eq('ordres_production.stage', 'semi_fini')
        .order('numero');
      if (error) throw error;
      return data as unknown as Bundle[];
    },
  });

  const addArticle = useMutation({
    mutationFn: async () => {
      if (!article.trim()) throw new Error('Indiquez le nom de l\'article');
      const { error } = await supabase.from('semi_fini_stock').insert({
        date_entree: dateEntree || todayDateStr(),
        article: article.trim(),
        couleur: couleur.trim(),
        taille: taille.trim(),
        qte_coupe_initial: qteInit !== '' ? Math.max(0, parseInt(qteInit, 10) || 0) : null,
        etat,
        remarque: remarque.trim(),
        sorties: [],
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      toast('Article ajouté au stock Semi-fini ✔', 'ok');
      setArticle('');
      setCouleur('');
      setTaille('');
      setQteInit('');
      setRemarque('');
      setShowAdd(false);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const filteredStock = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stock.filter((r) => {
      if (etatFilter === 'non_precise' && r.etat !== '') return false;
      if (etatFilter !== 'all' && etatFilter !== 'non_precise' && r.etat.toLowerCase() !== etatFilter) return false;
      if (!q) return true;
      return `${r.article} ${r.couleur} ${r.taille} ${r.etat} ${r.remarque} ${r.date_entree}`.toLowerCase().includes(q);
    });
  }, [stock, search, etatFilter]);

  const stats = useMemo(() => {
    let initTotal = 0;
    let sortiTotal = 0;
    let restantTotal = 0;
    for (const r of filteredStock) {
      const s = sumSorties(r.sorties);
      sortiTotal += s;
      if (r.qte_coupe_initial != null) {
        initTotal += r.qte_coupe_initial;
        restantTotal += Math.max(0, r.qte_coupe_initial - s);
      }
    }
    return { count: filteredStock.length, initTotal, sortiTotal, restantTotal };
  }, [filteredStock]);

  const groups = new Map<string, Bundle[]>();
  bundles?.forEach((b) => groups.set(b.ordre_id, [...(groups.get(b.ordre_id) ?? []), b]));

  return (
    <div className="flex flex-col gap-4">
      {!embedded ? (
        <PageTitle
          right={
            tab === 'stock' ? (
              <Btn onClick={() => setShowAdd((v) => !v)} className="!min-h-[42px] text-xs">
                {showAdd ? 'Fermer' : '+ Article'}
              </Btn>
            ) : undefined
          }
        >
          Semi-fini
        </PageTitle>
      ) : (
        tab === 'stock' && (
          <div className="flex justify-end">
            <Btn onClick={() => setShowAdd((v) => !v)} className="!min-h-[40px] text-xs">
              {showAdd ? 'Fermer' : '+ Article stock semi-fini'}
            </Btn>
          </div>
        )
      )}

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'stock', label: `Stock actuel (${stock.length})` },
          { v: 'taches', label: `Tâches à faire (${sfTasks.length + groups.size})` },
        ]}
      />

      {tab === 'stock' ? (
        <>
          {/* KPIs Stock actuel */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded border border-gray-200 bg-surface p-2.5 text-center">
              <div className="text-lg font-bold text-ink">{stats.initTotal}</div>
              <div className="text-[11px] text-gray-600">Qté coupée init.</div>
            </div>
            <div className="rounded border border-gray-200 bg-surface p-2.5 text-center">
              <div className="text-lg font-bold text-blue-700">{stats.sortiTotal}</div>
              <div className="text-[11px] text-gray-600">Sortie chaîne</div>
            </div>
            <div className="rounded border border-brand/40 bg-red-50/40 p-2.5 text-center">
              <div className="text-lg font-bold text-brand">{stats.restantTotal}</div>
              <div className="text-[11px] font-semibold text-brand">Restant actuel</div>
            </div>
          </div>

          {/* Formulaire ajout article */}
          {showAdd && (
            <Card className="border-2 border-brand">
              <form
                className="flex flex-col gap-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  addArticle.mutate();
                }}
              >
                <h2 className="font-serif text-base font-bold text-ink">Ajouter au stock Semi-fini</h2>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    placeholder="Article / Client *"
                    value={article}
                    onChange={(e) => setArticle(e.target.value)}
                    required
                    className="sm:col-span-2"
                  />
                  <Input placeholder="Couleur (ex: ABS Noir)" value={couleur} onChange={(e) => setCouleur(e.target.value)} />
                  <Input placeholder="Taille (ex: M, XL, 2XL)" value={taille} onChange={(e) => setTaille(e.target.value)} />
                  <Input type="number" min={0} placeholder="Qté coupée initiale" value={qteInit} onChange={(e) => setQteInit(e.target.value)} />
                  <Select value={etat} onChange={(e) => setEtat(e.target.value)}>
                    {ETATS_SF.map((et) => (
                      <option key={et || 'empty'} value={et}>{etatLabel(et)}</option>
                    ))}
                  </Select>
                  <Input type="date" value={dateEntree} onChange={(e) => setDateEntree(e.target.value)} />
                  <Input placeholder="Remarque (optionnel)" value={remarque} onChange={(e) => setRemarque(e.target.value)} />
                </div>
                <Btn type="submit" disabled={addArticle.isPending} block>
                  {addArticle.isPending ? 'Ajout…' : '✔ Ajouter au stock'}
                </Btn>
              </form>
            </Card>
          )}

          {/* Recherche & filtre par état */}
          <Input
            type="search"
            placeholder="Rechercher article, client, couleur, taille, remarque…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!min-h-[42px] text-xs"
          />

          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {[
              { k: 'all', l: `Tous (${stock.length})` },
              { k: 'coupé', l: `Coupé (${stock.filter((r) => r.etat.toLowerCase() === 'coupé').length})` },
              { k: 'pret a couture', l: `Prêt à couture (${stock.filter((r) => r.etat.toLowerCase() === 'pret a couture').length})` },
              { k: 'sorti', l: `Sorti (${stock.filter((r) => r.etat.toLowerCase() === 'sorti').length})` },
              { k: 'non_precise', l: `Non précisé (${stock.filter((r) => r.etat === '').length})` },
            ].map((f) => (
              <button
                key={f.k}
                type="button"
                onClick={() => setEtatFilter(f.k)}
                className={`min-h-[38px] shrink-0 rounded-full border px-3 text-xs font-semibold ${etatFilter === f.k ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
              >
                {f.l}
              </button>
            ))}
          </div>

          {loadingStock ? (
            <Spinner />
          ) : !filteredStock.length ? (
            <Empty text="Aucun article en stock semi-fini." />
          ) : (
            <div className="flex flex-col gap-2">
              {filteredStock.map((row) => (
                <StockRowCard
                  key={row.id}
                  row={row}
                  open={expandedId === row.id}
                  onToggle={() => setExpandedId(expandedId === row.id ? null : row.id)}
                />
              ))}
            </div>
          )}
        </>
      ) : (
        /* Onglet Tâches à faire (tâches du jour + bundles existants) */
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Tâches du jour Semi-fini ({sfTasks.length})
            </h2>
            {loadingTasks ? (
              <Spinner />
            ) : !sfTasks.length ? (
              <Empty text="Aucune tâche Semi-fini prévue aujourd'hui." />
            ) : (
              sfTasks.map((t) => <SemiFiniTaskCard key={t.id} task={t} userId={session?.user.id ?? ''} />)
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Bundles en semi-fini ({groups.size})
            </h2>
            {loadingBundles ? (
              <Spinner />
            ) : groups.size === 0 ? (
              <Empty text="Aucun bundle en semi-fini" />
            ) : (
              [...groups.values()].map((bs) => {
                const o = bs[0].ordres_production!;
                const done = bs.filter((b) => b.sous_statut === 'termine').length;
                return (
                  <div key={bs[0].ordre_id} className="flex flex-col gap-2">
                    <div className="flex items-center justify-between rounded bg-surface px-3 py-2">
                      <div>
                        <span className="font-serif font-bold">{o.numero}</span>{' '}
                        <span className="text-sm text-gray-600">{o.modeles?.code} · {o.commandes?.clients?.nom}</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        {done}/{bs.length}
                        <StatusBadge status={o.status} />
                      </div>
                    </div>
                    {bs.map((b) => <BundlePicker key={b.id} b={b} />)}
                  </div>
                );
              })
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export default function SemiFini() {
  return <SemiFiniPanel />;
}
