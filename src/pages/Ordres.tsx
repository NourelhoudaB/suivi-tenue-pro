import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useProfiles } from '../lib/queries';
import { updateRow } from '../lib/offline';
import type { Etape, Histo, Ordre, Priorite, Statut } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Seg, Spinner, StageTag, StatusBadge } from '../components/ui';
import { ORDRE_SELECT } from '../components/Ordre';
import { useToast } from '../components/Toast';
import { PRIORITE_LABELS, STAGES, STAGE_LABELS, STATUT_LABELS } from '../lib/constants';
import { formatDateTime, isLate } from '../lib/format';

function History({ id }: { id: string }) {
  const { data: profils } = useProfiles();
  const { data, isLoading } = useQuery({
    queryKey: ['ordres', 'histo', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('historique').select('*').eq('ordre_id', id).order('created_at', { ascending: false }).limit(30);
      if (error) throw error;
      return data as Histo[];
    },
  });
  if (isLoading) return <Spinner />;
  return (
    <ul className="rounded bg-surface p-2 text-xs">
      {data?.map((h) => (
        <li key={h.id} className="border-b border-gray-200 py-1 last:border-0">
          <b>{formatDateTime(h.created_at)}</b> · {profils?.find((p) => p.id === h.user_id)?.full_name ?? 'système'} · {h.action}
          {h.ancienne_valeur !== null || h.nouvelle_valeur !== null ? <> : {h.ancienne_valeur ?? '∅'} → {h.nouvelle_valeur ?? '∅'}</> : null}
        </li>
      ))}
    </ul>
  );
}

function OrdreRow({ o }: { o: Ordre }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: profils } = useProfiles();
  const [histo, setHisto] = useState(false);
  const team = profils?.filter((p) => p.role === o.stage && p.actif) ?? [];
  const patch = async (p: Record<string, unknown>) => {
    try { await updateRow('ordres_production', o.id, p); qc.invalidateQueries({ queryKey: ['ordres'] }); qc.invalidateQueries({ queryKey: ['file_coupe'] }); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-serif text-lg font-bold">{o.numero} <span className="text-sm font-normal text-gray-600">· {o.modeles?.code} · Qté {o.quantite}</span></div>
          <div className="text-sm text-gray-700">{o.commandes?.clients?.nom} · {o.commandes?.reference}</div>
        </div>
        <div className="flex flex-col items-end gap-1"><StageTag stage={o.stage} /><StatusBadge status={o.status} /></div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-gray-600">Assigné à
          <Select className="w-full text-base" value={o.assigned_to ?? ''} onChange={(e) => patch({ assigned_to: e.target.value || null })} disabled={o.status === 'termine' && o.stage === 'semi_fini'}>
            <option value="">— Non assigné —</option>{team.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </Select></label>
        <label className={`text-xs ${isLate(o.due_date) && o.status !== 'termine' ? 'text-brand' : 'text-gray-600'}`}>Échéance
          <Input type="date" className="w-full text-base" value={o.due_date ?? ''} onChange={(e) => patch({ due_date: e.target.value || null })} /></label>
      </div>
      <Seg value={o.priority} onChange={(p: Priorite) => patch({ priority: p })}
        options={(Object.keys(PRIORITE_LABELS) as Priorite[]).map((p) => ({ v: p, label: PRIORITE_LABELS[p] }))} />
      <Btn variant="ghost" onClick={() => setHisto(!histo)}>🕘 Historique {histo ? '▲' : '▼'}</Btn>
      {histo && <History id={o.id} />}
    </Card>
  );
}

export default function Ordres() {
  const [stage, setStage] = useState<'' | Etape>('');
  const [statut, setStatut] = useState('');
  const [q, setQ] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['ordres', 'tous'],
    queryFn: async () => {
      const { data, error } = await supabase.from('ordres_production').select(ORDRE_SELECT).order('due_date', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as unknown as Ordre[];
    },
  });
  const list = (data ?? []).filter((o) =>
    (!stage || o.stage === stage) && (!statut || o.status === statut) &&
    (!q || `${o.numero} ${o.commandes?.reference} ${o.commandes?.clients?.nom} ${o.modeles?.code}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Suivi des ordres</PageTitle>
      <Input type="search" placeholder={'Rechercher…'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
      <div className="grid grid-cols-2 gap-2">
        <Select value={stage} onChange={(e) => setStage(e.target.value as Etape | '')} aria-label="Étape">
          <option value="">Toutes les étapes</option>{STAGES.map((s) => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}
        </Select>
        <Select value={statut} onChange={(e) => setStatut(e.target.value)} aria-label="Statut">
          <option value="">Tous statuts</option>{(Object.keys(STATUT_LABELS) as Statut[]).map((s) => <option key={s} value={s}>{STATUT_LABELS[s]}</option>)}
        </Select>
      </div>
      {isLoading ? <Spinner /> : list.length === 0 ? <Empty /> : list.map((o) => <OrdreRow key={`${o.id}${o.stage}${o.status}${o.assigned_to}`} o={o} />)}
    </div>
  );
}
