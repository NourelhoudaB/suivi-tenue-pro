import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { todayDateStr } from '../lib/planJour';
import { formatDate } from '../lib/format';
import type { ReservationStock, StatutReservation } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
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
      if (!article.trim()) throw new Error('Indiquez le produit / article à réserver');
      const qty = Math.max(1, parseInt(quantite, 10) || 1);
      const { error } = await supabase.from('reservations_stock').insert({
        commande_id: commandeId || null,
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
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast('Produit existant réservé ✔', 'ok');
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast('Statut de réservation mis à jour ✔', 'ok');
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
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast('Réservation supprimée', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={embedded ? 'font-serif text-base font-bold text-ink' : 'font-serif text-base font-bold text-ink'}>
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

      {/* Filtres rapides (en mode page complète ou dès qu'il y a des réservations) */}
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

export default function ReservationsStock() {
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Réservation produit existant</PageTitle>
      <ReservationsStockPanel />
    </div>
  );
}
