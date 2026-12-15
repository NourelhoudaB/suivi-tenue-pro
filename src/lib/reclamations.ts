import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';
import type {
  AppRole, CatalogueProduit, Reclamation, ReclamationLigne,
  ResteStock, SousTraitant, StatutReclamation,
} from './types';

const norm = (s: string) => s.trim().toLowerCase();

export interface LineStockPlan {
  ligneId: string;
  article: string;
  couleur: string;
  manquant: number | null;
  disponibleEnReste: number;
  fromReste: number;
  toCut: number;
  coverage: 'suffisant' | 'partiel' | 'insuffisant' | 'a_confirmer';
}

export interface AutoTaskPlan {
  role_cible: 'magasin_expedition' | 'coupe';
  article: string;
  couleur: string;
  quantite: number;
  origine: 'automatique';
  origine_note: string;
  type_travail: 'reclamation_sous_traitant';
}

export interface ValidationPlan {
  lines: LineStockPlan[];
  magasinTasks: AutoTaskPlan[];
  coupeTasks: AutoTaskPlan[];
  nextStatut: 'validee' | 'en_coupe';
  remainingRestes: { article: string; couleur: string; quantite: number }[];
}

/**
 * Calcule la disponibilité dans le stock Restes et le découpage automatique
 * en tâches Magasin (depuis restes) et/ou Coupe (manquant à couper).
 * Miroir pur de la RPC Postgres `valider_reclamation`.
 */
export function checkRestesAndSplit(
  numero: number,
  lignes: Pick<ReclamationLigne, 'id' | 'article' | 'couleur' | 'quantite_manquante'>[],
  restes: Pick<ResteStock, 'article' | 'couleur' | 'quantite'>[],
): ValidationPlan {
  const pool = new Map<string, number>();
  for (const r of restes) {
    const k = `${norm(r.article)}::${norm(r.couleur)}`;
    pool.set(k, (pool.get(k) ?? 0) + Math.max(0, r.quantite));
  }

  const lines: LineStockPlan[] = [];
  const magasinTasks: AutoTaskPlan[] = [];
  const coupeTasks: AutoTaskPlan[] = [];
  const note = `Réclamation sous-traitant #${numero}`;

  for (const ln of lignes) {
    const k = `${norm(ln.article)}::${norm(ln.couleur)}`;
    const dispo = pool.get(k) ?? 0;

    if (ln.quantite_manquante === null || ln.quantite_manquante <= 0) {
      lines.push({
        ligneId: ln.id, article: ln.article, couleur: ln.couleur,
        manquant: ln.quantite_manquante, disponibleEnReste: dispo,
        fromReste: 0, toCut: 0, coverage: 'a_confirmer',
      });
      continue;
    }

    const fromReste = Math.min(dispo, ln.quantite_manquante);
    const toCut = ln.quantite_manquante - fromReste;
    pool.set(k, dispo - fromReste);

    const coverage = toCut === 0 ? 'suffisant' : fromReste > 0 ? 'partiel' : 'insuffisant';
    lines.push({
      ligneId: ln.id, article: ln.article, couleur: ln.couleur,
      manquant: ln.quantite_manquante, disponibleEnReste: dispo,
      fromReste, toCut, coverage,
    });

    if (fromReste > 0) {
      magasinTasks.push({
        role_cible: 'magasin_expedition',
        article: ln.article,
        couleur: ln.couleur,
        quantite: fromReste,
        origine: 'automatique',
        origine_note: note,
        type_travail: 'reclamation_sous_traitant',
      });
    }
    if (toCut > 0) {
      coupeTasks.push({
        role_cible: 'coupe',
        article: ln.article,
        couleur: ln.couleur,
        quantite: toCut,
        origine: 'automatique',
        origine_note: note,
        type_travail: 'reclamation_sous_traitant',
      });
    }
  }

  const remainingRestes = [...pool.entries()].map(([k, quantite]) => {
    const [article, couleur] = k.split('::');
    return { article, couleur, quantite };
  });

  return {
    lines,
    magasinTasks,
    coupeTasks,
    nextStatut: coupeTasks.length > 0 ? 'en_coupe' : 'validee',
    remainingRestes,
  };
}

