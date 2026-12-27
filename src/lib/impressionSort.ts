import { hasBroderie, hasDTF } from './constants';
import type { EtiquetagePersoCible, TacheJour } from './types';

/** Détermine si une tâche d'impression est personnalisée (true) ou standard (false). */
export function isTaskPersonnalisee(task: Pick<TacheJour, 'nature_production' | 'tache_details'>): boolean {
  const ex = task.tache_details?.extras ?? {};
  const typeLigne = (ex.type_ligne ?? '').trim().toLowerCase();
  if (typeLigne === 'personnalise') return true;
  if (typeLigne === 'standard') return false;

  if (task.nature_production === 'personnalisee' || task.nature_production === 'mixte') return true;
  if (task.nature_production === 'reassort_stock') return false;

  const marq = (ex.type_marquage ?? '').trim().toLowerCase();
  if (marq === 'sans marquage' || marq === 'aucun' || marq === 'standard') return false;
  if (marq && (hasDTF(marq) || hasBroderie(marq))) return true;

  return false;
}

/** Extrait la date de livraison ISO (YYYY-MM-DD) la plus fiable d'une tâche, ou null si absente. */
export function getTaskDeliveryDate(task: Pick<TacheJour, 'commandes' | 'tache_details'>): string | null {
  const direct = task.commandes?.date_livraison?.trim();
  if (direct && /^\d{4}-\d{2}-\d{2}/.test(direct)) return direct.slice(0, 10);

  const ex = task.tache_details?.extras ?? {};
  const exIso = ex.date_livraison?.trim();
  if (exIso && /^\d{4}-\d{2}-\d{2}/.test(exIso)) return exIso.slice(0, 10);

  // Fallback sur ex.date_max format "Livraison JJ/MM/AAAA" ou "JJ/MM/AAAA"
  const rawMax = ex.date_max?.trim() ?? '';
  const m = rawMax.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;

  return null;
}

/** Détermine si une tâche DTF/Broderie provient du circuit Stock (Priorité 2) ou de la Production après Tracé (Priorité 1). */
export function isTaskFromStock(
  task: Pick<TacheJour, 'circuit_perso' | 'origine_note' | 'tache_details'>,
): boolean {
  if (task.circuit_perso === 'stock') return true;
  const ex = task.tache_details?.extras ?? {};
  if (ex.produit_fini === '1' || ex.broderie_provenance === 'stock' || ex.dtf_support === 'produit_fini') {
    return true;
  }
  const note = (task.origine_note ?? '').toLowerCase();
  if (note.includes('circuit stock')) return true;
  return false;
}

/** Retourne le rang de priorité métier : 1 = Production (après Traceur terminé), 2 = Stock. */
export function getTaskOriginPriority(
  task: Pick<TacheJour, 'circuit_perso' | 'origine_note' | 'tache_details'>,
): 1 | 2 {
  return isTaskFromStock(task) ? 2 : 1;
}

/** Libellé & style de badge pour afficher clairement l'origine et la priorité (P1 / P2). */
export function getTaskOriginBadge(
  task: Pick<TacheJour, 'circuit_perso' | 'origine_note' | 'tache_details'>,
): { priority: 1 | 2; label: string; shortLabel: string; className: string } {
  const priority = getTaskOriginPriority(task);
  if (priority === 1) {
    return {
      priority: 1,
      label: 'P1 · Production (après Tracé)',
      shortLabel: 'P1 · Production',
      className: 'bg-purple-100 text-purple-900 border border-purple-300',
    };
  }
  return {
    priority: 2,
    label: 'P2 · Stock',
    shortLabel: 'P2 · Stock',
    className: 'bg-emerald-100 text-emerald-900 border border-emerald-300',
  };
}

/**
 * Tri unifié DTF & Broderie :
 * 1. Priorité 1 : commandes personnalisées de production (après Traceur terminé)
 * 2. Priorité 2 : articles envoyés par le responsable stock
 * 3. Dans chaque priorité : urgentes d'abord (priorite === 'haute'),
 *    puis date de livraison la plus proche (null en dernier),
 *    puis plus récentes (created_at desc).
 */
