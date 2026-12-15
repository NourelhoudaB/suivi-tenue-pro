import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { Commande, Statut } from '../lib/types';
import { Card, Empty, Input, PageTitle, Select, Spinner, StatusBadge } from '../components/ui';
import { IconFilter, IconUpload } from '../components/Icons';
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
  const [showFilters, setShowFilters] = useState(false);
  const [client, setClient] = useState('');
  const [statut, setStatut] = useState('');
  const [exp, setExp] = useState('');
  const [du, setDu] = useState('');
  const [au, setAu] = useState('');

  const activeFilters = [client, statut, exp, du, au].filter(Boolean).length;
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
    <div className="flex flex-col gap-4">
      <PageTitle
        right={canImport && (
          <Link to="/import" className="flex min-h-[44px] items-center gap-1.5 rounded bg-brand px-3.5 text-sm font-semibold text-white hover:bg-brand-dark">
            <IconUpload width={16} height={16} /> Importer
          </Link>
        )}
      >
        Commandes
      </PageTitle>

      <div className="flex gap-2">
        <Input className="flex-1" type="search" placeholder="Rechercher client ou référence…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          className={`flex min-h-[48px] items-center gap-1.5 rounded border px-3 text-sm font-semibold ${
            showFilters || activeFilters ? 'border-brand bg-red-50 text-brand' : 'border-gray-300 bg-white text-gray-700'
          }`}
        >
          <IconFilter width={16} height={16} />
          Filtres{activeFilters > 0 ? ` (${activeFilters})` : ''}
        </button>
      </div>

      {showFilters && (
        <Card className="grid grid-cols-2 gap-2.5 bg-surface">
          <Select value={client} onChange={(e) => setClient(e.target.value)} aria-label="Client">
            <option value="">Tous les clients</option>{clients.map((c) => <option key={c}>{c}</option>)}
          </Select>
          <Select value={statut} onChange={(e) => setStatut(e.target.value)} aria-label="Statut">
            <option value="">Tous statuts</option>
            {(Object.keys(STATUT_LABELS) as Statut[]).map((s) => <option key={s} value={s}>{STATUT_LABELS[s]}</option>)}
          </Select>
          <Select className="col-span-2" value={exp} onChange={(e) => setExp(e.target.value)} aria-label="Expédition">
            <option value="">Expédié ou non</option><option value="oui">Entièrement expédié</option><option value="non">Reste à expédier</option>
          </Select>
          <label className="text-xs text-gray-600">Livraison du<Input type="date" className="mt-1 w-full" value={du} onChange={(e) => setDu(e.target.value)} /></label>
          <label className="text-xs text-gray-600">au<Input type="date" className="mt-1 w-full" value={au} onChange={(e) => setAu(e.target.value)} /></label>
          {activeFilters > 0 && (
            <button type="button" onClick={() => { setClient(''); setStatut(''); setExp(''); setDu(''); setAu(''); }} className="col-span-2 text-xs font-semibold text-brand underline">
              Réinitialiser les filtres
            </button>
          )}
        </Card>
      )}

      {isLoading ? <Spinner /> : list.length === 0 ? <Empty /> : (
        <ul className="flex flex-col gap-2.5">
          {list.map((c) => {
            const l = c.commande_lignes ?? [];
            const ok = l.filter((x) => x.expedie).length;
            const late = isLate(c.date_livraison) && ok < l.length;
            return (
              <li key={c.id}>
                <Link to={`/commandes/${c.id}`}>
                  <Card className={`transition-colors hover:border-brand ${late ? 'border-l-4 border-l-brand' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-serif text-lg font-bold text-ink">{c.reference}</div>
                        <div className="text-sm text-gray-600">{c.clients?.nom}</div>
                      </div>
                      <StatusBadge status={c.statut} />
                    </div>
                    <div className="mt-2.5 flex items-center justify-between border-t border-gray-100 pt-2 text-xs">
                      <span className={late ? 'font-semibold text-brand' : 'text-gray-500'}>
                        Livraison : {formatDate(c.date_livraison)}{late ? ' · en retard' : ''}
                      </span>
                      <span className="font-semibold text-ink">{ok}/{l.length} expédiée(s)</span>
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
