import type {
  AppRole, Etape, EtatPerso, MotifReclamation, NatureProduction, PresseRole, Priorite, ProductionRole,
  ServiceAchat, SousStatut, Statut, StatutAchat, StatutReclamation, StatutTacheJour, TypeTravail,
} from './types';

export const ROLE_LABELS: Record<AppRole, string> = {
  admin: 'Administrateur',
  responsable: 'Responsable',
  ordo: 'Ordo',
  commercial: 'Commercial',
  graphiste: 'Graphiste',
  rd: 'R&D (Nouvelle Collection)',
  modeliste: 'Modéliste',
  traceur: 'Traceur',
  matelassage: 'Matelassage',
  coupe: 'Coupe',
  etiquetage: 'Étiquetage',
  semi_fini: 'Semi-fini',
  magasin: 'Magasin',
  responsable_stock: 'Responsable Stock',
  responsable_impression: 'Responsable Impression',
  responsable_machine_dtf: 'Responsable Machine DTF',
  agent_impression: 'Agent Impression (Historique)',
  presse_1: 'Presse 1',
  presse_2: 'Presse 2',
  presse_3: 'Presse 3',
  responsable_picage: 'Responsable Picage',
  responsable_broderie: 'Responsable Machine Broderie',
  responsable_rd_express: 'Responsable R&D / Chaîne Express',
  chef_chaine_1: 'Chef Chaîne 1',
  chef_chaine_2: 'Chef Chaîne 2',
  finition: 'Contrôle',
  finance: 'Finance',
};

export const PRESSE_ROLES: PresseRole[] = ['presse_1', 'presse_2', 'presse_3'];

export const PRODUCTION_ROLES: ProductionRole[] = [
  'modeliste', 'traceur', 'matelassage', 'coupe', 'etiquetage',
  'responsable_picage', 'responsable_broderie', 'responsable_impression',
  'responsable_machine_dtf', 'presse_1', 'presse_2', 'presse_3', 'responsable_stock', 'finition',
];

export const NATURE_PRODUCTION_LABELS: Record<NatureProduction, string> = {
  reassort_stock: 'Réassort stock',
  personnalisee: 'Personnalisée',
  mixte: 'Mixte',
};

export const NATURE_PRODUCTION_ICONS: Record<NatureProduction, string> = {
  reassort_stock: '🔄',
  personnalisee: '✨',
  mixte: '🔀',
};

export const NATURE_PRODUCTION_CLASSES: Record<NatureProduction, string> = {
  reassort_stock: 'border-blue-300 bg-blue-100 text-blue-900',
  personnalisee: 'border-amber-300 bg-amber-100 text-amber-900',
  mixte: 'border-purple-300 bg-purple-100 text-purple-900',
};

export const NATURE_PRODUCTION_OPTIONS: { value: NatureProduction; label: string; icon: string }[] = [
  { value: 'reassort_stock', label: 'Réassort stock', icon: '🔄' },
  { value: 'personnalisee', label: 'Personnalisée', icon: '✨' },
  { value: 'mixte', label: 'Mixte', icon: '🔀' },
];

export const ETAT_PERSO_LABELS: Record<EtatPerso, string> = {
  a_venir: 'À venir',
  pret_a_demarrer: 'Prêt à démarrer',
  en_cours: 'En cours',
  en_pause: 'En pause',
  termine: 'Personnalisation terminée',
};

export const STATUT_ACHAT_LABELS: Record<StatutAchat, string> = {
  demandee: 'Demandée',
  acceptee: 'Acceptée',
  refusee: 'Refusée',
  reportee: 'Reportée',
  commandee: 'Commandée',
  recue: 'Reçue',
};

export const SERVICE_ACHAT_LABELS: Record<ServiceAchat, string> = {
  traceur: 'Traceur',
  matelassage: 'Matelassage',
  coupe: 'Coupe',
  broderie: 'Broderie',
  dtf_presses: 'DTF et Presses',
  etiquetage: 'Étiquetage',
  chaine: 'Chaîne',
  finition: 'Contrôle',
  magasin: 'Magasin (Matières Premières)',
  autre: 'Autre service',
};

export const STAGES: Etape[] = ['matelassage', 'coupe', 'etiquetage'];
export const STAGE_LABELS: Record<Etape, string> = {
  matelassage: 'Matelassage',
  coupe: 'Coupe',
  etiquetage: 'Étiquetage',
  semi_fini: 'Semi-fini',
};

