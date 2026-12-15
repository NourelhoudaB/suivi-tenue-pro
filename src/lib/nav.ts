import type { AppRole } from './types';

export interface NavItem { to: string; label: string; icon: string }

const A: NavItem = { to: '/', label: 'Accueil', icon: '🏠' };
const ALERTES: NavItem = { to: '/alertes', label: 'Alertes', icon: '🔔' };

export const NAV: Record<AppRole, NavItem[]> = {
  admin: [A, { to: '/commandes', label: 'Commandes', icon: '📦' }, { to: '/ordres', label: 'Ordres', icon: '🧵' }, { to: '/tableau', label: 'Tableau', icon: '📊' }, ALERTES],
  responsable: [A, { to: '/commandes', label: 'Commandes', icon: '📦' }, { to: '/ordres', label: 'Ordres', icon: '🧵' }, { to: '/tableau', label: 'Tableau', icon: '📊' }, ALERTES],
  commercial: [A, { to: '/commandes', label: 'Commandes', icon: '📦' }, { to: '/a-expedier', label: 'À expédier', icon: '🚚' }, { to: '/besoin', label: 'Besoin', icon: '🧮' }, ALERTES],
  matelassage: [A, { to: '/etape/matelassage', label: 'Matelassage', icon: '🧵' }, { to: '/taches', label: 'Mes tâches', icon: '✅' }, ALERTES],
  coupe: [A, { to: '/etape/coupe', label: 'File coupe', icon: '✂️' }, { to: '/taches', label: 'Mes tâches', icon: '✅' }, ALERTES],
  etiquetage: [A, { to: '/etape/etiquetage', label: 'Étiquetage', icon: '🏷️' }, { to: '/taches', label: 'Mes tâches', icon: '✅' }, ALERTES],
  semi_fini: [A, { to: '/etape/semi_fini', label: 'Semi-fini', icon: '📥' }, { to: '/scan', label: 'Scan', icon: '📷' }, { to: '/taches', label: 'Mes tâches', icon: '✅' }, ALERTES],
  magasin_expedition: [A, { to: '/a-expedier', label: 'À expédier', icon: '🚚' }, { to: '/matieres', label: 'Stock', icon: '🗃️' }, ALERTES],
};

/** Accès aux routes (en plus de la RLS côté base) */
export const ROUTE_ROLES: Record<string, AppRole[]> = {
  commandes: ['admin', 'responsable', 'commercial', 'magasin_expedition'],
  import: ['admin', 'responsable', 'commercial'],
  aExpedier: ['admin', 'responsable', 'commercial', 'magasin_expedition'],
  besoin: ['admin', 'responsable', 'commercial', 'magasin_expedition'],
  matieres: ['admin', 'responsable', 'magasin_expedition'],
  ordres: ['admin', 'responsable'],
  tableau: ['admin', 'responsable'],
  equipe: ['admin'],
  taches: ['matelassage', 'coupe', 'etiquetage', 'semi_fini', 'responsable', 'admin'],
};
