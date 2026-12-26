import type { AppRole } from './types';

export type NavIcon = 'home' | 'box' | 'layers' | 'chart' | 'bell' | 'truck' | 'calc' | 'check' | 'qr' | 'stock' | 'calendar' | 'report';
export interface NavItem { to: string; label: string; icon: NavIcon }

const A: NavItem = { to: '/', label: 'Accueil', icon: 'home' };
const ALERTES: NavItem = { to: '/alertes', label: 'Alertes', icon: 'bell' };
const MA_JOURNEE: NavItem = { to: '/ma-journee', label: 'Ma journée', icon: 'calendar' };

export const NAV: Record<AppRole, NavItem[]> = {
  admin: [A, { to: '/tableau', label: 'KPIs', icon: 'chart' }, { to: '/bilan', label: 'Bilan', icon: 'report' }, { to: '/suivi-commandes', label: 'Suivi', icon: 'box' }, ALERTES],
  responsable: [A, { to: '/plan-du-jour', label: 'Ordres jour', icon: 'calendar' }, { to: '/bilan', label: 'Comptes rendus', icon: 'report' }, ALERTES],
  ordo: [A, { to: '/plan-du-jour', label: 'Ordres jour', icon: 'calendar' }, { to: '/suivi-commandes', label: 'Suivi', icon: 'chart' }, { to: '/bilan', label: 'Bilan', icon: 'report' }, ALERTES],
  commercial: [A, { to: '/nouvelle-commande', label: '+ Commande', icon: 'box' }, { to: '/suivi-commandes', label: 'Suivi', icon: 'chart' }, { to: '/reservations', label: 'Stock', icon: 'stock' }, ALERTES],
  graphiste: [A, { to: '/etape/graphiste', label: 'Logos', icon: 'layers' }, { to: '/nouvelle-commande', label: '+ Commande', icon: 'box' }, { to: '/suivi-commandes', label: 'Commandes', icon: 'chart' }, ALERTES],
  rd: [A, { to: '/rd-collections', label: 'R&D Coll.', icon: 'layers' }, ALERTES],
  modeliste: [A, MA_JOURNEE, { to: '/etape/modeliste', label: 'Modéliste', icon: 'layers' }, ALERTES],
  traceur: [A, MA_JOURNEE, { to: '/etape/traceur', label: 'Fiche Tracé', icon: 'layers' }, { to: '/besoin', label: 'Demande', icon: 'calc' }, ALERTES],
  matelassage: [A, MA_JOURNEE, { to: '/etape/matelassage', label: 'Poste', icon: 'layers' }, ALERTES],
  coupe: [A, MA_JOURNEE, { to: '/etape/coupe', label: 'File coupe', icon: 'layers' }, ALERTES],
  etiquetage: [A, { to: '/etape/etiquetage', label: 'Étiquetage', icon: 'layers' }, { to: '/etape/semi_fini', label: 'Semi-fini', icon: 'stock' }, { to: '/sortie-chaine', label: 'Sortie chaîne', icon: 'truck' }, { to: '/reclamations', label: 'Réclam.', icon: 'report' }],
  semi_fini: [A, { to: '/etape/semi_fini', label: 'Stock SF', icon: 'stock' }, MA_JOURNEE, ALERTES],
  magasin: [A, { to: '/besoin', label: 'Sorties tissu', icon: 'truck' }, ALERTES],
  responsable_stock: [A, { to: '/inventaire-journalier', label: 'Inventaire', icon: 'stock' }, { to: '/suivi-commandes', label: 'Commandes', icon: 'chart' }, { to: '/reservations', label: 'Réserv.', icon: 'layers' }, { to: '/a-expedier', label: 'Livraison', icon: 'truck' }],
  responsable_impression: [A, { to: '/etape/impression', label: 'Impression', icon: 'layers' }, MA_JOURNEE, ALERTES],
  agent_impression: [A, { to: '/etape/agent-impression', label: 'Impression', icon: 'layers' }, ALERTES],
  presse_1: [A, { to: '/etape/agent-impression', label: 'Presse 1', icon: 'layers' }, ALERTES],
  presse_2: [A, { to: '/etape/agent-impression', label: 'Presse 2', icon: 'layers' }, ALERTES],
  presse_3: [A, { to: '/etape/agent-impression', label: 'Presse 3', icon: 'layers' }, ALERTES],
  responsable_picage: [A, { to: '/etape/picage', label: 'Picage', icon: 'layers' }, MA_JOURNEE, ALERTES],
  responsable_broderie: [A, { to: '/etape/broderie', label: 'Broderie', icon: 'layers' }, MA_JOURNEE, ALERTES],
  responsable_rd_express: [A, { to: '/etape/rd-express', label: 'R&D / Express', icon: 'check' }, { to: '/suivi-commandes', label: 'Suivi', icon: 'chart' }, ALERTES],
  chef_chaine_1: [A, { to: '/chef-chaine', label: 'Chaîne 1', icon: 'layers' }, ALERTES],
  chef_chaine_2: [A, { to: '/chef-chaine', label: 'Chaîne 2', icon: 'layers' }, ALERTES],
  finition: [A, { to: '/suivi-commandes', label: 'Suivi', icon: 'chart' }, ALERTES],
  finance: [A, { to: '/suivi-commandes', label: 'Suivi', icon: 'chart' }, ALERTES],
};

