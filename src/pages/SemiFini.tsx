import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { Bundle } from '../lib/types';
import { Empty, PageTitle, Spinner, StatusBadge } from '../components/ui';
import { BundlePicker } from '../components/BundlePicker';

export default function SemiFini() {
  const { data, isLoading } = useQuery({
    queryKey: ['bundles', 'semi_fini'],
    queryFn: async () => {
      const { data, error } = await supabase.from('bundles')
        .select('*, ordres_production!inner(numero, stage, status, commandes(reference, clients(nom)), modeles(code))')
        .eq('ordres_production.stage', 'semi_fini').order('numero');
      if (error) throw error;
      return data as unknown as Bundle[];
    },
  });
  const groups = new Map<string, Bundle[]>();
  data?.forEach((b) => groups.set(b.ordre_id, [...(groups.get(b.ordre_id) ?? []), b]));

  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<Link to="/scan" className="flex min-h-[48px] items-center rounded bg-brand px-4 font-semibold text-white">📷 Scanner</Link>}>Semi-fini</PageTitle>
      {isLoading ? <Spinner /> : groups.size === 0 ? <Empty text="Aucun bundle en semi-fini" /> :
        [...groups.values()].map((bs) => {
          const o = bs[0].ordres_production!;
          const done = bs.filter((b) => b.sous_statut === 'termine').length;
          return (
            <section key={bs[0].ordre_id} className="flex flex-col gap-2">
              <div className="flex items-center justify-between rounded bg-surface px-3 py-2">
                <div><span className="font-serif font-bold">{o.numero}</span> <span className="text-sm text-gray-600">{o.modeles?.code} · {o.commandes?.clients?.nom}</span></div>
                <div className="flex items-center gap-2 text-sm font-semibold">{done}/{bs.length}<StatusBadge status={o.status} /></div>
              </div>
              {bs.map((b) => <BundlePicker key={b.id} b={b} />)}
            </section>
          );
        })}
    </div>
  );
}
