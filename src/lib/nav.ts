import type { AppRole } from './types';

export type NavIcon = 'home' | 'box' | 'layers' | 'chart' | 'bell' | 'truck' | 'calc' | 'check' | 'qr' | 'stock' | 'calendar' | 'report';
export interface NavItem { to: string; label: string; icon: NavIcon }

const A: NavItem = { to: '/', label: 'Accueil', icon: 'home' };
const ALERTES: NavItem = { to: '/alertes', label: 'Alertes', icon: 'bell' };
const MA_JOURNEE: NavItem = { to: '/ma-journee', label: 'Ma journée', icon: 'calendar' };

export const NAV: Record<AppRole, NavItem[]> = {
  admin: [A, { to: '/plan-du-jour', label: 'Ordres jour', icon: 'calendar' }, { to: '/bilan', label: 'Comptes rendus', icon: 'report' }, ALERTES],
  responsable: [A, { to: '/plan-du-jour', label: 'Ordres jour', icon: 'calendar' }, { to: '/bilan', label: 'Comptes rendus', icon: 'report' }, ALERTES],
  commercial: [A, { to: '/nouvelle-commande', label: '+ Commande', icon: 'box' }, { to: '/suivi-commandes', label: 'Suivi', icon: 'chart' }, ALERTES],
  modeliste: [A, MA_JOURNEE, { to: '/etape/modeliste', label: 'Modéliste', icon: 'layers' }, ALERTES],
  traceur: [A, MA_JOURNEE, { to: '/etape/traceur', label: 'Fiche Tracé', icon: 'layers' }, ALERTES],
  matelassage: [A, MA_JOURNEE, { to: '/etape/matelassage', label: 'Poste', icon: 'layers' }, ALERTES],
  coupe: [A, MA_JOURNEE, { to: '/etape/coupe', label: 'File coupe', icon: 'layers' }, ALERTES],
  etiquetage: [A, { to: '/etape/etiquetage', label: 'Étiquetage', icon: 'layers' }, { to: '/etape/semi_fini', label: 'Semi-fini', icon: 'stock' }, { to: '/reclamations', label: 'Réclam.', icon: 'report' }, ALERTES],
  semi_fini: [A, { to: '/etape/semi_fini', label: 'Stock SF', icon: 'stock' }, MA_JOURNEE, ALERTES],
  responsable_stock: [A, { to: '/suivi-commandes', label: 'Commandes', icon: 'chart' }, { to: '/reservations', label: 'Réserv.', icon: 'stock' }, { to: '/besoin', label: 'Besoin', icon: 'calc' }, { to: '/a-expedier', label: 'Livraison', icon: 'truck' }],
  responsable_impression: [A, { to: '/etape/impression', label: 'Impression', icon: 'layers' }, MA_JOURNEE, ALERTES],
  responsable_picage: [A, { to: '/etape/picage', label: 'Picage', icon: 'layers' }, MA_JOURNEE, ALERTES],
  responsable_broderie: [A, { to: '/etape/broderie', label: 'Broderie', icon: 'layers' }, MA_JOURNEE, ALERTES],
  responsable_rd_express: [A, { to: '/etape/rd-express', label: 'R&D / Express', icon: 'check' }, { to: '/suivi-commandes', label: 'Suivi', icon: 'chart' }, ALERTES],
};

/** Accès aux routes (en plus de la RLS côté base) */
export const ROUTE_ROLES: Record<string, AppRole[]> = {
  import: ['admin', 'responsable', 'commercial'],
  aExpedier: ['admin', 'responsable', 'commercial', 'responsable_stock'],
  besoin: ['admin', 'responsable', 'responsable_stock', 'traceur'],
  matieres: ['admin', 'responsable', 'responsable_stock'],
  ordres: ['admin', 'responsable'],
  tableau: ['admin', 'responsable'],
  equipe: ['admin'],
  taches: ['modeliste', 'traceur', 'matelassage', 'coupe', 'etiquetage', 'semi_fini', 'responsable_impression', 'responsable_picage', 'responsable_broderie', 'responsable_stock', 'responsable', 'admin'],
  planDuJour: ['admin', 'responsable'],
  maJournee: ['admin', 'responsable', 'modeliste', 'traceur', 'matelassage', 'coupe', 'etiquetage', 'semi_fini', 'responsable_stock', 'responsable_impression', 'responsable_picage', 'responsable_broderie'],
  bilan: ['admin', 'responsable'],
  workflow: ['admin', 'responsable'],
  reclamations: ['admin', 'responsable', 'etiquetage', 'responsable_stock'],
  nouvelleCommande: ['admin', 'responsable', 'commercial'],
  suiviCommandes: ['admin', 'responsable', 'commercial', 'responsable_stock', 'responsable_rd_express'],
  reservations: ['admin', 'responsable', 'responsable_stock'],
  impression: ['admin', 'responsable', 'responsable_impression'],
  picage: ['admin', 'responsable', 'responsable_picage'],
  broderie: ['admin', 'responsable', 'responsable_broderie'],
  rdExpress: ['admin', 'responsable', 'responsable_rd_express'],
};
