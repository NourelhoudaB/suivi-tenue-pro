import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useProfiles } from '../lib/queries';
import type { Commande, Ordre, Priorite, Statut } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Seg, Spinner, StageTag, StatusBadge } from '../components/ui';
import { ToggleExpedie } from '../components/ToggleExpedie';
import { useToast } from '../components/Toast';
import { PRIORITE_LABELS, STATUT_LABELS } from '../lib/constants';
import { formatDate } from '../lib/format';

export default function CommandeDetail() {
  const { id } = useParams();
  const { profile } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const manager = profile && ['admin', 'responsable'].includes(profile.role);
  const canEdit = profile && ['admin', 'responsable', 'commercial'].includes(profile.role);

  const { data: c, isLoading } = useQuery({
    queryKey: ['commandes', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('commandes')
        .select('*, clients(id, nom), commande_lignes(*, modeles(id, code, nom))').eq('id', id!).single();
      if (error) throw error;
      return data as unknown as Commande;
    },
  });
  const { data: ordres } = useQuery({
    queryKey: ['ordres', 'commande', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('ordres_production').select('*').eq('commande_id', id!);
      if (error) throw error;
      return data as Ordre[];
    },
  });
  const { data: profils } = useProfiles();
  const [launch, setLaunch] = useState<string | null>(null);
  const [who, setWho] = useState('');
  const [due, setDue] = useState('');
  const [prio, setPrio] = useState<Priorite>('normale');

  const setStatut = useMutation({
    mutationFn: async (s: Statut) => {
      const { error } = await supabase.from('commandes').update({ statut: s }).eq('id', id!);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commandes'] }),
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const lancer = useMutation({
    mutationFn: async (modeleId: string) => {
      const qte = c!.commande_lignes!.filter((l) => l.modele_id === modeleId).reduce((s, l) => s + l.quantite, 0);
      const { error } = await supabase.from('ordres_production').insert({
        commande_id: id, modele_id: modeleId, quantite: qte, priority: prio,
        assigned_to: who || null, due_date: due || c!.date_livraison,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { toast('Ordre de production créé ✔'); setLaunch(null); qc.invalidateQueries({ queryKey: ['ordres'] }); },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (isLoading || !c) return <Spinner />;
  const lignes = c.commande_lignes ?? [];
  const parModele = new Map<string, typeof lignes>();
  lignes.forEach((l) => parModele.set(l.modele_id, [...(parModele.get(l.modele_id) ?? []), l]));
  const matelassiers = profils?.filter((p) => p.role === 'matelassage' && p.actif) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Link to="/commandes" className="text-sm text-brand">← Commandes</Link>
      <PageTitle right={<StatusBadge status={c.statut} />}>{c.reference}</PageTitle>
      <Card>
        <div className="font-semibold">{c.clients?.nom}</div>
        <div className="text-sm text-gray-600">Commande du {formatDate(c.date_commande)} · Livraison {formatDate(c.date_livraison)}</div>
        {canEdit && (
          <Select className="mt-3 w-full" value={c.statut} onChange={(e) => setStatut.mutate(e.target.value as Statut)} aria-label="Statut de la commande">
            {(Object.keys(STATUT_LABELS) as Statut[]).map((s) => <option key={s} value={s}>{STATUT_LABELS[s]}</option>)}
          </Select>
        )}
        <Link to={`/besoin?commande=${c.id}`} className="mt-3 block rounded border-2 border-brand py-3 text-center font-semibold text-brand">🧮 Calcul du besoin matière</Link>
      </Card>

      {[...parModele.entries()].map(([modeleId, ls]) => {
        const m = ls[0].modeles;
        const ordre = ordres?.find((o) => o.modele_id === modeleId);
        return (
          <section key={modeleId} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-bold">{m?.code} <span className="text-sm font-normal text-gray-600">{m?.nom}</span></h2>
              {ordre ? (<span className="flex items-center gap-2 text-sm">{ordre.numero} <StageTag stage={ordre.stage} /> <StatusBadge status={ordre.status} /></span>)
                : manager && <Btn variant="ghost" onClick={() => setLaunch(launch === modeleId ? null : modeleId)}>🧵 Lancer la production</Btn>}
            </div>
            {launch === modeleId && !ordre && (
              <Card className="flex flex-col gap-3 bg-surface">
                <label className="text-sm font-semibold">Assigner au matelassage
                  <Select className="mt-1 w-full" value={who} onChange={(e) => setWho(e.target.value)}>
                    <option value="">— plus tard —</option>{matelassiers.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                  </Select></label>
                <label className="text-sm font-semibold">Échéance
                  <Input type="date" className="mt-1 w-full" value={due || c.date_livraison || ''} onChange={(e) => setDue(e.target.value)} /></label>
                <Seg value={prio} onChange={setPrio} options={(Object.keys(PRIORITE_LABELS) as Priorite[]).map((p) => ({ v: p, label: PRIORITE_LABELS[p] }))} />
                <Btn onClick={() => lancer.mutate(modeleId)} disabled={lancer.isPending}>Créer l'ordre</Btn>
              </Card>
            )}
            {ls.map((l) => (
              <Card key={l.id} className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">Taille {l.taille} · {l.couleur || '—'}</div>
                  <div className="text-sm text-gray-600">Quantité : <b>{l.quantite}</b></div>
                </div>
                <ToggleExpedie ligne={l} disabled={!profile || !['admin', 'responsable', 'commercial', 'magasin_expedition'].includes(profile.role)} />
              </Card>
            ))}
          </section>
        );
      })}
      {lignes.length === 0 && <Empty />}
    </div>
  );
}
