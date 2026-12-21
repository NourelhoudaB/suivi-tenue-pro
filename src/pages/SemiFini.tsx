import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { todayDateStr, useTachesJour } from '../lib/planJour';
import { DESTINATION_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatDateTime } from '../lib/format';
import type { Bundle, SemiFiniMouvement, SemiFiniStock, SortieChaine, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner, StatusBadge } from '../components/ui';
import { BundlePicker } from '../components/BundlePicker';
import { useToast } from '../components/Toast';

const ETATS_SF = ['coupé', 'en cours', 'pret a couture', ''] as const;
const TAILLES_RAPIDES_SF = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'];

function etatLabel(e: string) {
  if (!e) return 'Non précisé';
  if (e === 'pret a couture') return 'Prêt à couture';
  if (e === 'en cours') return "En cours d'étiquetage";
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
  const [editArticle, setEditArticle] = useState(row.article);
  const [editEmplacement, setEditEmplacement] = useState(row.emplacement ?? '');
  const [editEtat, setEditEtat] = useState(row.etat);
  const [editQte, setEditQte] = useState(row.qte_coupe_initial != null ? String(row.qte_coupe_initial) : '');
  const [editRemarque, setEditRemarque] = useState(row.remarque);

  useEffect(() => {
    setEditArticle(row.article);
    setEditEmplacement(row.emplacement ?? '');
    setEditEtat(row.etat);
    setEditQte(row.qte_coupe_initial != null ? String(row.qte_coupe_initial) : '');
    setEditRemarque(row.remarque);
  }, [row.article, row.emplacement, row.etat, row.qte_coupe_initial, row.remarque]);

  const { data: renameHistory = [] } = useQuery({
    queryKey: ['historique', 'semi_fini_stock', row.id],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('historique')
        .select('id, ancienne_valeur, nouvelle_valeur, created_at, auteur:profiles!historique_user_id_fkey(full_name)')
        .eq('entite', 'semi_fini_stock')
        .eq('entite_id', row.id)
        .eq('action', 'renommage')
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) return [] as { id: string; ancienne_valeur: string | null; nouvelle_valeur: string | null; created_at: string; auteur?: { full_name: string } | null }[];
      return (data ?? []) as unknown as { id: string; ancienne_valeur: string | null; nouvelle_valeur: string | null; created_at: string; auteur?: { full_name: string } | null }[];
    },
  });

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
      qc.invalidateQueries({ queryKey: ['historique', 'semi_fini_stock', row.id] });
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

  async function addSortie() {
    const q = parseInt(sortieQte, 10);
    if (!q || q <= 0) return toast('Indiquez une quantité sortie > 0', 'err');
    if (restant != null && q > restant) {
      return toast(`Stock insuffisant : ${restant} pièce(s) disponible(s), ${q} demandée(s)`, 'err');
    }
    const dt = sortieDate || todayDateStr();
    const { error } = await supabase.rpc('deduire_stock_semi_fini', {
      p_semi_fini_id: row.id,
      p_quantite: q,
      p_type_mouvement: 'production',
      p_note: 'Sortie chaîne (stock semi-fini)',
      p_date: dt,
    });
    if (error) return toast(error.message, 'err');
    qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
    qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
    toast(`Sortie chaîne de ${q} pcs enregistrée ✔`, 'ok');
    setSortieQte('');
  }

  function removeSortie(idx: number) {
    const nextSorties = sorties.filter((_, i) => i !== idx);
    updateStock.mutate({ sorties: nextSorties });
  }

  function saveMeta() {
    const trimmedName = editArticle.trim();
    if (!trimmedName) return toast('Indiquez le nom de l\'article', 'err');
    updateStock.mutate({
      article: trimmedName,
      emplacement: editEmplacement.trim(),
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
            {row.emplacement && <span>📍 {row.emplacement}</span>}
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
          <span className="text-[11px] font-semibold text-brand">
            {open ? '▲ Fermer' : '✎ Modifier'}
          </span>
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

          {/* Modifier Nom / Emplacement / État / Qté initiale / Remarque */}
          <div className="grid gap-2 border-t border-gray-200 pt-2.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Nom de l&apos;article (semi-fini)</label>
              <Input
                value={editArticle}
                onChange={(e) => setEditArticle(e.target.value)}
                placeholder="Nom de l'article…"
                className="!min-h-[40px] w-full text-xs font-semibold"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Emplacement</label>
              <Input
                value={editEmplacement}
                onChange={(e) => setEditEmplacement(e.target.value)}
                placeholder="Ex: Rayon A, Étagère 2"
                className="!min-h-[40px] w-full text-xs"
              />
            </div>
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

          {renameHistory.length > 0 && (
            <div className="flex flex-col gap-1 rounded border border-gray-200 bg-white p-2 text-[11px]">
              <div className="font-bold text-gray-700">📜 Historique des renommages</div>
              {renameHistory.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-1 border-b border-gray-100 py-0.5 last:border-0">
                  <span>
                    <span className="text-gray-500 line-through">{h.ancienne_valeur || '—'}</span>
                    {' → '}
                    <strong className="text-ink">{h.nouvelle_valeur || '—'}</strong>
                  </span>
                  <span className="text-gray-500">
                    👤 {h.auteur?.full_name ?? 'Équipe'} · {formatDateTime(h.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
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
  const [tab, setTab] = useState<'stock' | 'bilan' | 'taches'>('stock');
  const [bilanDate, setBilanDate] = useState(() => todayDateStr());
  const [search, setSearch] = useState('');
  const [etatFilter, setEtatFilter] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  // Formulaire ajout article stock semi-fini (supporte plusieurs tailles + quantités différentes pour le même article)
  const [dateEntree, setDateEntree] = useState(() => todayDateStr());
  const [article, setArticle] = useState('');
  const [couleur, setCouleur] = useState('');
  const [tailleRows, setTailleRows] = useState<{ taille: string; quantite: string }[]>([{ taille: '', quantite: '' }]);
  const [emplacement, setEmplacement] = useState('');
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

  const { data: mouvements = [], isLoading: loadingMouv } = useQuery({
    queryKey: ['semi_fini_mouvements'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_mouvements')
        .select('*')
        .order('date_mouvement', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return [] as SemiFiniMouvement[];
      return (data ?? []) as SemiFiniMouvement[];
    },
  });

  const bilanParJour = useMemo(() => {
    const map = new Map<string, { date: string; ajout: number; etiquete: number; production: number }>();
    for (const m of mouvements) {
      const cur = map.get(m.date_mouvement) ?? { date: m.date_mouvement, ajout: 0, etiquete: 0, production: 0 };
      if (m.type_mouvement === 'ajout') cur.ajout += m.quantite;
      else if (m.type_mouvement === 'etiquete') cur.etiquete += m.quantite;
      else if (m.type_mouvement === 'production') cur.production += m.quantite;
      map.set(m.date_mouvement, cur);
    }
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [mouvements]);

  const bilanSelectedDay = useMemo(() => {
    const dayRows = mouvements.filter((m) => m.date_mouvement === bilanDate);
    return {
      rows: dayRows,
      ajout: dayRows.filter((m) => m.type_mouvement === 'ajout').reduce((s, m) => s + m.quantite, 0),
      etiquete: dayRows.filter((m) => m.type_mouvement === 'etiquete').reduce((s, m) => s + m.quantite, 0),
      production: dayRows.filter((m) => m.type_mouvement === 'production').reduce((s, m) => s + m.quantite, 0),
    };
  }, [mouvements, bilanDate]);

  const addArticle = useMutation({
    mutationFn: async () => {
      if (!article.trim()) throw new Error('Indiquez le nom de l\'article');
      const dt = dateEntree || todayDateStr();
      const validRows = tailleRows.filter((r) => r.taille.trim() !== '' || r.quantite.trim() !== '');
      const rowsToInsert = validRows.length > 0 ? validRows : [{ taille: '', quantite: '' }];

      for (const r of rowsToInsert) {
        const qte = r.quantite.trim() !== '' ? Math.max(0, parseInt(r.quantite, 10) || 0) : null;
        const { data: ins, error } = await supabase.from('semi_fini_stock').insert({
          date_entree: dt,
          article: article.trim(),
          couleur: couleur.trim(),
          taille: r.taille.trim(),
          emplacement: emplacement.trim(),
          qte_coupe_initial: qte,
          etat,
          remarque: remarque.trim(),
          sorties: [],
        }).select('id').single();
        if (error) throw new Error(error.message);
        if (qte && qte > 0) {
          await supabase.from('semi_fini_mouvements').insert({
            date_mouvement: dt,
            semi_fini_id: ins?.id ?? null,
            type_mouvement: 'ajout',
            article: article.trim(),
            couleur: couleur.trim(),
            taille: r.taille.trim(),
            quantite: qte,
            note: remarque.trim() || 'Ajout manuel stock semi-fini',
          });
        }
      }
      return rowsToInsert.length;
    },
    onSuccess: (count) => {
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
      toast(
        count > 1
          ? `${count} tailles ajoutées au stock Semi-fini ✔`
          : 'Article ajouté au stock Semi-fini ✔',
        'ok',
      );
      setArticle('');
      setCouleur('');
      setTailleRows([{ taille: '', quantite: '' }]);
      setEmplacement('');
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
      return `${r.article} ${r.couleur} ${r.taille} ${r.emplacement ?? ''} ${r.etat} ${r.remarque} ${r.date_entree}`.toLowerCase().includes(q);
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
              <div className="flex flex-wrap items-center gap-1.5">
                <Link
                  to="/sortie-chaine"
                  className="flex min-h-[42px] items-center rounded bg-green-600 px-3 text-xs font-bold text-white hover:bg-green-700"
                >
                  🚚 Sortie vers chaîne
                </Link>
                <Btn onClick={() => setShowAdd((v) => !v)} className="!min-h-[42px] text-xs">
                  {showAdd ? 'Fermer' : '+ Article'}
                </Btn>
              </div>
            ) : undefined
          }
        >
          Semi-fini
        </PageTitle>
      ) : (
        tab === 'stock' && (
          <div className="flex flex-wrap justify-end gap-1.5">
            <Link
              to="/sortie-chaine"
              className="flex min-h-[40px] items-center rounded bg-green-600 px-3 text-xs font-bold text-white hover:bg-green-700"
            >
              🚚 Sortie vers chaîne
            </Link>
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
          { v: 'bilan', label: 'Bilan journalier' },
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
                  <Input placeholder="Emplacement (ex: Rayon A, Étagère 2)" value={emplacement} onChange={(e) => setEmplacement(e.target.value)} />
                  <Select value={etat} onChange={(e) => setEtat(e.target.value)}>
                    {ETATS_SF.map((et) => (
                      <option key={et || 'empty'} value={et}>{etatLabel(et)}</option>
                    ))}
                  </Select>
                  <Input type="date" value={dateEntree} onChange={(e) => setDateEntree(e.target.value)} />
                  <Input placeholder="Remarque (optionnel)" value={remarque} onChange={(e) => setRemarque(e.target.value)} className="sm:col-span-2" />
                </div>

                {/* Multi-tailles & quantités pour le même article */}
                <div className="flex flex-col gap-2 rounded border border-gray-200 bg-surface/60 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-bold text-ink">
                      📏 Tailles &amp; quantités ({tailleRows.length} ligne{tailleRows.length > 1 ? 's' : ''} · {tailleRows.reduce((s, r) => s + (parseInt(r.quantite, 10) || 0), 0)} pcs)
                    </span>
                    <button
                      type="button"
                      onClick={() => setTailleRows((prev) => [...prev, { taille: '', quantite: '' }])}
                      className="rounded border border-brand bg-white px-2.5 py-1 text-[11px] font-bold text-brand hover:bg-brand hover:text-white"
                    >
                      + Ajouter une taille
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {TAILLES_RAPIDES_SF.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() =>
                          setTailleRows((prev) => {
                            if (prev.length === 1 && !prev[0].taille && !prev[0].quantite) {
                              return [{ taille: t, quantite: '' }];
                            }
                            if (prev.some((r) => r.taille.toUpperCase() === t)) return prev;
                            return [...prev, { taille: t, quantite: '' }];
                          })
                        }
                        className="rounded-full border border-gray-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-ink hover:border-brand hover:text-brand"
                      >
                        + {t}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {tailleRows.map((r, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <Input
                          placeholder="Taille (ex: M, XL, 2XL)"
                          value={r.taille}
                          onChange={(e) =>
                            setTailleRows((prev) => prev.map((x, i) => (i === idx ? { ...x, taille: e.target.value } : x)))
                          }
                          className="!min-h-[38px] flex-1 text-xs"
                        />
                        <Input
                          type="number"
                          min={0}
                          placeholder="Quantité"
                          value={r.quantite}
                          onChange={(e) =>
                            setTailleRows((prev) => prev.map((x, i) => (i === idx ? { ...x, quantite: e.target.value } : x)))
                          }
                          className="!min-h-[38px] w-28 text-xs font-bold"
                        />
                        {tailleRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setTailleRows((prev) => prev.filter((_, i) => i !== idx))}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-red-200 bg-white text-xs font-bold text-brand hover:bg-red-50"
                            aria-label="Supprimer cette taille"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <Btn type="submit" disabled={addArticle.isPending} block>
                  {addArticle.isPending
                    ? 'Ajout…'
                    : `✔ Ajouter au stock (${tailleRows.reduce((s, r) => s + (parseInt(r.quantite, 10) || 0), 0)} pcs)`}
                </Btn>
              </form>
            </Card>
          )}

          {/* Recherche & filtre par état */}
          <Input
            type="search"
            placeholder="Rechercher article, client, couleur, taille, emplacement, remarque…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!min-h-[42px] text-xs"
          />

          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {[
              { k: 'all', l: `Tous (${stock.length})` },
              { k: 'coupé', l: `Coupé (${stock.filter((r) => r.etat.toLowerCase() === 'coupé').length})` },
              { k: 'en cours', l: `En cours d'étiquetage (${stock.filter((r) => r.etat.toLowerCase() === 'en cours').length})` },
              { k: 'pret a couture', l: `Prêt à couture (${stock.filter((r) => r.etat.toLowerCase() === 'pret a couture').length})` },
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
      ) : tab === 'bilan' ? (
        /* Onglet Bilan journalier Semi-fini */
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-white p-2.5">
            <span className="font-serif text-sm font-bold text-ink">📊 Bilan journalier Stock Semi-fini</span>
            <Input
              type="date"
              value={bilanDate}
              onChange={(e) => setBilanDate(e.target.value)}
              className="!min-h-[38px] text-xs font-semibold"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded border border-blue-200 bg-blue-50/50 p-3 text-center">
              <div className="text-xl font-bold text-blue-800">+{bilanSelectedDay.ajout}</div>
              <div className="text-[11px] font-semibold text-blue-900">Ajoutées au stock</div>
            </div>
            <div className="rounded border border-amber-300 bg-amber-50/50 p-3 text-center">
              <div className="text-xl font-bold text-amber-800">{bilanSelectedDay.etiquete}</div>
              <div className="text-[11px] font-semibold text-amber-900">Étiquetées</div>
            </div>
            <div className="rounded border border-green-300 bg-green-50/50 p-3 text-center">
              <div className="text-xl font-bold text-green-800">{bilanSelectedDay.production}</div>
              <div className="text-[11px] font-semibold text-green-900">Parties en production</div>
            </div>
          </div>

          {loadingMouv ? (
            <Spinner />
          ) : (
            <>
              {/* Récapitulatif par jour */}
              {bilanParJour.length > 0 && (
                <Card className="overflow-hidden p-0">
                  <div className="border-b border-gray-200 bg-surface px-3 py-2 text-xs font-bold text-ink">
                    Historique par jour
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-gray-200 bg-surface/50 text-[11px] text-gray-600">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2 text-right">Ajoutées</th>
                          <th className="px-3 py-2 text-right">Étiquetées</th>
                          <th className="px-3 py-2 text-right">Parties en prod.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {bilanParJour.slice(0, 30).map((d) => (
                          <tr
                            key={d.date}
                            onClick={() => setBilanDate(d.date)}
                            className={`cursor-pointer hover:bg-surface/60 ${d.date === bilanDate ? 'bg-red-50/40 font-semibold' : ''}`}
                          >
                            <td className="px-3 py-2">{formatDate(d.date)}</td>
                            <td className="px-3 py-2 text-right font-bold text-blue-800">+{d.ajout}</td>
                            <td className="px-3 py-2 text-right font-bold text-amber-800">{d.etiquete}</td>
                            <td className="px-3 py-2 text-right font-bold text-green-800">{d.production}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}

              {/* Détail des mouvements du jour sélectionné */}
              <div className="flex flex-col gap-1.5">
                <div className="text-xs font-bold uppercase tracking-wider text-gray-500">
                  Détail du {formatDate(bilanDate)} ({bilanSelectedDay.rows.length})
                </div>
                {!bilanSelectedDay.rows.length ? (
                  <Empty text="Aucun mouvement enregistré pour cette date." />
                ) : (
                  bilanSelectedDay.rows.map((m) => (
                    <Card key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-xs">
                      <div>
                        <span className="font-bold text-ink">{m.article}</span>
                        {m.couleur ? ` · ${m.couleur}` : ''}
                        {m.taille ? ` · T.${m.taille}` : ''}
                        {m.operateur ? ` · 👤 ${m.operateur}` : ''}
                        {m.destination ? ` · → ${DESTINATION_LABELS[m.destination] ?? m.destination}` : ''}
                        {m.note && <div className="text-[11px] text-gray-500">{m.note}</div>}
                      </div>
                      <span
                        className={`rounded px-2 py-0.5 font-bold ${
                          m.type_mouvement === 'ajout'
                            ? 'bg-blue-100 text-blue-800'
                            : m.type_mouvement === 'etiquete' || m.type_mouvement === 'remise_etiquetage'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-green-100 text-green-800'
                        }`}
                      >
                        {m.type_mouvement === 'ajout'
                          ? `+${m.quantite} ajouté`
                          : m.type_mouvement === 'remise_etiquetage'
                            ? `−${m.quantite} remis étiquetage`
                            : m.type_mouvement === 'etiquete'
                              ? `−${m.quantite} étiqueté`
                              : `−${m.quantite} prod.`}
                      </span>
                    </Card>
                  ))
                )}
              </div>
            </>
          )}
        </div>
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
