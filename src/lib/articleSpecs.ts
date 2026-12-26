import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';
import type { AccessoireReferentiel, ArticleReferentiel, ArticleSpecs, TacheJour } from './types';

export const FAMILLES_ACCESSOIRES = [
  'Fermetures & attaches',
  'Fils',
  'Rubans & élastiques',
  'Renforts & doublures',
  'Étiquetage & marquage',
  'Personnalisation (consommables)',
  'Conditionnement',
] as const;

export const UNITES_ACCESSOIRES = [
  'pièce',
  'mètre',
  'bobine',
  'cône',
  'litre',
  'kg',
  'feuille',
  'rouleau',
] as const;

export const TISSUS_LIST = [
  'Serge',
  'Anti-javel',
  'Anti-javel Cogitex',
  'Crêpe',
  'Coton',
  'Poly-coton',
  'Imperméable',
  'Anti-feu',
  'Daim',
  'Molleton',
  'Piqué',
] as const;

export const COULEURS_LIST = [
  'Noir',
  'Blanc',
  'Bleu Marine',
  'Bleu Ciel',
  'Gris',
  'Gris Clair',
  'Beige',
  'Bordeaux',
  'Vert Bouteille',
  'Vert Médical',
  'Vert',
  'Marron',
  'Aubergine',
  'Rose',
  'Rouge',
  'Kaki',
  'Jaune',
] as const;

export const TAILLES_LIST = [
  'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL',
  'T1', 'T2', 'T3', '36', '38', '40', '42', '44', '46', '48', '50', 'Standard',
] as const;

export const BANDE_FLUO_LIST = [
  'Avec bande fluo',
  'Sans bande fluo',
  'Bande fluo renforcée',
] as const;

export const POCHES_LIST = [
  'Standard',
  'Sans poche poitrine',
  'Poche au milieu',
  'Poche au côté',
  'Poche intérieure zip',
  'Multi-poches',
] as const;

export const COL_LIST = [
  'Standard',
  'Col chemise',
  'Col rond',
  'Col V',
  'Col officier',
  'Sans col',
] as const;

export const FERMETURE_LIST = [
  'Standard',
  'Boutons cachés',
  'Boutons pression',
  'Zip / Fermeture éclair',
  'Scratch / Velcro',
] as const;

export const MARQUAGE_LIST = [
  'DTF',
  'Broderie',
  'Broderie + DTF',
  'Sans marquage',
] as const;

export const EMPLACEMENT_LIST = [
  'Cœur / Poitrine',
  'Dos',
  'Manche G',
  'Manche D',
  'Col',
  'Poche',
] as const;

export function useArticlesReferentiel(enabled = true) {
  return useQuery({
    queryKey: ['articles_referentiel'],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('articles_referentiel')
        .select('*')
        .eq('actif', true)
        .order('nom_officiel');
      if (error) return [] as ArticleReferentiel[];
      return (data ?? []) as ArticleReferentiel[];
    },
  });
}

export function useAccessoiresReferentiel(enabled = true) {
  return useQuery({
    queryKey: ['accessoires_referentiel'],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('accessoires_referentiel')
        .select('*')
        .eq('actif', true)
        .order('famille')
        .order('nom');
      if (error) return [] as AccessoireReferentiel[];
      return (data ?? []) as AccessoireReferentiel[];
    },
  });
}

export function extractSpecsFromTask(task: Pick<TacheJour, 'specs' | 'instructions' | 'tache_details'>): {
  couleur?: string;
  taille?: string;
  specs: ArticleSpecs;
} {
  const d = task.tache_details;
  const ex = d?.extras ?? {};
  const base = task.specs ?? {};
  const taillesTxt = d?.tailles?.length
    ? d.tailles.map((t) => (t.quantite > 0 ? `${t.taille}×${t.quantite}` : t.taille)).join(', ')
    : undefined;
  return {
    couleur: d?.tissu_couleur || undefined,
    taille: taillesTxt,
    specs: {
      tissu: base.tissu || d?.tissu_ref || undefined,
      bande_fluo: base.bande_fluo || undefined,
      poches: base.poches || undefined,
      col: base.col || undefined,
      fermeture: base.fermeture || undefined,
      marquage: base.marquage || ex.type_marquage || undefined,
      emplacement: base.emplacement || ex.emplacements || undefined,
      note_exceptionnelle: base.note_exceptionnelle || ex.rque || undefined,
    },
  };
}

export function formatSpecsSummary(specs?: ArticleSpecs | null): string {
  if (!specs) return '';
  const parts: string[] = [];
  if (specs.tissu) parts.push(`Tissu : ${specs.tissu}`);
  if (specs.bande_fluo) parts.push(`Bande : ${specs.bande_fluo}`);
  if (specs.poches) parts.push(`Poches : ${specs.poches}`);
  if (specs.col) parts.push(`Col : ${specs.col}`);
  if (specs.fermeture) parts.push(`Fermeture : ${specs.fermeture}`);
  if (specs.marquage) parts.push(`Marquage : ${specs.marquage}`);
  if (specs.emplacement) parts.push(`Emplacement : ${specs.emplacement}`);
  return parts.join(' · ');
}