/** Vérifie si une transition de statut de réclamation est autorisée pour les rôles de l'utilisateur. */
export function canTransitionReclamation(
  from: StatutReclamation,
  to: StatutReclamation,
  roles: AppRole[],
): boolean {
  const isMgr = roles.includes('admin') || roles.includes('responsable');
  const isEtiq = roles.includes('etiquetage') || isMgr;

  if (from === 'signalee' && (to === 'validee' || to === 'en_coupe')) return isMgr;
  if ((from === 'validee' || from === 'en_coupe') && to === 'prete') return isMgr;
  if (from === 'prete' && to === 'envoyee') return isEtiq;
  if (from === 'envoyee' && to === 'cloturee') return isEtiq;
  return false;
}

/** Associe automatiquement une image du catalogue Tenue Pro par mot-clé sur l'article. */
export function matchCatalogueImage(article: string, produits: CatalogueProduit[]): CatalogueProduit | null {
  const q = norm(article);
  if (!q || q.length < 2) return null;
  return produits.find((p) => p.image_url && norm(p.titre).includes(q)) ?? null;
}

/** Statistiques Réclamations pour le Bilan de la journée et le graphique Recharts. */
export function computeReclamationStats(list: Reclamation[]) {
  const ouvertes = list.filter((r) => r.statut === 'signalee').length;
  const validees = list.filter((r) => r.statut === 'validee' || r.statut === 'en_coupe' || r.statut === 'prete').length;
  const envoyees = list.filter((r) => r.statut === 'envoyee').length;
  const cloturees = list.filter((r) => r.statut === 'cloturee').length;
  const enCours = list.filter((r) => r.statut !== 'cloturee').length;

  const bySt = new Map<string, { nom: string; total: number; ouvertes: number; pieces: number }>();
  const topMissing = new Map<string, { label: string; pieces: number; count: number }>();

  for (const rec of list) {
    const nom = rec.sous_traitants?.nom ?? 'Sous-traitant';
    const cur = bySt.get(nom) ?? { nom, total: 0, ouvertes: 0, pieces: 0 };
    cur.total += 1;
    if (rec.statut !== 'cloturee') cur.ouvertes += 1;

    for (const ln of rec.reclamation_lignes ?? []) {
      const q = ln.quantite_manquante ?? 0;
      cur.pieces += q;
      const key = `${ln.article} · ${ln.couleur || '—'}`;
      const m = topMissing.get(key) ?? { label: key, pieces: 0, count: 0 };
      m.pieces += q;
      m.count += 1;
      topMissing.set(key, m);
    }
    bySt.set(nom, cur);
  }

  return {
    total: list.length,
    ouvertes,
    validees,
    envoyees,
    cloturees,
    enCours,
    parSousTraitant: [...bySt.values()].sort((a, b) => b.total - a.total),
    topManquants: [...topMissing.values()].sort((a, b) => b.pieces - a.pieces).slice(0, 8),
  };
}

// ---------- Hooks Supabase ----------

export function useSousTraitants() {
  return useQuery({
    queryKey: ['sous_traitants'],
    queryFn: async () => {
      const { data, error } = await supabase.from('sous_traitants').select('*').order('nom');
      if (error) throw error;
      return (data ?? []) as SousTraitant[];
    },
  });
}

export function useRestesStock() {
  return useQuery({
    queryKey: ['restes_stock'],
    queryFn: async () => {
      const { data, error } = await supabase.from('restes_stock').select('*').order('article').order('couleur');
      if (error) throw error;
      return (data ?? []) as ResteStock[];
    },
  });
}

export function useReclamations() {
  return useQuery({
    queryKey: ['reclamations'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reclamations')
        .select('*, sous_traitants(*), commandes(reference), reclamation_lignes(*)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Reclamation[];
    },
  });
}
