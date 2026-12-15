import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { Priorite, Statut } from '../lib/types';
import { Btn, Card, Empty, PageTitle, PrioTag, Seg, Spinner, StatusBadge } from '../components/ui';
import { StatusActions } from '../components/Ordre';
import { useToast } from '../components/Toast';
import { updateRow, usePatched } from '../lib/offline';
import { PRIORITE_LABELS } from '../lib/constants';
import { formatDate, isLate } from '../lib/format';

interface Row {
  id: string; numero: string; reference: string; client: string; modele_code: string; modele_nom: string;
  quantite: number; nb_plis: number | null; status: Statut; priority: Priorite; due_date: string | null;
  assigned_to: string | null; assigne_nom: string | null; position: number;
}

function Item({ r, manager, canMove, onMove }: { r: Row; manager: boolean; canMove: { up: boolean; down: boolean }; onMove: (d: number) => void }) {
  const { profile, hasRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const row = usePatched('ordres_production', { id: r.id, priority: r.priority });
  const mine = r.assigned_to === profile?.id || (!r.assigned_to && hasRole('coupe'));
  const setPrio = async (p: Priorite) => {
    try { await updateRow('ordres_production', r.id, { priority: p }); qc.invalidateQueries({ queryKey: ['file_coupe'] }); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card className={`flex gap-3 ${r.status === 'en_cours' ? 'border-2 border-orange-400' : ''}`}>
      <div className="flex w-12 flex-col items-center justify-start gap-1">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-ink font-serif text-xl font-bold text-white">{r.position}</div>
        {manager && (<>
          <button className="h-12 w-12 rounded border text-xl disabled:opacity-30" disabled={!canMove.up} onClick={() => onMove(-1)} aria-label="Monter">▲</button>
          <button className="h-12 w-12 rounded border text-xl disabled:opacity-30" disabled={!canMove.down} onClick={() => onMove(1)} aria-label="Descendre">▼</button>
        </>)}
      </div>
      <div className="flex flex-1 flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-serif text-lg font-bold">{r.numero} <span className="text-sm font-normal text-gray-600">· {r.modele_code}</span></div>
            <div className="text-sm text-gray-700">{r.client} · {r.reference}</div>
          </div>
          <StatusBadge status={r.status} />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Qté <b>{r.quantite}</b></span>
          <span>🧵 <b>{r.nb_plis ?? '—'}</b> plis</span>
          <span className={isLate(r.due_date) ? 'font-semibold text-brand' : ''}>📅 {formatDate(r.due_date)}</span>
          <PrioTag p={row.priority} />
        </div>
        <div className="text-sm text-gray-600">👤 {r.assigne_nom ?? 'Non assigné'}</div>
        {manager && <Seg value={row.priority} onChange={setPrio} options={(Object.keys(PRIORITE_LABELS) as Priorite[]).map((p) => ({ v: p, label: PRIORITE_LABELS[p] }))} />}
        {(mine || manager) && <StatusActions id={r.id} status={r.status} />}
      </div>
    </Card>
  );
}

export default function Coupe() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const manager = !!profile && ['admin', 'responsable'].includes(profile.role);
  const { data, isLoading } = useQuery({
    queryKey: ['file_coupe'],
    queryFn: async () => {
      const { data, error } = await supabase.from('file_coupe').select('*').order('position');
      if (error) throw error;
      return data as Row[];
    },
  });
  const move = async (id: string, dir: number) => {
    const { error } = await supabase.rpc('deplacer_coupe', { p_ordre: id, p_dir: dir });
    if (error) toast(error.message, 'err'); else qc.invalidateQueries({ queryKey: ['file_coupe'] });
  };
  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<span className="text-sm text-gray-600">{data?.length ?? 0} ordre(s)</span>}>File de coupe</PageTitle>
      <p className="text-sm text-gray-600">Ordres sortis du matelassage, classés par priorité puis rang.</p>
      {isLoading ? <Spinner /> : !data?.length ? <Empty text="La file est vide" /> :
        data.map((r, i) => <Item key={r.id} r={r} manager={manager} canMove={{ up: i > 0, down: i < data.length - 1 }} onMove={(d) => move(r.id, d)} />)}
      {manager && <Btn variant="ghost" onClick={() => qc.invalidateQueries({ queryKey: ['file_coupe'] })}>↻ Actualiser</Btn>}
    </div>
  );
}