export const STATUT_LABELS: Record<Statut, string> = {
  a_faire: 'À faire',
  en_cours: 'En cours',
  termine: 'Terminé',
  bloque: 'Bloqué',
};
export const STATUT_ICONS: Record<Statut, string> = {
  a_faire: '○',
  en_cours: '◐',
  termine: '✔',
  bloque: '⚠',
};
export const STATUT_CLASSES: Record<Statut, string> = {
  a_faire: 'bg-gray-200 text-gray-800 border-gray-300',
  en_cours: 'bg-orange-100 text-orange-800 border-orange-400',
  termine: 'bg-green-100 text-green-800 border-green-500',
  bloque: 'bg-white text-brand border-brand border-2',
};

export const STATUT_JOUR_LABELS: Record<StatutTacheJour, string> = {
  a_faire: 'À faire',
  en_cours: 'En cours',
  termine: 'Terminé',
  bloque: 'Bloqué',
  non_fait: 'Non fait',
};

export const STATUT_JOUR_CLASSES: Record<StatutTacheJour, string> = {
  a_faire: 'bg-gray-200 text-gray-800 border-gray-300',
  en_cours: 'bg-orange-100 text-orange-800 border-orange-400',
  termine: 'bg-green-100 text-green-800 border-green-500',
  bloque: 'bg-white text-brand border-brand border-2',
  non_fait: 'bg-red-50 text-brand border-brand border-2',
};

export const RAISONS_BLOCAGE = [
  'Tissu manquant',
  'Machine en panne',
  'Retard étape précédente',
  'Erreur de tracé / patron',
  'Manque fournitures / accessoires',
  'Autre',
];

export const TYPE_TRAVAIL_LABELS: Record<TypeTravail, string> = {
  fabrication: 'Fabrication',
  modification_base_ordinaire: 'Modification base ordinaire',
  modification_base_non_ordinaire: 'Modification base non ordinaire',
  rupture: 'Rupture',
  reparation: 'Réparation',
  reclamation_sous_traitant: 'Réclamation sous-traitant',
  restes: 'Restes / État de stock',
};

export const TYPE_TRAVAIL_FORM_OPTIONS: TypeTravail[] = [
  'fabrication',
  'modification_base_ordinaire',
  'modification_base_non_ordinaire',
  'rupture',
];

export const STATUT_RECLAMATION_LABELS: Record<StatutReclamation, string> = {
  signalee: 'Signalée',
  validee: 'Validée',
  en_coupe: 'En coupe',
  prete: 'Prête',
  envoyee: 'Envoyée au sous-traitant',
  cloturee: 'Clôturée',
};

export const STATUT_RECLAMATION_CLASSES: Record<StatutReclamation, string> = {
  signalee: 'bg-red-50 text-brand border-brand border-2',
  validee: 'bg-blue-50 text-blue-800 border-blue-300',
  en_coupe: 'bg-orange-100 text-orange-800 border-orange-400',
  prete: 'bg-emerald-100 text-emerald-800 border-emerald-500',
  envoyee: 'bg-indigo-100 text-indigo-800 border-indigo-400',
  cloturee: 'bg-gray-200 text-gray-700 border-gray-300',
};

export const MOTIF_RECLAMATION_LABELS: Record<MotifReclamation, string> = {
  manquant: 'Manquant',
  defectueux: 'Défectueux',
  erreur_taille: 'Erreur taille',
  autre: 'Autre',
};

export const COULEURS_RECLAMATION = [
  'Bleu marine', 'Noir', 'Marron', 'Vert', 'Burgundy', 'Beige', 'Blanc',
];

export const ARTICLES_RECLAMATION = ['Patte', 'Poche', 'Carte', 'Col', 'Manche', 'Ceinture'];

export const TYPES_MARQUAGE = ['DTF', 'Broderie', 'Broderie + DTF', 'Sans marquage'] as const;
export const EMPLACEMENTS_PERSO = ['Cœur / Poitrine', 'Dos', 'Manche G', 'Manche D', 'Col', 'Poche'] as const;

export function hasBroderie(marquage?: string | null): boolean {
  if (!marquage) return false;
  return marquage.toLowerCase().includes('broderie');
}

export function hasDTF(marquage?: string | null): boolean {
  if (!marquage) return false;
  const m = marquage.toLowerCase();
  return m.includes('dtf') || m.includes('impression');
}