/** Accès aux routes (en plus de la RLS côté base) */
export const ROUTE_ROLES: Record<string, AppRole[]> = {
  import: ['commercial'],
  aExpedier: ['responsable', 'ordo', 'commercial', 'responsable_stock'],
  besoin: ['responsable', 'ordo', 'magasin', 'traceur'],
  matieres: ['responsable', 'ordo'],
  ordres: ['responsable', 'ordo'],
  tableau: ['admin', 'responsable', 'ordo'],
  equipe: ['admin'],
  taches: ['modeliste', 'traceur', 'matelassage', 'coupe', 'etiquetage', 'semi_fini', 'responsable_impression', 'responsable_picage', 'responsable_broderie', 'responsable_stock', 'responsable', 'ordo'],
  planDuJour: ['responsable', 'ordo'],
  maJournee: ['responsable', 'ordo', 'modeliste', 'traceur', 'matelassage', 'coupe', 'etiquetage', 'semi_fini', 'responsable_stock', 'responsable_impression', 'responsable_picage', 'responsable_broderie'],
  bilan: ['admin', 'responsable', 'ordo'],
  workflow: ['ordo', 'responsable'],
  reclamations: ['responsable', 'ordo', 'etiquetage', 'responsable_stock'],
  nouvelleCommande: ['commercial', 'graphiste'],
  suiviCommandes: ['admin', 'responsable', 'ordo', 'commercial', 'graphiste', 'responsable_stock', 'responsable_rd_express', 'finition', 'finance'],
  graphiste: ['graphiste', 'ordo', 'responsable', 'admin'],
  sortieChaine: ['etiquetage', 'ordo', 'responsable'],
  rdCollections: ['rd', 'responsable_rd_express', 'responsable', 'ordo', 'admin', 'traceur'],
  reservations: ['responsable', 'ordo', 'responsable_stock', 'commercial', 'graphiste', 'admin'],
  inventaireJournalier: ['responsable_stock', 'commercial', 'ordo', 'responsable', 'admin'],
  referentielArticles: ['ordo', 'responsable', 'admin'],
  clients: ['commercial', 'graphiste', 'ordo', 'responsable', 'admin'],
  rapportErreurs: ['ordo', 'responsable', 'admin'],
  impression: ['responsable', 'ordo', 'responsable_impression'],
  agentImpression: ['agent_impression', 'presse_1', 'presse_2', 'presse_3', 'responsable_impression', 'ordo', 'responsable', 'admin'],
  picage: ['responsable', 'ordo', 'responsable_picage'],
  broderie: ['responsable', 'ordo', 'responsable_broderie'],
  rdExpress: ['responsable', 'ordo', 'responsable_rd_express'],
  chefChaine: ['chef_chaine_1', 'chef_chaine_2', 'ordo', 'responsable', 'admin'],
  echangesCommandes: ['ordo', 'responsable', 'commercial', 'graphiste', 'admin'],
};
