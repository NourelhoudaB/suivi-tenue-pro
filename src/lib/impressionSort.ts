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

/**
 * Tri Option B pour l'Impression (DTF / Presses) :
 * 1. Urgentes d'abord (priorite === 'haute')
 * 2. Personnalisées avant Standards
 * 3. Date de livraison la plus proche (null en dernier)
 * 4. Plus récentes en premier (created_at desc)
 */
export function sortImpressionTasks<T extends Pick<TacheJour, 'priorite' | 'nature_production' | 'tache_details' | 'commandes' | 'created_at'>>(
  list: T[],
): T[] {
  return [...list].sort((a, b) => {
    const aUrg = a.priorite === 'haute' ? 0 : 1;
    const bUrg = b.priorite === 'haute' ? 0 : 1;
    if (aUrg !== bUrg) return aUrg - bUrg;

    const aPerso = isTaskPersonnalisee(a) ? 0 : 1;
    const bPerso = isTaskPersonnalisee(b) ? 0 : 1;
    if (aPerso !== bPerso) return aPerso - bPerso;

    const aDel = getTaskDeliveryDate(a);
    const bDel = getTaskDeliveryDate(b);
    if (aDel && bDel && aDel !== bDel) return aDel.localeCompare(bDel);
    if (aDel && !bDel) return -1;
    if (!aDel && bDel) return 1;

    return (b.created_at ?? '').localeCompare(a.created_at ?? '');
  });
}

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
