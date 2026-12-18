import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { todayDateStr } from '../lib/planJour';
import { formatDate } from '../lib/format';
import type { ProduitFiniStock, ReservationStock, StatutReservation } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

const STATUT_RES_LABELS: Record<StatutReservation, string> = {
  reservee: 'Réservée',
  preparee: 'Préparée',
  livree: 'Livrée',
  annulee: 'Annulée',
};

const STATUT_RES_CLASSES: Record<StatutReservation, string> = {
  reservee: 'bg-amber-50 text-amber-800 border-amber-300',
  preparee: 'bg-blue-50 text-blue-800 border-blue-300',
  livree: 'bg-green-100 text-green-800 border-green-400',
  annulee: 'bg-gray-100 text-gray-500 border-gray-300',
};

export function ReservationsStockPanel({
  dateFilter,
  embedded = false,
}: {
  dateFilter?: string;
  embedded?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();

  const [showAdd, setShowAdd] = useState(false);
  const [search, setSearch] = useState('');
  const [statutFilter, setStatutFilter] = useState<'all' | StatutReservation>('all');
  const [produitFiniId, setProduitFiniId] = useState('');
  const [commandeId, setCommandeId] = useState('');
  const [article, setArticle] = useState('');
  const [couleur, setCouleur] = useState('');
  const [taille, setTaille] = useState('');
  const [quantite, setQuantite] = useState('1');
  const [remarque, setRemarque] = useState('');

  const { data: reservations = [], isLoading } = useQuery({
    queryKey: ['reservations_stock', dateFilter ?? 'all'],
    queryFn: async () => {
      let q = supabase
        .from('reservations_stock')
        .select('*, commandes(reference, clients(nom))')
        .order('created_at', { ascending: false });
      if (dateFilter) q = q.eq('date_reservation', dateFilter);
      const { data, error } = await q.limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as ReservationStock[];
    },
  });

  const { data: produitsFinis = [] } = useQuery({
    queryKey: ['produits_finis_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('produits_finis_stock')
        .select('*')
        .order('article')
        .order('couleur')
        .order('taille');
      if (error) throw error;
      return (data ?? []) as ProduitFiniStock[];
    },
  });

  const { data: commandes = [] } = useQuery({
    queryKey: ['commandes', 'mini'],
    queryFn: async () => {
      const { data } = await supabase
        .from('commandes')
        .select('id, reference, clients(nom)')
        .order('created_at', { ascending: false })
        .limit(80);
      return (data ?? []) as unknown as { id: string; reference: string; clients?: { nom: string } }[];
    },
  });

  const selectedPf = produitsFinis.find((p) => p.id === produitFiniId);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reservations.filter((r) => {
      if (statutFilter !== 'all' && r.statut !== statutFilter) return false;
      if (!q) return true;
      const hay = `${r.article} ${r.couleur} ${r.taille} ${r.remarque} ${r.commandes?.reference ?? ''} ${r.commandes?.clients?.nom ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [reservations, search, statutFilter]);

  const addReservation = useMutation({
    mutationFn: async () => {
      if (!article.trim()) throw new Error('Indiquez ou sélectionnez le produit à réserver');
      const qty = Math.max(1, parseInt(quantite, 10) || 1);
      if (selectedPf && qty > selectedPf.quantite_dispo) {
        throw new Error(`Stock insuffisant : ${selectedPf.quantite_dispo} disponible(s)`);
      }
      const { error } = await supabase.from('reservations_stock').insert({
        commande_id: commandeId || null,
        produit_fini_id: produitFiniId || null,
        article: article.trim(),
        couleur: couleur.trim(),
        taille: taille.trim(),
        quantite: qty,
        remarque: remarque.trim(),
        date_reservation: dateFilter || todayDateStr(),
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast(selectedPf ? 'Produit réservé et déduit du stock automatiquement ✔' : 'Produit existant réservé ✔', 'ok');
      setProduitFiniId('');
      setArticle('');
      setCouleur('');
      setTaille('');
      setQuantite('1');
      setRemarque('');
      setCommandeId('');
      setShowAdd(false);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateStatut = useMutation({
    mutationFn: async ({ id, statut }: { id: string; statut: StatutReservation }) => {
      const { error } = await supabase.from('reservations_stock').update({ statut }).eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast(vars.statut === 'annulee' ? 'Réservation annulée (stock restitué si lié) ✔' : 'Statut mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const removeReservation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('reservations_stock').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast('Réservation supprimée', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-base font-bold text-ink">
          📦 Réservation produit existant ({reservations.length})
        </h2>
        <Btn
          type="button"
          variant={showAdd ? 'ghost' : 'primary'}
          onClick={() => setShowAdd((v) => !v)}
          className="!min-h-[40px] text-xs"
        >
          {showAdd ? 'Fermer' : '+ Réserver un produit'}
        </Btn>
      </div>

      {showAdd && (
        <Card className="flex flex-col gap-3 border-2 border-brand p-4">
          <div className="font-serif text-sm font-bold text-ink">Nouvelle réservation depuis le stock</div>

          {/* Sélection depuis le catalogue produits finis (déduction automatique) */}
          {produitsFinis.length > 0 && (
            <div className="rounded border border-blue-200 bg-blue-50/50 p-3">
              <label className="mb-1 block text-xs font-bold text-blue-900">
                Sélectionner dans le stock produits finis (déduction automatique)
              </label>
              <Select
                value={produitFiniId}
                onChange={(e) => {
                  const id = e.target.value;
                  setProduitFiniId(id);
                  const found = produitsFinis.find((p) => p.id === id);
                  if (found) {
                    setArticle(found.article);
                    setCouleur(found.couleur);
                    setTaille(found.taille);
                  }
                }}
                className="!min-h-[42px] w-full text-sm"
              >
                <option value="">— Saisie libre ou choisir un produit en stock —</option>
                {produitsFinis.map((p) => (
                  <option key={p.id} value={p.id} disabled={p.quantite_dispo <= 0}>
                    {p.article} {p.couleur ? `· ${p.couleur}` : ''} {p.taille ? `· T.${p.taille}` : ''} — {p.quantite_dispo} dispo{p.emplacement ? ` (${p.emplacement})` : ''}
                  </option>
                ))}
              </Select>
              {selectedPf && (
                <p className="mt-1 text-xs font-semibold text-blue-800">
                  ✔ Stock disponible : <strong>{selectedPf.quantite_dispo} pcs</strong> — sera déduit automatiquement à la confirmation.
                </p>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Produit existant *</label>
              <Input
                placeholder="Ex: Polo, Veste, Chemise…"
                value={article}
                onChange={(e) => setArticle(e.target.value)}
                className="!min-h-[42px] w-full text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Commande associée</label>
              <Select
                value={commandeId}
                onChange={(e) => setCommandeId(e.target.value)}
                className="!min-h-[42px] w-full text-sm"
              >
                <option value="">— Sans commande liée —</option>
                {commandes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.reference}{c.clients?.nom ? ` · ${c.clients.nom}` : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Couleur</label>
              <Input
                placeholder="Ex: Noir, Bleu marine…"
                value={couleur}
                onChange={(e) => setCouleur(e.target.value)}
                className="!min-h-[42px] w-full text-sm"
              />
            </div>
            <div className="grid grid-cols-[1fr_92px] gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Taille(s)</label>
                <Input
                  placeholder="Ex: M, L, XL"
                  value={taille}
                  onChange={(e) => setTaille(e.target.value)}
                  className="!min-h-[42px] w-full text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Quantité</label>
                <Input
                  type="number"
                  min={1}
                  max={selectedPf ? selectedPf.quantite_dispo : undefined}
                  value={quantite}
                  onChange={(e) => setQuantite(e.target.value)}
                  className="!min-h-[42px] w-full text-center text-sm font-bold"
                />
              </div>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Remarque (emplacement, destination broderie/DTF…)</label>
            <Input
              placeholder="Ex: Rayon B2 — à envoyer en Machine Broderie"
              value={remarque}
              onChange={(e) => setRemarque(e.target.value)}
              className="!min-h-[42px] w-full text-sm"
            />
          </div>
          <Btn disabled={addReservation.isPending} onClick={() => addReservation.mutate()} block>
            {addReservation.isPending ? 'Enregistrement…' : '✔ Confirmer la réservation'}
          </Btn>
        </Card>
      )}

      {(!embedded || reservations.length > 0) && (
        <div className="flex flex-col gap-2">
          <Input
            type="search"
            placeholder="Rechercher produit, couleur, taille, commande…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!min-h-[40px] w-full text-xs"
          />
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {([
              ['all', `Toutes (${reservations.length})`],
              ['reservee', `Réservées (${reservations.filter((r) => r.statut === 'reservee').length})`],
              ['preparee', `Préparées (${reservations.filter((r) => r.statut === 'preparee').length})`],
              ['livree', `Livrées (${reservations.filter((r) => r.statut === 'livree').length})`],
              ['annulee', `Annulées (${reservations.filter((r) => r.statut === 'annulee').length})`],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setStatutFilter(v)}
                className={`min-h-[34px] shrink-0 rounded-full border px-3 text-xs font-semibold ${
                  statutFilter === v ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}

      {isLoading ? (
        <Spinner />
      ) : !filtered.length ? (
        <Empty text="Aucune réservation de produit existant." />
      ) : (
        <div className="flex flex-col gap-2.5">
          {filtered.map((r) => (
            <Card key={r.id} className="flex flex-col gap-2.5 p-3.5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 font-bold text-ink">
                    <span className="capitalize">{r.article}</span>
                    {r.couleur && <span className="font-normal text-gray-600">· {r.couleur}</span>}
                    {r.taille && <span className="rounded bg-surface px-2 py-0.5 text-xs font-semibold text-ink">T. {r.taille}</span>}
                    <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-bold text-brand">{r.quantite} pcs</span>
                    {r.produit_fini_id && (
                      <span className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">Stock lié</span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                    <span>
                      {r.commandes?.reference ? `Cmd : ${r.commandes.reference}` : 'Sans commande liée'}
                      {r.commandes?.clients?.nom ? ` (${r.commandes.clients.nom})` : ''}
                    </span>
                    <span>· 📅 {formatDate(r.date_reservation)}</span>
                  </div>
                  {r.remarque && (
                    <p className="mt-1.5 rounded border-l-2 border-gray-300 bg-surface/60 px-2.5 py-1 text-xs text-gray-700">
                      {r.remarque}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {r.statut === 'reservee' && (
                    <button
                      type="button"
                      onClick={() => updateStatut.mutate({ id: r.id, statut: 'preparee' })}
                      className="min-h-[34px] rounded bg-blue-600 px-2.5 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      → Préparée
                    </button>
                  )}
                  {r.statut === 'preparee' && (
                    <button
                      type="button"
                      onClick={() => updateStatut.mutate({ id: r.id, statut: 'livree' })}
                      className="min-h-[34px] rounded bg-green-600 px-2.5 text-xs font-semibold text-white hover:bg-green-700"
                    >
                      ✔ Livrée
                    </button>
                  )}
                  <Select
                    value={r.statut}
                    onChange={(e) => updateStatut.mutate({ id: r.id, statut: e.target.value as StatutReservation })}
                    className={`!min-h-[34px] text-xs font-semibold ${STATUT_RES_CLASSES[r.statut]}`}
                    aria-label="Statut réservation"
                  >
                    {(Object.keys(STATUT_RES_LABELS) as StatutReservation[]).map((st) => (
                      <option key={st} value={st}>{STATUT_RES_LABELS[st]}</option>
                    ))}
                  </Select>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm('Supprimer cette réservation ?')) removeReservation.mutate(r.id);
                    }}
                    className="min-h-[34px] rounded border border-gray-200 px-2.5 text-xs text-gray-500 hover:border-brand hover:text-brand"
                    title="Supprimer"
                  >
                    ✕
                  </button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function CatalogueProduitsFinis() {
  const qc = useQueryClient();
  const toast = useToast();
  const [article, setArticle] = useState('');
  const [couleur, setCouleur] = useState('');
  const [taille, setTaille] = useState('');
  const [quantite, setQuantite] = useState('10');
  const [seuil, setSeuil] = useState('5');
  const [emplacement, setEmplacement] = useState('');

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['produits_finis_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('produits_finis_stock')
        .select('*')
        .order('article')
        .order('couleur')
        .order('taille');
      if (error) throw error;
      return (data ?? []) as ProduitFiniStock[];
    },
  });

  const addItem = useMutation({
    mutationFn: async () => {
      if (!article.trim()) throw new Error('Indiquez le nom du produit fini');
      const qty = Math.max(0, parseInt(quantite, 10) || 0);
      const s = Math.max(0, parseInt(seuil, 10) || 0);
      const { error } = await supabase.from('produits_finis_stock').insert({
        article: article.trim(),
        couleur: couleur.trim(),
        taille: taille.trim(),
        quantite_dispo: qty,
        seuil_alerte: s,
        emplacement: emplacement.trim(),
      });
      if (error) throw new Error(error.message);
      if (qty > 0) {
        await supabase.from('mouvements_stock').insert({
          type_stock: 'produit_fini',
          type_mouvement: 'entree',
          article: [article.trim(), couleur.trim(), taille.trim() ? `(${taille.trim()})` : ''].filter(Boolean).join(' '),
          unite: 'pcs',
          quantite: qty,
          stock_apres: qty,
          note: 'Entrée stock produit fini',
        });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      toast('Produit fini ajouté au stock ✔', 'ok');
      setArticle('');
      setCouleur('');
      setTaille('');
      setQuantite('10');
      setEmplacement('');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const adjustQty = useMutation({
    mutationFn: async ({ item, delta }: { item: ProduitFiniStock; delta: number }) => {
      const next = Math.max(0, item.quantite_dispo + delta);
      const { error } = await supabase.from('produits_finis_stock').update({ quantite_dispo: next }).eq('id', item.id);
      if (error) throw new Error(error.message);
      const actualDelta = next - item.quantite_dispo;
      if (actualDelta !== 0) {
        await supabase.from('mouvements_stock').insert({
          type_stock: 'produit_fini',
          type_mouvement: actualDelta > 0 ? 'entree' : 'sortie',
          article: [item.article, item.couleur, item.taille ? `(${item.taille})` : ''].filter(Boolean).join(' '),
          unite: 'pcs',
          quantite: Math.abs(actualDelta),
          stock_apres: next,
          note: 'Ajustement manuel produit fini',
        });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteItem = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('produits_finis_stock').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      toast('Produit supprimé du catalogue', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="font-serif text-base font-bold text-ink">+ Ajouter un produit fini en stock</h2>
        <div className="grid gap-2.5 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Produit *</label>
            <Input placeholder="Ex: Polo, Veste, T-shirt…" value={article} onChange={(e) => setArticle(e.target.value)} className="!min-h-[40px] w-full text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Couleur</label>
            <Input placeholder="Ex: Noir, Blanc…" value={couleur} onChange={(e) => setCouleur(e.target.value)} className="!min-h-[40px] w-full text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Taille</label>
            <Input placeholder="Ex: M, L, XL" value={taille} onChange={(e) => setTaille(e.target.value)} className="!min-h-[40px] w-full text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Quantité dispo</label>
            <Input type="number" min={0} value={quantite} onChange={(e) => setQuantite(e.target.value)} className="!min-h-[40px] w-full text-sm font-bold" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Seuil alerte</label>
            <Input type="number" min={0} value={seuil} onChange={(e) => setSeuil(e.target.value)} className="!min-h-[40px] w-full text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Emplacement</label>
            <Input placeholder="Ex: Rayon A2" value={emplacement} onChange={(e) => setEmplacement(e.target.value)} className="!min-h-[40px] w-full text-sm" />
          </div>
        </div>
        <Btn disabled={addItem.isPending} onClick={() => addItem.mutate()} block>
          {addItem.isPending ? 'Enregistrement…' : '✔ Ajouter au stock produits finis'}
        </Btn>
      </Card>

      {isLoading ? (
        <Spinner />
      ) : !items.length ? (
        <Empty text="Aucun produit fini enregistré dans le catalogue stock." />
      ) : (
        <div className="flex flex-col gap-2">
          {items.map((it) => {
            const low = it.quantite_dispo <= it.seuil_alerte;
            return (
              <Card key={it.id} className={`flex flex-wrap items-center justify-between gap-2 p-3.5 text-sm ${low ? 'border-2 border-brand' : ''}`}>
                <div>
                  <div className="font-bold text-ink">
                    <span className="capitalize">{it.article}</span>
                    {it.couleur ? ` · ${it.couleur}` : ''}
                    {it.taille ? ` · T. ${it.taille}` : ''}
                  </div>
                  <div className="mt-0.5 text-xs text-gray-500">
                    {it.emplacement ? `📍 ${it.emplacement} · ` : ''}
                    Seuil alerte : {it.seuil_alerte} pcs
                    {low && <span className="ml-2 font-bold text-brand">⚠ Stock bas</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => adjustQty.mutate({ item: it, delta: -1 })}
                    className="h-9 w-9 rounded border border-gray-300 bg-white font-bold hover:border-brand"
                  >
                    −
                  </button>
                  <span className={`min-w-[54px] text-center text-base font-bold ${low ? 'text-brand' : 'text-ink'}`}>
                    {it.quantite_dispo}
                  </span>
                  <button
                    type="button"
                    onClick={() => adjustQty.mutate({ item: it, delta: 1 })}
                    className="h-9 w-9 rounded border border-gray-300 bg-white font-bold hover:border-brand"
                  >
                    +
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm('Supprimer ce produit fini du stock ?')) deleteItem.mutate(it.id);
                    }}
                    className="ml-1 h-9 rounded border border-gray-200 px-2.5 text-xs text-gray-500 hover:border-brand hover:text-brand"
                  >
                    ✕
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function ReservationsStock() {
  const [tab, setTab] = useState<'reservations' | 'catalogue'>('reservations');
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Produits finis & Réservations</PageTitle>
      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'reservations', label: 'Réservations' },
          { v: 'catalogue', label: 'Catalogue Stock Produits Finis' },
        ]}
      />
      {tab === 'reservations' ? <ReservationsStockPanel /> : <CatalogueProduitsFinis />}
    </div>
  );
}
