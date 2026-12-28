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
  missions_jour: ['missions_jour', 'dashboard'],
  demandes_manque_ordo: ['demandes_manque_ordo', 'ordo_visibilite_kpis', 'dashboard'],
  commande_notes: ['commande_notes', 'commandes', 'taches_jour'],
  stock_receptions: ['stock_receptions', 'stock_receptions_historique', 'commandes'],
  stock_receptions_historique: ['stock_receptions_historique'],
  sorties_tissu: ['sorties_tissu'],
  demandes_tissu: ['demandes_tissu', 'ordo_visibilite_kpis'],
  chaine_fins_taches: ['chaine_fins_taches', 'commandes'],
  chaine_receptions: ['chaine_receptions'],
  rd_express_pauses: ['rd_express_pauses', 'commandes', 'ordo_visibilite_kpis', 'dashboard'],
  commandes_devis: ['commandes_devis', 'dashboard'],
  referentiel_matieres_premieres: ['referentiel_matieres_premieres'],
  inventaire_magasin_mp: ['inventaire_magasin_mp', 'inventaire_magasin_mp_historique', 'referentiel_matieres_premieres'],
  sav_client_tickets: ['sav_client_tickets'],
  profiles: ['profiles'],
};

/** Realtime : toute modification invalide les requêtes concernées (regroupées sur 250ms pour éviter les rafales). */
export function useRealtimeSync() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const uid = session?.user.id ?? null;
  useEffect(() => {
    if (!uid) return;
    const pendingKeys = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleInvalidate = (keys: string[]) => {
      keys.forEach((k) => pendingKeys.add(k));
      if (timer) return;
      timer = setTimeout(() => {
        const batch = Array.from(pendingKeys);
        pendingKeys.clear();
        timer = null;
        if (batch.length) {
          qc.invalidateQueries({ predicate: (q) => batch.includes(String(q.queryKey[0])) });
        }
      }, 250);
    };
    let ch = supabase.channel('rt-suivi');
    for (const [table, keys] of Object.entries(MAP)) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        scheduleInvalidate(keys);
      });
    }
    ch.subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(ch);
    };
  }, [qc, uid]);
}

/** Resynchronise la file hors-ligne dès le retour du réseau. */
export function useOfflineSync() {
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => {
    const run = async () => {
      const { errors, processed } = await flushQueue();
      errors.forEach((e) => toast(`Synchronisation refusée : ${e}`, 'err'));
      if (processed > 0) qc.invalidateQueries();
    };
    window.addEventListener('online', run);
    void run();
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
  const { profile, hasAnyRole } = useAuth();
  useEffect(() => {
    if (!profile || !navigator.onLine) return;
    if (!hasAnyRole(['admin', 'responsable', 'ordo', 'commercial', 'responsable_stock'])) return;
    try {
      if (sessionStorage.getItem('stp_late_alerts')) return;
    } catch {
      return;
    }
    let cancelled = false;
    const calls: PromiseLike<{ error: unknown }>[] = [
      supabase.rpc('generer_alertes_retard'),
    ];
    if (hasAnyRole(['admin', 'responsable', 'ordo'])) {
      calls.push(
        supabase.rpc('generer_alertes_plan_jour'),
        supabase.rpc('generer_alertes_reclamations'),
      );
    }
    void Promise.allSettled(calls).then((results) => {
      if (cancelled) return;
      const anySuccess = results.some((r) => r.status === 'fulfilled' && !r.value.error);
      if (anySuccess) {
        try { sessionStorage.setItem('stp_late_alerts', '1'); } catch { /* ignore */ }
        qc.invalidateQueries({ queryKey: ['notifications'] });
      }
    });
    return () => { cancelled = true; };
  }, [profile, hasAnyRole, qc]);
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