export function sortPersoTasks<
  T extends Pick<TacheJour, 'priorite' | 'circuit_perso' | 'origine_note' | 'nature_production' | 'tache_details' | 'commandes' | 'created_at'>,
>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const aPrio = getTaskOriginPriority(a);
    const bPrio = getTaskOriginPriority(b);
    if (aPrio !== bPrio) return aPrio - bPrio;

    const aUrg = a.priorite === 'haute' ? 0 : 1;
    const bUrg = b.priorite === 'haute' ? 0 : 1;
    if (aUrg !== bUrg) return aUrg - bUrg;

    const aDel = getTaskDeliveryDate(a);
    const bDel = getTaskDeliveryDate(b);
    if (aDel && bDel && aDel !== bDel) return aDel.localeCompare(bDel);
    if (aDel && !bDel) return -1;
    if (!aDel && bDel) return 1;

    return (b.created_at ?? '').localeCompare(a.created_at ?? '');
  });
}

/** Alias conservé pour l'Impression (DTF / Presses / Machine DTF). */
export const sortImpressionTasks = sortPersoTasks;

/** Détecte automatiquement le type de personnalisation d'une commande à partir de ses lignes. */
export function detectPersoCibleFromLignes(
  lignes?: Array<{ specs?: { marquage?: string } | null }> | null,
): EtiquetagePersoCible {
  let broderie = false;
  let dtf = false;
  for (const l of lignes ?? []) {
    const m = l.specs?.marquage ?? '';
    if (hasBroderie(m)) broderie = true;
    if (hasDTF(m)) dtf = true;
  }
  if (broderie && dtf) return 'les_deux';
  if (broderie) return 'broderie';
  if (dtf) return 'dtf';
  return 'aucune';
}

export interface EtiquetageQtySplit {
  qteBroderie: number;
  qteDtf: number;
  qteLesDeux: number;
  qteStandard: number;
}

/**
 * Valide la répartition des quantités sur un ordre d'étiquetage :
 * total = qteBroderie + qteDtf - qteLesDeux + qteStandard
 * avec 0 <= qteLesDeux <= min(qteBroderie, qteDtf)
 */
export function validateEtiquetageSplit(
  total: number,
  persoCible: EtiquetagePersoCible,
  split: EtiquetageQtySplit,
): { ok: boolean; computedTotal: number; error?: string } {
  const b = Math.max(0, Math.floor(split.qteBroderie || 0));
  const d = Math.max(0, Math.floor(split.qteDtf || 0));
  const both = Math.max(0, Math.floor(split.qteLesDeux || 0));
  const std = Math.max(0, Math.floor(split.qteStandard || 0));

  if (persoCible === 'aucune') {
    return { ok: true, computedTotal: total };
  }
  if (persoCible === 'broderie') {
    const computed = b + std;
    if (computed !== total) {
      return { ok: false, computedTotal: computed, error: `La somme Broderie (${b}) + Standard (${std}) = ${computed} doit égaler ${total} pcs.` };
    }
    return { ok: true, computedTotal: computed };
  }
  if (persoCible === 'dtf') {
    const computed = d + std;
    if (computed !== total) {
      return { ok: false, computedTotal: computed, error: `La somme DTF (${d}) + Standard (${std}) = ${computed} doit égaler ${total} pcs.` };
    }
    return { ok: true, computedTotal: computed };
  }
  // les_deux
  if (both > Math.min(b, d)) {
    return {
      ok: false,
      computedTotal: b + d - both + std,
      error: `"Dont pièces avec les deux" (${both}) ne peut pas dépasser le minimum entre Broderie (${b}) et DTF (${d}).`,
    };
  }
  const computed = b + d - both + std;
  if (computed !== total) {
    return {
      ok: false,
      computedTotal: computed,
      error: `Répartition incohérente : Broderie (${b}) + DTF (${d}) − Les deux (${both}) + Standard (${std}) = ${computed} ≠ ${total} pcs.`,
    };
  }
  return { ok: true, computedTotal: computed };
}
