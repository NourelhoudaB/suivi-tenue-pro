import { useEffect, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { flushQueue } from './offline';
import { useToast } from '../components/Toast';
import { useAuth } from './auth';
import type { Notif } from './types';

const MAP: Record<string, string[]> = {
  commandes: ['commandes', 'a_expedier', 'dashboard'],
  commande_lignes: ['commandes', 'a_expedier', 'besoin'],
  ordres_production: ['ordres', 'file_coupe', 'dashboard', 'taches', 'bundles', 'commandes'],
  taches: ['taches', 'dashboard'],
  bundles: ['bundles', 'ordres'],
  notifications: ['notifications'],
  stock_matieres: ['stock', 'besoin'],
  taches_jour: ['taches_jour', 'rapports_journaliers', 'commandes'],
  tache_details: ['taches_jour', 'commandes'],
  task_images: ['taches_jour', 'task_images'],
  comptes_rendus: ['taches_jour', 'rapports_journaliers'],
  rapports_journaliers: ['rapports_journaliers'],
  reclamations: ['reclamations'],
  reclamation_lignes: ['reclamations'],
  restes_stock: ['restes_stock'],
  semi_fini_stock: ['semi_fini_stock'],
  semi_fini_mouvements: ['semi_fini_mouvements'],
  reservations_stock: ['reservations_stock', 'stock_dashboard_kpis', 'commandes'],
  produits_finis_stock: ['produits_finis_stock', 'stock_dashboard_kpis'],
  mouvements_stock: ['mouvements_stock'],
  sous_traitants: ['sous_traitants'],
  user_roles: ['user_roles'],
  conceptions_logo: ['conceptions_logo'],
  rd_collections: ['rd_collections'],
  rd_collection_versions: ['rd_collections'],
  commande_echanges: ['commande_echanges'],
  missions_jour: ['missions_jour'],
  demandes_manque_ordo: ['demandes_manque_ordo'],
};

/** Realtime : toute modification invalide les requêtes concernées (listes et tableau de bord vivants). */
export function useRealtimeSync() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const uid = session?.user.id ?? null;
  useEffect(() => {
    if (!uid) return;
    let ch = supabase.channel('rt-suivi');
    for (const [table, keys] of Object.entries(MAP)) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        qc.invalidateQueries({ predicate: (q) => keys.includes(String(q.queryKey[0])) });
      });
    }
    ch.subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [qc, uid]);
}

/** Resynchronise la file hors-ligne dès le retour du réseau. */
export function useOfflineSync() {
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => {
    const run = async () => {
      const errors = await flushQueue();
      errors.forEach((e) => toast(`Synchronisation refusée : ${e}`, 'err'));
      qc.invalidateQueries();
    };
    window.addEventListener('online', run);
    run();
    return () => window.removeEventListener('online', run);
  }, [qc, toast]);
}

export function useNotifications() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ['notifications', session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase.from('notifications').select('*')
        .order('created_at', { ascending: false }).limit(100);
      if (error) throw error;
      return data as Notif[];
    },
  });
}

/** Génère (une fois par session) les alertes d'expédition en retard et du Plan du jour. */
export function useLateAlerts() {
  const qc = useQueryClient();
  const { profile } = useAuth();
  useEffect(() => {
    if (!profile || !navigator.onLine) return;
    if (!['admin', 'responsable', 'commercial', 'responsable_stock'].includes(profile.role)) return;
    if (sessionStorage.getItem('stp_late_alerts')) return;
    sessionStorage.setItem('stp_late_alerts', '1');
    supabase.rpc('generer_alertes_retard').then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
    if (profile.role === 'admin' || profile.role === 'responsable') {
      supabase.rpc('generer_alertes_plan_jour').then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
      supabase.rpc('generer_alertes_reclamations').then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
    }
  }, [profile, qc]);
}

export function useOnline() {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); };
    },
    () => navigator.onLine,
  );
}
