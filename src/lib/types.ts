export type PresseRole = 'presse_1' | 'presse_2' | 'presse_3';
export type AppRole =
  | 'admin' | 'responsable' | 'ordo' | 'commercial' | 'graphiste' | 'rd' | 'modeliste' | 'traceur' | 'matelassage' | 'coupe'
  | 'etiquetage' | 'semi_fini' | 'magasin'
  | 'responsable_stock' | 'responsable_impression' | 'responsable_machine_dtf' | 'agent_impression' | 'presse_1' | 'presse_2' | 'presse_3'
  | 'responsable_picage' | 'responsable_broderie'
  | 'responsable_rd_express' | 'chef_chaine_1' | 'chef_chaine_2'
  | 'finition' | 'finance';
export type Etape = 'matelassage' | 'coupe' | 'etiquetage' | 'semi_fini';
export type ProductionRole =
  | 'modeliste' | 'traceur' | 'matelassage' | 'coupe' | 'etiquetage'
  | 'responsable_picage' | 'responsable_broderie' | 'responsable_impression' | 'responsable_machine_dtf' | 'agent_impression'
  | 'presse_1' | 'presse_2' | 'presse_3' | 'responsable_stock' | 'finition';
export type NatureProduction = 'reassort_stock' | 'personnalisee' | 'mixte';
export type CircuitPerso = 'semi_fini' | 'production' | 'stock';
export type EtatPerso = 'a_venir' | 'pret_a_demarrer' | 'en_cours' | 'en_pause' | 'termine';
export type EtiquetagePersoCible = 'aucune' | 'broderie' | 'dtf' | 'les_deux';
export type TypeChangementAlerte = 'logo' | 'conception' | 'quantite' | 'couleur' | 'autre';
export type ServiceAchat = 'traceur' | 'matelassage' | 'coupe' | 'broderie' | 'dtf_presses' | 'etiquetage' | 'chaine' | 'finition' | 'magasin' | 'autre';
export type StatutAchat = 'demandee' | 'acceptee' | 'refusee' | 'reportee' | 'commandee' | 'recue';
export type UrgenceAchat = 'basse' | 'normale' | 'urgente';
export type Statut = 'a_faire' | 'en_cours' | 'termine' | 'bloque';
export type StatutTacheJour = 'a_faire' | 'en_cours' | 'termine' | 'bloque' | 'non_fait';
export type OrigineTache = 'manuelle' | 'automatique';
export type SourceImage = 'catalogue' | 'upload' | 'url';
export type TypeTravail =
  | 'fabrication'
  | 'modification_base_ordinaire'
  | 'modification_base_non_ordinaire'
  | 'rupture'
  | 'reparation'
  | 'reclamation_sous_traitant'
  | 'restes';
export type StatutReclamation = 'signalee' | 'validee' | 'en_coupe' | 'prete' | 'envoyee' | 'cloturee';
export type MotifReclamation = 'manquant' | 'defectueux' | 'erreur_taille' | 'autre';
export type StatutLigneReclamation = 'en_attente' | 'en_coupe' | 'en_preparation' | 'prete' | 'envoyee';
export type Priorite = 'haute' | 'normale' | 'basse';
export type SousStatut = 'pret' | 'en_sous_assemblage' | 'en_attente' | 'termine';
export type TypeLigne = 'standard' | 'personnalise';
export type StatutLigne = 'a_reserver' | 'reserve' | 'en_rupture' | 'reassort_en_cours' | 'disponible' | 'en_production' | 'livre';
export type StatutCommercialCommande =
  | 'injoignable'
  | 'a_preparer'
  | 'rupture_stock'
  | 're_conception'
  | 'broderie'
  | 'personnaliser'
  | 'recuperation'
  | 'a_confirmer'
  | 'rupture_stock_traite';
export type StatutLivraisonCommande =
  | 'en_preparation'
  | 'prepare'
  | 'en_livraison'
  | 'livree'
  | 'retour';
