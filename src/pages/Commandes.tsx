import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { Commande, Statut } from '../lib/types';
import { Card, Empty, Input, PageTitle, Select, Spinner, StatusBadge } from '../components/ui';
import { STATUT_LABELS } from '../lib/constants';
import { formatDate, isLate } from '../lib/format';
import { useAuth } from '../lib/auth';

export default function Commandes() {
  const { profile } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['commandes', 'liste'],
    queryFn: async () => {
      const { data, error } = await supabase.from('commandes')
        .select('*, clients(id, nom), commande_lignes(id, expedie, quantite)')
        .order('date_livraison', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as unknown as Commande[];
    },
  });
  const [q, setQ] = useState('');
  const [client, setClient] = useState('');
  const [statut, setStatut] = useState('');
  const [exp, setExp] = useState('');
  const [du, setDu] = useState('');
  const [au, setAu] = useState('');

  const clients = [...new Set(data?.map((c) => c.clients?.nom).filter(Boolean) as string[])].sort();
  const list = (data ?? []).filter((c) => {
    const l = c.commande_lignes ?? [];
    const done = l.length > 0 && l.every((x) => x.expedie);
    const some = l.some((x) => !x.expedie);
    if (q && !`${c.reference} ${c.clients?.nom}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (client && c.clients?.nom !== client) return false;
    if (statut && c.statut !== statut) return false;
    if (exp === 'oui' && !done) return false;
    if (exp === 'non' && !some) return false;
    if (du && (!c.date_livraison || c.date_livraison < du)) return false;
    if (au && (!c.date_livraison || c.date_livraison > au)) return false;
    return true;
  });
  const canImport = profile && ['admin', 'responsable', 'commercial'].includes(profile.role);

  return (
    <div>
      <PageTitle right={canImport && <Link to="/import" className="rounded bg-brand px-3 py-3 text-sm font-semibold text-white">📥 Importer</Link>}>Commandes</PageTitle>
      <div className="mb-4 grid grid-cols-2 gap-2">
        <Input className="col-span-2" type="search" placeholder="Rechercher client ou référence…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        <Select value={client} onChange={(e) => setClient(e.target.value)} aria-label="Client">
          <option value="">Tous les clients</option>{clients.map((c) => <option key={c}>{c}</option>)}
        </Select>
        <Select value={statut} onChange={(e) => setStatut(e.target.value)} aria-label="Statut">
          <option value="">Tous statuts</option>
          {(Object.keys(STATUT_LABELS) as Statut[]).map((s) => <option key={s} value={s}>{STATUT_LABELS[s]}</option>)}
        </Select>
        <Select value={exp} onChange={(e) => setExp(e.target.value)} aria-label="Expédition">
          <option value="">Expédié ou non</option><option value="oui">Entièrement expédié</option><option value="non">Reste à expédier</option>
        </Select>
        <div />
        <label className="text-xs text-gray-600">Livraison du<Input type="date" className="w-full" value={du} onChange={(e) => setDu(e.target.value)} /></label>
        <label className="text-xs text-gray-600">au<Input type="date" className="w-full" value={au} onChange={(e) => setAu(e.target.value)} /></label>
      </div>
      {isLoading ? <Spinner /> : list.length === 0 ? <Empty /> : (
        <ul className="flex flex-col gap-3">
          {list.map((c) => {
            const l = c.commande_lignes ?? [];
            const ok = l.filter((x) => x.expedie).length;
            return (
              <li key={c.id}>
                <Link to={`/commandes/${c.id}`}>
                  <Card className="hover:border-brand">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-serif text-lg font-bold">{c.reference}</div>
                        <div className="text-sm text-gray-700">{c.clients?.nom}</div>
                      </div>
                      <StatusBadge status={c.statut} />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-sm">
                      <span className={isLate(c.date_livraison) && ok < l.length ? 'font-semibold text-brand' : ''}>
                        🚚 {formatDate(c.date_livraison)}{isLate(c.date_livraison) && ok < l.length ? ' – en retard' : ''}
                      </span>
                      <span className="font-semibold">{ok}/{l.length} lignes expédiées</span>
                    </div>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
