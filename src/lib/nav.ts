import type { AppRole } from './types';

export type NavIcon = 'home' | 'box' | 'layers' | 'chart' | 'bell' | 'truck' | 'calc' | 'check' | 'qr' | 'stock';
export interface NavItem { to: string; label: string; icon: NavIcon }

const A: NavItem = { to: '/', label: 'Accueil', icon: 'home' };
const ALERTES: NavItem = { to: '/alertes', label: 'Alertes', icon: 'bell' };

export const NAV: Record<AppRole, NavItem[]> = {
  admin: [A, { to: '/commandes', label: 'Commandes', icon: 'box' }, { to: '/ordres', label: 'Ordres', icon: 'layers' }, { to: '/tableau', label: 'Tableau', icon: 'chart' }, ALERTES],
  responsable: [A, { to: '/commandes', label: 'Commandes', icon: 'box' }, { to: '/ordres', label: 'Ordres', icon: 'layers' }, { to: '/tableau', label: 'Tableau', icon: 'chart' }, ALERTES],
  commercial: [A, { to: '/commandes', label: 'Commandes', icon: 'box' }, { to: '/a-expedier', label: 'À expédier', icon: 'truck' }, { to: '/besoin', label: 'Besoin', icon: 'calc' }, ALERTES],
  matelassage: [A, { to: '/etape/matelassage', label: 'Poste', icon: 'layers' }, { to: '/taches', label: 'Mes tâches', icon: 'check' }, ALERTES],
  coupe: [A, { to: '/etape/coupe', label: 'File coupe', icon: 'layers' }, { to: '/taches', label: 'Mes tâches', icon: 'check' }, ALERTES],
  etiquetage: [A, { to: '/etape/etiquetage', label: 'Poste', icon: 'layers' }, { to: '/taches', label: 'Mes tâches', icon: 'check' }, ALERTES],
  semi_fini: [A, { to: '/etape/semi_fini', label: 'Poste', icon: 'layers' }, { to: '/scan', label: 'Scanner', icon: 'qr' }, { to: '/taches', label: 'Mes tâches', icon: 'check' }, ALERTES],
  magasin_expedition: [A, { to: '/a-expedier', label: 'À expédier', icon: 'truck' }, { to: '/matieres', label: 'Stock', icon: 'stock' }, ALERTES],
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
