import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useProfiles } from '../lib/queries';
import { Card, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { ROLE_LABELS } from '../lib/constants';
import type { AppRole, UserRoleRow } from '../lib/types';

export default function Equipe() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useProfiles();

  const { data: allUserRoles = [] } = useQuery({
    queryKey: ['user_roles', 'all'],
    queryFn: async () => {
      const { data, error } = await supabase.from('user_roles').select('user_id, role');
      if (error) return [] as UserRoleRow[];
      return (data ?? []) as UserRoleRow[];
    },
  });

  const save = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { role?: AppRole; actif?: boolean } }) => {
      const { error } = await supabase.from('profiles').update(patch).eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      toast('Enregistré ✔');
      qc.invalidateQueries({ queryKey: ['profiles'] });
      qc.invalidateQueries({ queryKey: ['user_roles'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const toggleExtraRole = useMutation({
    mutationFn: async ({ userId, role, checked }: { userId: string; role: AppRole; checked: boolean }) => {
      if (checked) {
        const { error } = await supabase.from('user_roles').upsert({ user_id: userId, role });
        if (error) throw error;
      } else {
        const { error } = await supabase.from('user_roles').delete().eq('user_id', userId).eq('role', role);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['user_roles'] });
      toast('Rôles mis à jour', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (isLoading) return <Spinner />;

  const allRoles = Object.keys(ROLE_LABELS) as AppRole[];

  return (
    <div className="flex flex-col gap-3">
      <PageTitle>Équipe & accès</PageTitle>
      <p className="text-xs text-gray-600">
        Un compte possède un rôle principal et peut cumuler des rôles secondaires (ex. Étiquetage + Responsable).
      </p>
      {data?.map((p) => {
        const userRoleSet = new Set<AppRole>([
          p.role,
          ...allUserRoles.filter((ur) => ur.user_id === p.id).map((ur) => ur.role),
        ]);
        return (
          <Card key={p.id} className={`flex flex-col gap-2.5 ${p.actif ? '' : 'border-2 border-brand'}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="font-serif font-bold">{p.full_name || '(sans nom)'}</div>
              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox" className="h-5 w-5 accent-red-600" checked={p.actif}
                  onChange={(e) => save.mutate({ id: p.id, patch: { actif: e.target.checked } })}
                />
                Actif
              </label>
            </div>

            <Select
              value={p.role}
              onChange={(e) => save.mutate({ id: p.id, patch: { role: e.target.value as AppRole } })}
              aria-label="Rôle principal"
            >
              {allRoles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]} (principal)</option>)}
            </Select>

            <div className="flex flex-wrap gap-1.5">
              {allRoles.filter((r) => r !== p.role).map((r) => {
                const active = userRoleSet.has(r);
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => toggleExtraRole.mutate({ userId: p.id, role: r, checked: !active })}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${active ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-surface text-gray-600'}`}
                  >
                    {active ? '✔ ' : '+ '}{ROLE_LABELS[r]}
                  </button>
                );
              })}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
