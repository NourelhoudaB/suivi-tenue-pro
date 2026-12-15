export type AppRole =
  | 'admin' | 'responsable' | 'commercial' | 'matelassage' | 'coupe'
  | 'etiquetage' | 'semi_fini' | 'magasin_expedition';
export type Etape = 'matelassage' | 'coupe' | 'etiquetage' | 'semi_fini';
export type Statut = 'a_faire' | 'en_cours' | 'termine' | 'bloque';
export type Priorite = 'haute' | 'normale' | 'basse';
export type SousStatut = 'pret' | 'en_sous_assemblage' | 'en_attente' | 'termine';

export interface Profile {
  id: string;
  role: AppRole;
  full_name: string;
  phone: string | null;
  actif: boolean;
}
export interface Modele { id: string; code: string; nom: string }
export interface Client { id: string; nom: string }
export interface Ligne {
  id: string; commande_id: string; modele_id: string; taille: string; couleur: string;
  quantite: number; expedie: boolean; expedie_at: string | null; modeles?: Modele;
}
export interface Commande {
  id: string; reference: string; client_id: string; date_commande: string;
  date_livraison: string | null; statut: Statut; notes: string | null;
  clients?: Client; commande_lignes?: Ligne[];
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
  nouvelle_valeur: string | null; created_at: string; user_id: string | null;
}
