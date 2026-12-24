import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';
import { useAuth } from './auth';
import type { Profile, Tache } from './types';

export function useProfiles(enabled = true) {
  return useQuery({
    queryKey: ['profiles'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').order('full_name');
      if (error) throw error;
      return data as Profile[];
    },
  });
}

export const TACHE_SELECT =
  '*, ordres_production(id, numero, quantite, nb_plis, stage, status, commandes(reference, clients(nom)), modeles(code, nom))';

export function useMyTaches() {
  const { session } = useAuth();
  const uid = session?.user.id;
  return useQuery({
    queryKey: ['taches', uid],
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from('taches').select(TACHE_SELECT)
        .eq('assigned_to', uid!).order('updated_at', { ascending: false });
      if (error) throw error;
      return data as unknown as Tache[];
    },
  });
}

export function count<T extends { status: string }>(list: T[] | undefined, s: string) {
  return list?.filter((x) => x.status === s).length ?? 0;
}
