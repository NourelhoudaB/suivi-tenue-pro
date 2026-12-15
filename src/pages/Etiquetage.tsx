import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { Bundle, Ordre } from '../lib/types';
import { Btn, Empty, PageTitle, Spinner, Stepper } from '../components/ui';
import { OrdreCard, StatusActions, useCanAct } from '../components/Ordre';
import { useToast } from '../components/Toast';
import { usePatched } from '../lib/offline';
import { useOrdresEtape } from './Matelassage';

function Bundles({ o }: { o: Ordre }) {
  const qc = useQueryClient();
  const toast = useToast();
  const row = usePatched('ordres_production', o);
  const canAct = useCanAct(o.assigned_to);
  const [par, setPar] = useState(20);
  const [busy, setBusy] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ['bundles', o.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('bundles').select('*').eq('ordre_id', o.id).order('numero');
      if (error) throw error;
      return data as Bundle[];
    },
  });
  const generer = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('generer_bundles', { p_ordre: o.id, p_par_bundle: par });
    setBusy(false);
    if (error) toast(error.message, 'err');
    else { toast('Tickets générés ✔'); qc.invalidateQueries({ queryKey: ['bundles'] }); }
  };
  if (isLoading) return <Spinner />;
  const has = !!data?.length;
  return (
    <>
      {row.status === 'en_cours' && !has && (
        <div className="rounded bg-surface p-3">
          <div className="mb-2 text-center text-sm font-semibold">Pièces par bundle</div>
          <Stepper value={par} onChange={setPar} min={1} max={500} />
          <Btn className="mt-3 w-full" disabled={busy || !canAct} onClick={generer}>🏷️ Générer les tickets</Btn>
        </div>
      )}
      {has && (
        <div className="rounded bg-surface p-3">
          <div className="mb-2 font-semibold">{data!.length} bundle(s) – {data!.reduce((s, b) => s + b.quantite, 0)} pièces</div>
          <ul className="grid grid-cols-2 gap-1 text-sm">
            {data!.map((b) => <li key={b.id} className="rounded bg-white px-2 py-1">{b.numero.split('-').slice(-1)[0]} · {b.taille} · <b>{b.quantite}</b></li>)}
          </ul>
          <Link to={`/ticket/${o.id}`} className="mt-3 flex min-h-[48px] items-center justify-center rounded border-2 border-brand font-semibold text-brand">🖨 Imprimer les tickets (QR)</Link>
        </div>
      )}
      <StatusActions id={o.id} status={o.status} disabled={!canAct} canFinish={has}
        finishLabel={has ? 'Terminer → transférer au semi-fini ➜' : 'Générez les tickets pour terminer'} />
    </>
  );
}

export default function Etiquetage() {
  const { data, isLoading } = useOrdresEtape('etiquetage');
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Étiquetage</PageTitle>
      {isLoading ? <Spinner /> : !data?.length ? <Empty text="Aucun ordre assigné pour le moment" /> :
        data.map((o) => <OrdreCard key={o.id} o={o}><Bundles o={o} /></OrdreCard>)}
    </div>
  );
}

