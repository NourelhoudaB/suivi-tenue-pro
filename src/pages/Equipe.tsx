import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useProfiles } from '../lib/queries';
import { Btn, Card, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { ROLE_LABELS } from '../lib/constants';
import type { AppRole, UserRoleRow } from '../lib/types';

export default function Equipe() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useProfiles();

  const [showCreate, setShowCreate] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<AppRole>('modeliste');
  const [extraRoles, setExtraRoles] = useState<AppRole[]>([]);
  const [actif, setActif] = useState(true);
  const [mustChangePwd, setMustChangePwd] = useState(true);

  const { data: allUserRoles = [] } = useQuery({
    queryKey: ['user_roles', 'all'],
    queryFn: async () => {
      const { data, error } = await supabase.from('user_roles').select('user_id, role');
      if (error) return [] as UserRoleRow[];
      return (data ?? []) as UserRoleRow[];
    },
  });

  const createAccount = useMutation({
    mutationFn: async () => {
      if (!fullName.trim()) throw new Error('Indiquez le nom complet');
      if (!email.trim() || !email.includes('@')) throw new Error('Indiquez une adresse e-mail valide');
      if (password.length < 6) throw new Error('Mot de passe trop court (6 caractères minimum)');

      const { error } = await supabase.rpc('admin_create_user', {
        p_email: email.trim().toLowerCase(),
        p_password: password,
        p_full_name: fullName.trim(),
        p_role: role,
        p_phone: phone.trim() || null,
        p_actif: actif,
        p_extra_roles: extraRoles.filter((r) => r !== role),
        p_must_change_password: mustChangePwd,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profiles'] });
      qc.invalidateQueries({ queryKey: ['user_roles'] });
      toast(`Compte créé pour ${fullName.trim()} ✔`, 'ok');
      setFullName('');
      setEmail('');
      setPassword('');
      setPhone('');
      setExtraRoles([]);
      setActif(true);
      setMustChangePwd(true);
      setShowCreate(false);
    },
    onError: (e: Error) => toast(e.message, 'err'),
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

  const allRoles: AppRole[] = (Object.keys(ROLE_LABELS) as AppRole[]).filter((r) => r !== 'semi_fini');

  return (
    <div className="flex flex-col gap-3">
      <PageTitle
        right={
          <Btn onClick={() => setShowCreate((v) => !v)} className="!min-h-[42px] text-xs">
            {showCreate ? 'Fermer' : '+ Nouveau compte'}
          </Btn>
        }
      >
        Équipe & accès
      </PageTitle>

      {showCreate && (
        <Card className="border-2 border-brand">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              createAccount.mutate();
            }}
          >
            <h2 className="font-serif text-lg font-bold text-ink">Créer un compte utilisateur</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                placeholder="Nom complet * (ex: Modéliste 1)"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
              <Input
                type="email"
                placeholder="Adresse e-mail * (ex: modeliste1@tenuepro.tn)"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <Input
                type="password"
                placeholder="Mot de passe * (min. 6 caractères)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={6}
                required
              />
              <Input
                placeholder="Téléphone (optionnel)"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-600">Rôle principal</label>
              <Select
                value={role}
                onChange={(e) => {
                  const next = e.target.value as AppRole;
                  setRole(next);
                  setExtraRoles((prev) => prev.filter((r) => r !== next));
                }}
                className="w-full"
              >
                {allRoles.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </Select>
            </div>

            <div>
              <div className="mb-1 text-xs font-semibold text-gray-600">Rôles secondaires (optionnel)</div>
              <div className="flex flex-wrap gap-1.5">
                {allRoles.filter((r) => r !== role).map((r) => {
                  const active = extraRoles.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() =>
                        setExtraRoles((prev) => (active ? prev.filter((x) => x !== r) : [...prev, r]))
                      }
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${active ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-surface text-gray-600'}`}
                    >
                      {active ? '✔ ' : '+ '}{ROLE_LABELS[r]}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                className="h-5 w-5 accent-red-600"
                checked={actif}
                onChange={(e) => setActif(e.target.checked)}
              />
              Activer le compte immédiatement
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                className="h-5 w-5 accent-red-600"
                checked={mustChangePwd}
                onChange={(e) => setMustChangePwd(e.target.checked)}
              />
              Forcer le changement de mot de passe à la première connexion
            </label>

            <Btn type="submit" disabled={createAccount.isPending} block>
              {createAccount.isPending ? 'Création…' : '✔ Créer le compte'}
            </Btn>
          </form>
        </Card>
      )}

      <p className="text-xs text-gray-600">
        Un compte possède un rôle principal et peut cumuler des rôles secondaires (ex. Modéliste + Traceur).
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
              {!allRoles.includes(p.role) && (
                <option value={p.role}>{ROLE_LABELS[p.role]} (ancien rôle)</option>
              )}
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
