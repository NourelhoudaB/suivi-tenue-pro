import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { clearOfflineQueue } from './offline';
import type { AppRole, Profile } from './types';

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  roles: AppRole[];
  hasRole: (r: AppRole) => boolean;
  hasAnyRole: (rs: AppRole[]) => boolean;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
}
const Ctx = createContext<AuthState>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();

  useEffect(() => {
    let active = true;
    let authEventSeen = false;
    supabase.auth.getSession()
      .then(({ data }) => {
        if (!active) return;
        if (!authEventSeen) setSession(data.session);
        setReady(true);
      })
      .catch(() => {
        if (active) setReady(true);
      });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      authEventSeen = true;
      if (active) setSession(s);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const uid = session?.user.id;
  const { data: profile, isLoading } = useQuery({
    queryKey: ['profile', uid],
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', uid!).maybeSingle();
      if (error) throw error;
      return (data as Profile | null) ?? null;
    },
  });

  const { data: extraRoles = [], isLoading: isLoadingRoles } = useQuery({
    queryKey: ['user_roles', uid],
    enabled: !!uid && !!profile?.actif,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_roles').select('role').eq('user_id', uid!);
      if (error) return [] as AppRole[];
      return (data ?? []).map((r: { role: AppRole }) => r.role);
    },
  });

  const roles = useMemo<AppRole[]>(() => {
    if (!profile) return [];
    return Array.from(new Set<AppRole>([profile.role, ...extraRoles]));
  }, [profile, extraRoles]);

  const hasRole = useCallback((r: AppRole) => roles.includes(r), [roles]);
  const hasAnyRole = useCallback((rs: AppRole[]) => rs.some((r) => roles.includes(r)), [roles]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (error) return 'E-mail ou mot de passe incorrect';
    const expMs = (data.session?.expires_at ?? 0) * 1000;
    if (expMs > 0 && expMs - Date.now() < 5 * 60 * 1000) {
      await supabase.auth.signOut({ scope: 'local' });
      return "L'horloge ou le fuseau horaire de ce PC est décalé(e). Activez « Définir l'heure automatiquement » (UTC+01:00 Tunis) dans Windows puis réessayez.";
    }
    return null;
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: 'local' });
    qc.clear();
    clearOfflineQueue();
    try {
      localStorage.removeItem('stp_query_cache');
      sessionStorage.removeItem('stp_late_alerts');
    } catch {
      // ignore storage errors
    }
  }, [qc]);

  const loading = !ready || (!!uid && isLoading) || (!!uid && !!profile?.actif && isLoadingRoles);

  const value = useMemo<AuthState>(() => ({
    session,
    profile: profile ?? null,
    roles,
    hasRole,
    hasAnyRole,
    loading,
    signIn,
    signOut,
  }), [session, profile, roles, hasRole, hasAnyRole, loading, signIn, signOut]);

  return (
    <Ctx.Provider value={value}>
      {children}
    </Ctx.Provider>
  );
}