export const DESTINATIONS_ETIQUETAGE = [
  { v: 'rd', label: 'R&D' },
  { v: 'sous_traitance', label: 'Sous-traitance' },
  { v: 'chaine_express', label: 'Chaîne Express' },
  { v: 'chaine_1', label: 'Chaîne 1' },
  { v: 'chaine_2', label: 'Chaîne 2' },
] as const;

export const OPERATEURS_ETIQUETAGE = ['Thouraya', 'Charifa'] as const;

export const DESTINATION_LABELS: Record<string, string> = Object.fromEntries(
  DESTINATIONS_ETIQUETAGE.map((d) => [d.v, d.label]),
);

export function isRdOrExpress(chaine?: string | null): boolean {
  return chaine === 'rd' || chaine === 'chaine_express';
}

export const MODELE_BASE_TYPES = [
  { v: 'creation_nouveau', label: 'Création nouveau' },
  { v: 'modification_base_ordinaire', label: 'Modification base ordinaire' },
  { v: 'reassort_produit_existant', label: 'Réassort produit existant' },
] as const;

export const MODELE_BASE_LABELS: Record<string, string> = {
  ...Object.fromEntries(MODELE_BASE_TYPES.map((b) => [b.v, b.label])),
  existant: 'Réassort produit existant',
  nouvelle_base: 'Création nouveau',
  modification: 'Modification base ordinaire',
};

export const LOGICIELS_TRACE = ['Lectra', 'Gerber'] as const;
export type LogicielTrace = (typeof LOGICIELS_TRACE)[number];

export const STATUT_LIGNE_LABELS: Record<string, string> = {
  a_reserver: 'À réserver',
  reserve: 'Existant / Réservé',
  en_rupture: 'En rupture',
  reassort_en_cours: 'Réassort en cours',
  disponible: 'Disponible',
  en_production: 'En production',
  livre: 'Livré',
};

export const STATUT_LIGNE_CLASSES: Record<string, string> = {
  a_reserver: 'bg-gray-100 text-gray-700 border-gray-300',
  reserve: 'bg-green-100 text-green-800 border-green-400',
  en_rupture: 'bg-red-50 text-brand border-brand',
  reassort_en_cours: 'bg-orange-100 text-orange-800 border-orange-400',
  disponible: 'bg-emerald-100 text-emerald-800 border-emerald-400',
  en_production: 'bg-blue-50 text-blue-800 border-blue-300',
  livre: 'bg-green-100 text-green-900 border-green-500',
};

export const PRIORITE_LABELS: Record<Priorite, string> = {
  haute: 'Haute',
  normale: 'Normale',
  basse: 'Basse',
};

export const SOUS_STATUT_LABELS: Record<SousStatut, string> = {
  pret: 'Prêt',
  en_sous_assemblage: 'En sous-assemblage',
  en_attente: 'En attente',
  termine: 'Terminé',
};
export const SOUS_STATUT_CLASSES: Record<SousStatut, string> = {
  pret: 'bg-gray-200 text-gray-800 border-gray-300',
  en_sous_assemblage: 'bg-orange-100 text-orange-800 border-orange-400',
  en_attente: 'bg-white text-brand border-brand border-2',
  termine: 'bg-green-100 text-green-800 border-green-500',
};

// Toutes les chaînes de l'interface (français)
export const T = {
  appName: 'Suivi Tenue Pro',
  tagline: 'Le détail qui fait toute la différence ✨',
  topBar: 'Tenue Pro',
  login: 'Connexion',
  email: 'Adresse e-mail',
  password: 'Mot de passe',
  signIn: 'Se connecter',
  signOut: 'Déconnexion',
  loading: 'Chargement…',
  offline: 'Hors ligne – les modifications seront synchronisées au retour du réseau',
  pending: 'en attente de synchronisation',
  synced: 'Synchronisé',
  hello: 'Bonjour',
  accountPending: 'Votre compte est en attente d\'activation par un administrateur.',
  notConfigured: 'Configuration manquante : renseignez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY.',
  home: 'Accueil',
  orders: 'Commandes',
  toShip: 'À expédier',
  material: 'Besoin',
  stock: 'Matières',
  alerts: 'Alertes',
  myTasks: 'Mes tâches',
  dashboard: 'Tableau',
  prodOrders: 'Ordres',
  team: 'Équipe',
  import: 'Importer',
  search: 'Rechercher…',
  all: 'Tous',
  client: 'Client',
  reference: 'Référence',
  deliveryDate: 'Livraison',
  model: 'Modèle',
  size: 'Taille',
  color: 'Couleur',
  qty: 'Qté',
  shipped: 'Expédié',
  notShipped: 'Non expédié',
  start: 'Démarrer',
  finish: 'Terminer',
  block: 'Bloquer',
  unblock: 'Débloquer',
  plis: 'Nombre de plis',
  save: 'Enregistrer',
  cancel: 'Annuler',
  nothing: 'Rien à afficher',
  late: 'En retard',
  assignedTo: 'Assigné à',
  unassigned: 'Non assigné',
  priority: 'Priorité',
  dueDate: 'Échéance',
  history: 'Historique',
  print: 'Imprimer',
  scan: 'Scanner',
  markAllRead: 'Tout marquer comme lu',
  error: 'Une erreur est survenue',
};

