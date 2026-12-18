import { useState } from 'react';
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
      toast('Statut de réservation mis à jour', 'ok');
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
      toast('Réservation supprimée', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className={embedded ? 'font-serif text-base font-bold text-ink' : 'text-sm font-bold text-ink'}>
          📦 Réservation produit existant ({reservations.length})
        </h2>
        <Btn
          type="button"
          variant={showAdd ? 'ghost' : 'primary'}
          onClick={() => setShowAdd((v) => !v)}
          className="!min-h-[38px] text-xs"
        >
          {showAdd ? 'Fermer' : '+ Réserver un produit'}
        </Btn>
      </div>

      {showAdd && (
        <Card className="flex flex-col gap-2.5 border-2 border-brand">
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              placeholder="Produit existant * (ex: Polo, Veste…)"
              value={article}
              onChange={(e) => setArticle(e.target.value)}
              className="!min-h-[40px] text-xs"
            />
            <Select
              value={commandeId}
              onChange={(e) => setCommandeId(e.target.value)}
              className="!min-h-[40px] text-xs"
            >
              <option value="">Commande associée (optionnel)</option>
              {commandes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.reference}{c.clients?.nom ? ` · ${c.clients.nom}` : ''}
                </option>
              ))}
            </Select>
            <Input
              placeholder="Couleur"
              value={couleur}
              onChange={(e) => setCouleur(e.target.value)}
              className="!min-h-[40px] text-xs"
            />
            <div className="flex gap-2">
              <Input
                placeholder="Taille(s)"
                value={taille}
                onChange={(e) => setTaille(e.target.value)}
                className="!min-h-[40px] flex-1 text-xs"
              />
              <Input
                type="number"
                min={1}
                placeholder="Qté"
                value={quantite}
                onChange={(e) => setQuantite(e.target.value)}
                className="!min-h-[40px] w-20 text-xs"
              />
            </div>
          </div>
          <Input
            placeholder="Remarque (emplacement stock, destination broderie/DTF…)"
            value={remarque}
            onChange={(e) => setRemarque(e.target.value)}
            className="!min-h-[40px] text-xs"
          />
          <Btn disabled={addReservation.isPending} onClick={() => addReservation.mutate()} block>
            {addReservation.isPending ? 'Enregistrement…' : '✔ Confirmer la réservation'}
          </Btn>
        </Card>
      )}

      {isLoading ? (
        <Spinner />
      ) : !reservations.length ? (
        <Empty text="Aucune réservation de produit existant." />
      ) : (
        <div className="flex flex-col gap-2">
          {reservations.map((r) => (
            <Card key={r.id} className="flex flex-col gap-2 p-3 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-ink">
                    {r.article}
                    {r.couleur ? ` · ${r.couleur}` : ''}
                    {r.taille ? ` · T. ${r.taille}` : ''}
                    <span className="ml-2 rounded bg-surface px-1.5 py-0.5 text-brand">{r.quantite} pcs</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-gray-500">
                    {r.commandes?.reference ? `Cmd : ${r.commandes.reference}` : 'Sans commande liée'}
                    {r.commandes?.clients?.nom ? ` (${r.commandes.clients.nom})` : ''}
                    {' · '}📅 {formatDate(r.date_reservation)}
                  </div>
                  {r.remarque && <p className="mt-1 text-gray-600">{r.remarque}</p>}
                </div>
                <div className="flex items-center gap-1.5">
                  <Select
                    value={r.statut}
                    onChange={(e) => updateStatut.mutate({ id: r.id, statut: e.target.value as StatutReservation })}
                    className={`!min-h-[34px] text-[11px] font-semibold ${STATUT_RES_CLASSES[r.statut]}`}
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
                    className="rounded border border-gray-200 px-2 py-1 text-[11px] text-gray-500 hover:border-brand hover:text-brand"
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
