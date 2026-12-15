import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow, usePatched } from '../lib/offline';
import type { Etape, Ordre } from '../lib/types';
import { Empty, PageTitle, Spinner, Stepper } from '../components/ui';
import { OrdreCard, ORDRE_SELECT, StatusActions, useCanAct } from '../components/Ordre';
import { useToast } from '../components/Toast';

/** Ordres d'une étape : un ouvrier voit ses ordres, un responsable voit tout. */
export function useOrdresEtape(stage: Etape) {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ['ordres', 'stage', stage, profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      let q = supabase.from('ordres_production').select(ORDRE_SELECT).eq('stage', stage);
      if (profile && !['admin', 'responsable'].includes(profile.role)) q = q.eq('assigned_to', profile.id);
      const { data, error } = await q.order('due_date', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as unknown as Ordre[];
    },
  });
}

function PlisBlock({ o }: { o: Ordre }) {
  const qc = useQueryClient();
  const toast = useToast();
  const row = usePatched('ordres_production', o);
  const [plis, setPlis] = useState(row.nb_plis ?? 0);
  const canAct = useCanAct(o.assigned_to);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const change = (n: number) => {
    setPlis(n);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      try { await updateRow('ordres_production', o.id, { nb_plis: n }); qc.invalidateQueries({ queryKey: ['ordres'] }); }
      catch (e) { toast((e as Error).message, 'err'); }
    }, 600);
  };

  return (
    <>
      {row.status === 'en_cours' && (
        <div className="rounded bg-surface p-3">
          <div className="mb-2 text-center text-sm font-semibold">{`Nombre de plis`}</div>
          <Stepper value={plis} onChange={change} />
        </div>
      )}
      {row.status === 'termine' && <p className="text-center text-sm">Plis enregistrés : <b>{row.nb_plis}</b></p>}
      <StatusActions id={o.id} status={o.status} extra={{ nb_plis: plis }} canFinish={plis > 0} disabled={!canAct}
        finishLabel={plis > 0 ? `Terminer ✔ (${plis} plis)` : 'Indiquez les plis pour terminer'} />
    </>
  );
}

export default function Matelassage() {
  const { data, isLoading } = useOrdresEtape('matelassage');
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Matelassage</PageTitle>
      {isLoading ? <Spinner /> : !data?.length ? <Empty text="Aucun ordre assigné pour le moment" /> :
        data.map((o) => <OrdreCard key={o.id} o={o}><PlisBlock o={o} /></OrdreCard>)}
    </div>
  );
}
