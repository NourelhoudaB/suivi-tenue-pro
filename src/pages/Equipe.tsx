import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useProfiles } from '../lib/queries';
import { Card, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { ROLE_LABELS } from '../lib/constants';
import type { AppRole } from '../lib/types';

export default function Equipe() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useProfiles();
  const save = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { role?: AppRole; actif?: boolean } }) => {
      const { error } = await supabase.from('profiles').update(patch).eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { toast('Enregistré ✔'); qc.invalidateQueries({ queryKey: ['profiles'] }); },
    onError: (e: Error) => toast(e.message, 'err'),
  });
  if (isLoading) return <Spinner />;
  return (
    <div className="flex flex-col gap-3">
      <PageTitle>Équipe & accès</PageTitle>
      <p className="text-sm text-gray-600">Les nouveaux comptes sont inactifs tant qu'ils ne sont pas activés ici.</p>
      {data?.map((p) => (
        <Card key={p.id} className={`flex flex-col gap-2 ${p.actif ? '' : 'border-2 border-brand'}`}>
          <div className="font-serif font-bold">{p.full_name || '(sans nom)'}</div>
          <Select value={p.role} onChange={(e) => save.mutate({ id: p.id, patch: { role: e.target.value as AppRole } })} aria-label="Rôle">
            {(Object.keys(ROLE_LABELS) as AppRole[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </Select>
          <label className="flex min-h-[48px] items-center gap-3 font-semibold">
            <input type="checkbox" className="h-6 w-6 accent-red-600" checked={p.actif} onChange={(e) => save.mutate({ id: p.id, patch: { actif: e.target.checked } })} />
            Compte actif
          </label>
        </Card>
      ))}
    </div>
  );
}