export type ModeleBaseType =
  | 'creation_nouveau'
  | 'modification_base_ordinaire'
  | 'reassort_produit_existant'
  | 'existant'
  | 'nouvelle_base'
  | 'modification';
export type TypeMouvementSemiFini = 'ajout' | 'etiquete' | 'production' | 'remise_etiquetage';
export type ConfirmationStock = 'en_attente' | 'existe' | 'rupture';

export type DestinationLogo = 'broderie' | 'impression' | 'tous';

export interface LogoTailleQty {
  taille: string;
  quantite: number;
}

export interface ConceptionLogo {
  id: string;
  commande_id: string;
  titre: string;
  emplacement: string;
  notes: string;
  destination: DestinationLogo;
  file_url: string;
  file_name: string;
  file_ext: string;
  mime_type: string;
  tailles_logo?: LogoTailleQty[];
  created_by: string | null;
  created_by_name: string;
  created_at: string;
  commandes?: { reference: string; clients?: { nom: string } | null } | null;
}

export interface ClientPaletteCouleur {
  id: string;
  client_id: string;
  nom: string;
  reference: string;
  code_hex: string;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientPaletteHistorique {
  id: string;
  client_id: string;
  palette_id: string | null;
  action: 'ajout' | 'modification' | 'suppression';
  avant: { nom: string; reference: string; code_hex: string } | null;
  apres: { nom: string; reference: string; code_hex: string } | null;
  auteur_id: string | null;
  auteur_nom: string;
  auteur_role: string;
  created_at: string;
}

export type EtapeRdVersion =
  | 'tentative'
  | 'trace'
  | 'chaine_rd'
  | 'en_attente_validation'
  | 'valide_tete_serie'
  | 'refuse';

export interface RdCollectionVersion {
  id: string;
  collection_id: string;
  version_num: number;
  etape: EtapeRdVersion;
  notes_rd: string;
  photo_echantillon_url: string;
  remarque_manager: string;
  details?: Record<string, string> | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface RdCollection {
  id: string;
  titre: string;
  description: string;
  image_url: string;
  statut: 'a_faire' | 'en_cours' | 'tete_de_serie';
  current_version: number;
  validated_at: string | null;
  validated_by: string | null;
  validated_by_name: string;
  created_by: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  rd_collection_versions?: RdCollectionVersion[];
}

export interface Profile {
  id: string;
  role: AppRole;
  full_name: string;
  phone: string | null;
  actif: boolean;
  must_change_password?: boolean;
}
export type CategorieArticle = 'catalogue' | 'tep' | 'valide' | 'composant';

export interface ArticleReferentiel {
  id: string;
  code: string;
  reference?: string;
  nom_officiel: string;
  categorie: CategorieArticle;
  image_url: string;
  catalogue_produit_id: string | null;
  couleurs: string[];
  tailles: string[];
  alias: string[];
  actif: boolean;
}

export interface AccessoireReferentiel {
  id: string;
  code: string;
  nom: string;
  famille: string;
  unite: string;
  variante_de_code?: string | null;
  actif: boolean;
}

export interface ArticleSpecs {
  tissu?: string;
  bande_fluo?: string;
  poches?: string;
  col?: string;
  fermeture?: string;
  marquage?: string;
  emplacement?: string;
  note_exceptionnelle?: string;
}

export interface DemandeNouvelArticle {
  id: string;
  nom_propose: string;
  categorie: CategorieArticle;
  description: string;
  statut: 'en_attente' | 'validee' | 'rattachee' | 'refusee';
  article_valide_id: string | null;
  demandeur_id: string | null;
  demandeur_nom: string;
  created_at: string;
}

export interface Modele {
  id: string;
  code: string;
  nom: string;
  article_id?: string | null;
  article_texte_origine?: string | null;
  articles_referentiel?: { id: string; nom_officiel: string; image_url?: string } | null;
}
export type SurplusDestination = 'semi_fini' | 'stock_fini';

export interface MessageDirect {
  id: string;
  sender_id: string;
  recipient_id: string;
  sender_nom: string;
  sender_role: string;
  recipient_nom: string;
  recipient_role: string;
  contenu: string;
  lu: boolean;
  lu_at: string | null;
  created_at: string;
}

export interface Client { id: string; nom: string; telephone?: string | null; contact_partage_note?: string }
export interface Ligne {
  id: string; commande_id: string; modele_id: string; taille: string; couleur: string;
  quantite: number; expedie: boolean; expedie_at: string | null; modeles?: Modele;
  article_id?: string | null;
  specs?: ArticleSpecs | null;
  article_texte_origine?: string | null;
  articles_referentiel?: { id: string; nom_officiel: string; image_url?: string } | null;
  quantite_a_produire?: number | null;
  surplus_destination?: SurplusDestination | null;
  motif_ecart_production?: string;
  ordo_confirme_at?: string | null;
  ordo_confirme_by?: string | null;
  type_ligne?: TypeLigne;
  statut_ligne?: StatutLigne;
  produit_fini_id?: string | null;
  reservation_id?: string | null;
  qte_reservee?: number;
  qte_manquante?: number;
  modele_base_type?: ModeleBaseType | null;
  rd_express_qte_recue?: number;
  rd_express_qte_faite?: number;
  rd_express_qte_finition?: number;
  rd_express_en_pause?: boolean;
  rd_express_pause_at?: string | null;
  rd_express_pause_motif?: string;
  rd_express_pause_pour_ref?: string;
}

export interface RdExpressPause {
  id: string;
  commande_id: string;
  commande_ligne_id: string;
  article: string;
  couleur: string;
  taille: string;
  qte_commandee: number;
  qte_recue: number;
  qte_finie: number;
  qte_reste_coupe: number;
  priorite_pour_ref: string;
  motif: string;
  statut: 'en_pause' | 'reprise';
  paused_by: string | null;
  paused_by_nom: string;
  paused_at: string;
  resumed_by: string | null;
  resumed_at: string | null;
}
export interface SortieTissu {
  id: string;
  tissu_ref: string;
  tissu_couleur: string;
  laize_cm: number | null;
  besoin_m: number | null;
  qte_sortie_m: number;
  date_sortie: string;
  qte_retour_m: number | null;
  date_retour: string | null;
  note: string;
  tache_ids: string[];
  created_by: string | null;
  retour_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Commande {
  id: string; reference: string; client_id: string; date_commande: string;
  date_livraison: string | null; statut: Statut; notes: string | null;
  commercial_nom?: string | null;
  suivi_par?: string | null;
  est_urgent?: boolean;
  chaine_production?: string | null;
  rd_express_travail_fait?: boolean;
  rd_express_finition?: boolean;
  rd_express_priorite_active?: boolean;
  rd_express_ordre?: number | null;
  rd_express_recu_at?: string | null;
  rd_express_recu_by?: string | null;
  last_update_at?: string | null;
  last_update_by?: string | null;
  last_update_role?: string | null;
  last_update_summary?: string | null;
  clients?: Client; commande_lignes?: Ligne[];
}

export type StatutReservation = 'reservee' | 'preparee' | 'livree' | 'annulee';

export interface ReservationStock {
  id: string;
  groupe_id?: string | null;
  commande_id: string | null;
  produit_fini_id?: string | null;
  article: string;
  couleur: string;
  taille: string;
  quantite: number;
  statut: StatutReservation;
  confirmation_stock?: ConfirmationStock;
  remarque: string;
  date_reservation: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  commandes?: { reference: string; date_livraison?: string | null; clients?: { nom: string; telephone?: string | null; telephone_secours?: string | null } } | null;
}

export interface ProduitFiniStock {
  id: string;
  article: string;
  couleur: string;
  taille: string;
  quantite_dispo: number;
  seuil_alerte: number;
  emplacement: string;
  created_at: string;
  updated_at: string;
}

export interface MouvementStock {
  id: string;
  type_stock: 'matiere' | 'produit_fini';
  type_mouvement: 'entree' | 'sortie' | 'ajustement';
  article: string;
  unite: string;
  quantite: number;
  stock_apres: number | null;
  commande_id: string | null;
  note: string;
  created_by: string | null;
  created_at: string;
  commandes?: { reference: string } | null;
  auteur?: { full_name: string } | null;
}
export interface Matiere { id: string; nom: string; unite: string; stock_dispo: number; seuil_alerte: number }
export interface ConsoModele { id: string; modele_id: string; matiere_id: string; conso_par_piece: number; perte_pct: number }
export interface Override { id: string; commande_id: string; matiere_id: string; quantite: number; note: string }
export interface Ordre {
  id: string; numero: string; commande_id: string; modele_id: string; quantite: number;
  stage: Etape; status: Statut; priority: Priorite; rang: number | null; nb_plis: number | null;
  assigned_to: string | null; due_date: string | null;
  commandes?: { reference: string; clients?: { nom: string } };
  modeles?: Modele;
}
export interface Bundle {
  id: string; ordre_id: string; numero: string; taille: string; quantite: number; sous_statut: SousStatut;
  ordres_production?: Ordre;
}
export interface Tache {
  id: string; ordre_id: string; stage: Etape; status: Statut; assigned_to: string | null;
  priority: Priorite; due_date: string | null; started_at: string | null; finished_at: string | null;
  ordres_production?: Ordre;
}
export interface Notif {
  id: string; type: string; titre: string; message: string; lien: string | null; lu: boolean; created_at: string;
}
export interface Histo {
  id: string; action: string; champ: string | null; ancienne_valeur: string | null;
  nouvelle_valeur: string | null; motif?: string | null; created_at: string; user_id: string | null;
}

export interface TailleQte { taille: string; quantite: number }

export interface TacheDetails {
  tache_id: string;
  tissu_ref: string;
  tissu_couleur: string;
  tissu_dispo_m: number | null;
  laize_cm: number | null;
  nb_plis: number | null;
  fournisseur: string;
  longueur_matelas: number | null;
  lot: string;
  tailles: TailleQte[];
  quantite_prevue: number;
  extras: Record<string, string>;
}

export interface TaskImage {
  id: string;
  tache_id: string | null;
  modele_id: string | null;
  commande_id: string | null;
  source: SourceImage;
  url: string;
  titre: string;
  produit_url: string | null;
  created_at?: string;
}

export interface CompteRendu {
  id: string;
  tache_id: string;
  quantite_faite: number | null;
  commentaire: string;
  probleme: string;
  photo_url: string | null;
  created_by: string | null;
  created_at: string;
}

export interface TacheJour {
  id: string;
  date: string;
  role_cible: AppRole;
  assigne_a: string | null;
  ordre_id: string | null;
  commande_id: string | null;
  article_id?: string | null;
  specs?: ArticleSpecs | null;
  modele: string;
  titre: string;
  instructions: string;
  priorite: Priorite;
  ordre_affichage: number;
  statut: StatutTacheJour;
  origine: OrigineTache;
  origine_note: string;
  type_travail?: TypeTravail;
  reclamation_id?: string | null;
  tache_parent_id: string | null;
  reporte_depuis: string | null;
  echeance: string | null;
  nature_production?: NatureProduction | null;
  circuit_perso?: CircuitPerso | null;
  etat_perso?: EtatPerso | null;
  presse_assignee?: PresseRole | null;
  etiquetage_perso_cible?: EtiquetagePersoCible | null;
  etiquetage_retour_etat?: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  last_update_at?: string | null;
  last_update_by?: string | null;
  last_update_role?: string | null;
  last_update_summary?: string | null;
  tache_details?: TacheDetails | null;
  task_images?: TaskImage[];
  comptes_rendus?: CompteRendu[];
  commandes?: { reference: string; date_livraison?: string | null; clients?: { nom: string; telephone?: string | null; telephone_secours?: string | null } } | null;
  ordres_production?: { numero: string; stage: Etape } | null;
  assigne?: { id: string; full_name: string; role: AppRole } | null;
}

export interface TacheModele {
  id: string;
  nom: string;
  role_cible: AppRole;
  titre: string;
  modele: string;
  instructions: string;
  priorite: Priorite;
  details: Partial<TacheDetails>;
  images: { source: SourceImage; url: string; titre: string; produit_url?: string | null }[];
}

export interface RegleWorkflow {
  id: string;
  from_role: AppRole;
  to_role: AppRole;
  default_assignee: string | null;
  actif: boolean;
  ordre_etape: number;
}

export interface CatalogueProduit {
  id: string;
  titre: string;
  handle: string;
  image_url: string;
  url: string;
  prix: string;
  collection: string;
  synced_at: string;
  couleurs?: string[];
  couleurs_images?: Record<string, string>;
  tailles?: string[];
  is_new?: boolean;
  new_colors?: string[];
  statut_site?: 'actif' | 'introuvable';
  source?: 'site' | 'manuel';
  prix_manuel?: boolean;
}

export interface RapportJournalier {
  id: string;
  date: string;
  resume: {
    total: number;
    terminees: number;
    bloquees: number;
    non_faites: number;
    en_cours_ou_a_faire: number;
    auto_creees: number;
    par_role?: { role: AppRole; total: number; terminees: number; bloquees: number }[];
  };
  taux_realisation: number;
  generated_at: string;
}

export interface UserRoleRow { user_id: string; role: AppRole }

export interface SousTraitant {
  id: string;
  nom: string;
  telephone: string;
  remarque: string;
}

export interface ResteStock {
  id: string;
  article: string;
  couleur: string;
  taille: string | null;
  quantite: number;
  emplacement: string;
  remarque: string;
}

export interface SortieChaine {
  date: string;
  quantite: number;
}

export interface SemiFiniStock {
  id: string;
  date_entree: string;
  article: string;
  article_id?: string | null;
  type_sf?: 'article' | 'composant' | 'personnalise';
  specs?: ArticleSpecs | null;
  article_texte_origine?: string | null;
  articles_referentiel?: { id: string; nom_officiel: string; image_url?: string; categorie?: CategorieArticle } | null;
  couleur: string;
  taille: string;
  emplacement?: string;
  qte_coupe_initial: number | null;
  etat: string;
  remarque: string;
  sorties: SortieChaine[];
  created_at: string;
  updated_at: string;
}

export interface SemiFiniMouvement {
  id: string;
  date_mouvement: string;
  semi_fini_id: string | null;
  tache_id: string | null;
  commande_id: string | null;
  type_mouvement: TypeMouvementSemiFini;
  article: string;
  couleur: string;
  taille: string;
  quantite: number;
  destination: string;
  operateur: string;
  note: string;
  created_by: string | null;
  created_at: string;
}

export interface ReclamationLigne {
  id: string;
  reclamation_id: string;
  article: string;
  couleur: string;
  taille: string | null;
  quantite_manquante: number | null;
  quantite_livree: number;
  motif: MotifReclamation;
  statut_ligne: StatutLigneReclamation;
}

export interface Reclamation {
  id: string;
  numero: number;
  sous_traitant_id: string | null;
  commande_id: string | null;
  client: string;
  date_reception: string;
  statut: StatutReclamation;
  remarque: string;
  photo_url: string | null;
  catalogue_image_url: string | null;
  created_by: string | null;
  created_at: string;
  sous_traitants?: SousTraitant | null;
  commandes?: { reference: string } | null;
  reclamation_lignes?: ReclamationLigne[];
}

export interface CommandeNote {
  id: string;
  commande_id: string | null;
  tache_id: string | null;
  contenu: string;
  auteur_id: string | null;
  auteur_nom: string;
  auteur_role: string;
  created_at: string;
}

export interface StockReception {
  id: string;
  commande_id: string;
  commande_ligne_id: string | null;
  article: string;
  couleur: string;
  taille: string;
  quantite: number;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
  auteur?: { full_name: string } | null;
}

export interface StockReceptionHistorique {
  id: string;
  reception_id: string | null;
  commande_id: string;
  commande_ligne_id: string | null;
  action: 'creation' | 'modification' | 'suppression';
  ancienne_quantite: number | null;
  nouvelle_quantite: number | null;
  ancienne_note: string | null;
  nouvelle_note: string | null;
  changed_by: string | null;
  changed_at: string;
  auteur?: { full_name: string } | null;
}

export type DemandeManqueStatut =
  | 'en_attente'
  | 'fournisseur'
  | 'reassort_traceur'
  | 'envoye_modeliste'
  | 'autre'
  | 'resolu_production'
  | 'resolu_fournisseur'
  | 'resolu_stock'
  | 'resolu_autre';

export interface DemandeManqueOrdo {
  id: string;
  groupe_id?: string | null;
  commande_id: string | null;
  commande_ligne_id: string | null;
  commande_ref: string;
  client_nom: string;
  article: string;
  couleur: string;
  taille: string;
  qte_commandee: number;
  qte_reservee: number;
  qte_manquante: number;
  statut: DemandeManqueStatut;
  qte_decision: number | null;
  decision_note: string;
  assigned_modeliste_id: string | null;
  tache_creee_id: string | null;
  created_by: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DemandeTissu {
  id: string;
  commande_id: string | null;
  tache_id: string | null;
  commande_ref: string;
  tissu_ref: string;
  tissu_couleur: string;
  laize_cm: number | null;
  quantite_m: number;
  statut: 'a_preparer' | 'livree';
  note: string;
  created_by: string | null;
  updated_by: string | null;
  livree_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChaineFinTache {
  id: string;
  commande_id: string;
  commande_ligne_id: string | null;
  chaine: 'chaine_1' | 'chaine_2';
  article: string;
  couleur: string;
  taille: string;
  qte_prevue: number;
  note: string;
  created_by: string | null;
  created_at: string;
  commandes?: { reference: string; clients?: { nom: string } | null } | null;
  auteur?: { full_name: string } | null;
}

export interface ChaineReception {
  id: string;
  commande_id: string | null;
  mouvement_id: string | null;
  chaine: 'chaine_1' | 'chaine_2';
  article: string;
  couleur: string;
  taille: string;
  quantite: number;
  received_by: string | null;
  received_at: string;
  note: string;
  auteur?: { full_name: string } | null;
}

export interface CommandeEchange {
  id: string;
  commande_id: string;
  commande_ref: string;
  client_nom: string;
  destinataire_id: string | null;
  destinataire_nom: string;
  destinataire_role: string;
  message: string;
  is_note: boolean;
  lu: boolean;
  created_by: string | null;
  auteur_nom: string;
  auteur_role: string;
  created_at: string;
}

export interface InventaireJournalierRow {
  id: string;
  date_inventaire: string;
  section: 'catalogue' | 'tep';
  catalogue_produit_id: string | null;
  article: string;
  image_url: string;
  couleur: string;
  taille: string;
  stock_initial: number;
  entrees: number;
  sorties: number;
  stock_final: number;
  remarque: string;
  auteur_id: string | null;
  auteur_nom: string;
  created_at: string;
  updated_at: string;
}

export interface InventaireJournalierHisto {
  id: string;
  inventaire_id: string | null;
  date_inventaire: string;
  section: 'catalogue' | 'tep';
  article: string;
  couleur: string;
  taille: string;
  action: 'creation' | 'correction';
  ancien_stock_initial: number | null;
  nouveau_stock_initial: number | null;
  anciennes_entrees: number | null;
  nouvelles_entrees: number | null;
  anciennes_sorties: number | null;
  nouvelles_sorties: number | null;
  ancien_stock_final: number | null;
  nouveau_stock_final: number | null;
  motif: string;
  auteur_id: string | null;
  auteur_nom: string;
  created_at: string;
}

export interface MissionJourReponse {
  id: string;
  mission_id: string;
  service_role: AppRole;
  statut: 'ok' | 'non';
  categorie_probleme: string;
  motif: string;
  resolu: boolean;
  resolu_by: string | null;
  resolu_at: string | null;
  auteur_id: string | null;
  auteur_nom: string;
  created_at: string;
  updated_at: string;
  missions_jour?: Pick<MissionJour, 'id' | 'date' | 'commande_id' | 'commande_ref' | 'client_nom' | 'priorite_rang' | 'statut'> | null;
}

export interface MissionJour {
  id: string;
  date: string;
  commande_id: string | null;
  commande_ref: string;
  client_nom: string;
  priorite_rang: number;
  objectif: string;
  statut: 'en_cours' | 'livree';
  inclure_rd_express?: boolean;
  created_by: string | null;
  created_by_nom: string;
  created_at: string;
  updated_at: string;
}

export interface ClientRecord {
  id: string;
  nom: string;
  telephone: string | null;
  telephone_secours: string | null;
  telephone_hors_service: boolean;
  telephone_secours_hors_service: boolean;
  contact_partage_note: string;
  created_at?: string;
  updated_at?: string;
}

export interface ClientTelephoneHistorique {
  id: string;
  lot_id: string | null;
  client_id: string;
  client_nom: string;
  action: 'repartition_slash' | 'ajout_secours' | 'modification' | 'hors_service' | 'inversion' | 'annulation';
  ancien_telephone: string | null;
  nouveau_telephone: string | null;
  ancien_secours: string | null;
  nouveau_secours: string | null;
  ancien_principal_hs: boolean;
  nouveau_principal_hs: boolean;
  ancien_secours_hs: boolean;
  nouveau_secours_hs: boolean;
  motif: string;
  statut: 'applique' | 'annule';
  auteur_id: string | null;
  auteur_nom: string;
  created_at: string;
  annulee_at: string | null;
  annulee_by: string | null;
}

export interface TacheReceptionPiece {
  id: string;
  tache_id: string;
  commande_id: string | null;
  commande_ligne_id: string | null;
  article: string;
  couleur: string;
  taille: string;
  source_type: 'etiquetage' | 'stock';
  type_piece: 'semi_fini' | 'fini';
  etape_reception?: 'impression' | 'presse';
  expediteur_role?: string | null;
  qte_prevue: number;
  qte_recue: number;
  ecart: number;
  ecart_signale: boolean;
  note: string;
  created_by: string | null;
  created_by_nom: string;
  created_at: string;
}

export interface TachePause {
  id: string;
  tache_id: string;
  motif: string;
  paused_by: string | null;
  paused_by_nom: string;
  paused_at: string;
  resumed_by: string | null;
  resumed_by_nom: string;
  resumed_at: string | null;
}

export interface ReportHistorique {
  id: string;
  lot_id: string;
  entite: 'mission_jour' | 'tache_jour';
  entite_id: string;
  date_origine: string;
  date_cible: string;
  statut_conserve: string;
  motif: string;
  reported_by: string | null;
  reported_by_nom: string;
  created_at: string;
}

export interface FinitionSuivi {
  id: string;
  commande_id: string;
  commande_ligne_id: string | null;
  source_type: 'chaine' | 'sous_traitant' | 'produit_fini_perso';
  chaine_source?: string;
  article: string;
  couleur: string;
  taille: string;
  qte_commandee: number;
  qte_recue?: number;
  qte_controlee: number;
  qte_emballee: number;
  qte_a_retoucher: number;
  qte_pret_non_stocke: number;
  qte_fini_stocke: number;
  qte_livree: number;
  note: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FinitionMouvement {
  id: string;
  finition_suivi_id: string;
  commande_id: string;
  type_action: 'reception_chaine' | 'controle' | 'emballage' | 'retouche' | 'pret_non_stocke' | 'reception_stock' | 'livraison';
  quantite: number;
  note: string;
  auteur_id: string | null;
  auteur_nom: string;
  created_at: string;
}

export interface AchatCatalogueItem {
  id: string;
  service: Exclude<ServiceAchat, 'autre'>;
  article: string;
  ordre: number;
  actif: boolean;
}

export type StatutPaiementAchat = 'non_paye' | 'partiel' | 'paye';

export interface BudgetService {
  id: string;
  mois: string;
  service: ServiceAchat;
  budget_tnd: number;
  note: string;
  updated_by: string | null;
  updated_at: string;
}

export interface DemandeAchat {
  id: string;
  service: ServiceAchat;
  article: string;
  est_autre: boolean;
  quantite: number;
  quantite_initiale?: number | null;
  unite: string;
  urgence: UrgenceAchat;
  commentaire: string;
  statut: StatutAchat;
  motif_refus: string;
  date_report?: string | null;
  motif_report?: string;
  demandeur_id: string | null;
  demandeur_nom: string;
  demandeur_role: string;
  decide_by: string | null;
  decide_at: string | null;
  commandee_by: string | null;
  commandee_at: string | null;
  recue_by: string | null;
  recue_at: string | null;
  finance_validated_by: string | null;
  finance_validated_at: string | null;
  bon_commande_ref: string | null;
  bon_commande_at: string | null;
  montant_estime: number | null;
  prix_unitaire?: number | null;
  fournisseur?: string;
  montant_reel?: number | null;
  statut_paiement?: StatutPaiementAchat;
  facture_ref?: string;
  date_paiement?: string | null;
  date_echeance?: string | null;
  fournisseur_id?: string | null;
  mode_paiement?: string;
  notes_finance?: string;
  created_at: string;
  updated_at: string;
}

export interface Fournisseur {
  id: string;
  nom: string;
  telephone: string;
  email: string;
  matricule_fiscal: string;
  delai_livraison_jours: number | null;
  conditions_paiement: string;
  notes: string;
  actif: boolean;
  created_at: string;
  updated_at: string;
}

export interface FinanceAuditLog {
  id: string;
  demande_id: string | null;
  bon_commande_ref: string;
  action: string;
  details: string;
  ancienne_valeur: string;
  nouvelle_valeur: string;
  auteur_id: string | null;
  auteur_nom: string;
  created_at: string;
}

export type TypePieceAchat = 'devis' | 'facture' | 'bl' | 'autre';

export interface DemandeAchatPiece {
  id: string;
  demande_id: string | null;
  bon_commande_ref: string;
  type_piece: TypePieceAchat;
  nom_fichier: string;
  url: string;
  uploaded_by: string | null;
  uploaded_by_nom: string;
  created_at: string;
}

export interface AlerteChangementVuEntry {
  role: string;
  user_id?: string;
  nom: string;
  at: string;
}

export interface CommandeAlerteChangement {
  id: string;
  commande_id: string;
  commande_ref: string;
  types_changement: TypeChangementAlerte[];
  message: string;
  image_url: string | null;
  auteur_id: string | null;
  auteur_nom: string;
  auteur_role: string;
  presse_cible: PresseRole | null;
  vu_responsable_at: string | null;
  vu_responsable_by: string | null;
  vu_responsable_nom: string;
  vu_presse_at: string | null;
  vu_presse_by: string | null;
  vu_presse_nom: string;
  vu_presse_role: PresseRole | null;
  vu_historique?: AlerteChangementVuEntry[];
  created_at: string;
}