export const PAGE_STAGE_ROLE: Record<Etape, AppRole> = {
  matelassage: 'matelassage',
  coupe: 'coupe',
  etiquetage: 'etiquetage',
  semi_fini: 'semi_fini',
};

export const STATUT_COMMERCIAL_OPTIONS = [
  { value: 'injoignable', label: 'Injoignable', cls: 'border-amber-300 bg-amber-50 text-amber-900' },
  { value: 'a_preparer', label: 'À préparer', cls: 'border-blue-300 bg-blue-50 text-blue-900' },
  { value: 'rupture_stock', label: 'Rupture de stock', cls: 'border-red-300 bg-red-50 text-brand' },
  { value: 're_conception', label: 'Reconception', cls: 'border-purple-300 bg-purple-50 text-purple-900' },
  { value: 'broderie', label: 'Broderie', cls: 'border-indigo-300 bg-indigo-50 text-indigo-900' },
  { value: 'personnaliser', label: 'Personnaliser', cls: 'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-900' },
  { value: 'recuperation', label: 'Récupération', cls: 'border-teal-300 bg-teal-50 text-teal-900' },
  { value: 'a_confirmer', label: 'À confirmer', cls: 'border-yellow-400 bg-yellow-50 text-yellow-900' },
  { value: 'rupture_stock_traite', label: 'Rupture de stock traitée', cls: 'border-emerald-300 bg-emerald-50 text-emerald-900' },
] as const;

export const STATUT_COMMERCIAL_LABELS: Record<string, string> = Object.fromEntries(
  STATUT_COMMERCIAL_OPTIONS.map((o) => [o.value, o.label]),
);

export const STATUT_COMMERCIAL_CLASSES: Record<string, string> = Object.fromEntries(
  STATUT_COMMERCIAL_OPTIONS.map((o) => [o.value, o.cls]),
);

export const STATUT_LIVRAISON_OPTIONS = [
  { value: 'en_preparation', label: 'En préparation', cls: 'border-amber-300 bg-amber-50 text-amber-900' },
  { value: 'prepare', label: 'Préparée', cls: 'border-sky-300 bg-sky-50 text-sky-900' },
  { value: 'en_livraison', label: 'En livraison', cls: 'border-indigo-300 bg-indigo-50 text-indigo-900' },
  { value: 'livree', label: 'Livrée', cls: 'border-emerald-300 bg-emerald-50 text-emerald-900' },
  { value: 'retour', label: 'Retour', cls: 'border-red-300 bg-red-50 text-brand' },
] as const;

export const STATUT_LIVRAISON_LABELS: Record<string, string> = Object.fromEntries(
  STATUT_LIVRAISON_OPTIONS.map((o) => [o.value, o.label]),
);

export const STATUT_LIVRAISON_CLASSES: Record<string, string> = Object.fromEntries(
  STATUT_LIVRAISON_OPTIONS.map((o) => [o.value, o.cls]),
);

export const PROVENANCE_COMMANDE_OPTIONS = [
  'Appel téléphonique',
  'Page Facebook',
  'Site web',
  'Instagram',
  'WhatsApp',
  'TikTok',
  'Google',
  'Magasin',
  'Autre(s)',
  'Réclamation test',
  'Commentaires',
  'Prospections',
  'Clients',
] as const;

export function parseProvenances(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function formatProvenances(list: string[]): string {
  return [...new Set(list.map((s) => s.trim()).filter(Boolean))].join(', ');
}
