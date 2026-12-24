import type { MissionJour, SemiFiniMouvement } from './types';

export interface CoupeTaskLite {
  id: string;
  commande_id: string | null;
  statut: string;
  modele: string;
  date: string;
  tache_details?: {
    quantite_prevue?: number | null;
    tissu_couleur?: string | null;
    extras?: Record<string, string> | null;
  } | null;
}

export interface CoupeReceivedEntry {
  key: string;
  source: 'coupe' | 'etiquetage';
  article: string;
  couleur: string;
  taille: string;
  quantite: number;
  date: string;
  note: string;
}

export interface ExpressSortableCommande {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  est_urgent?: boolean;
  rd_express_priorite_active?: boolean;
  rd_express_ordre?: number | null;
}

/**
 * Trie les commandes R&D / Chaîne Express selon l'ordre dédié organisé par Ordo :
 * 1. Commandes cliquées prioritaires par Ordo (rd_express_priorite_active = true), par rd_express_ordre croissant (1, 2, 3…)
 * 2. Commandes urgentes
 * 3. Livraison la plus proche
 * 4. Date de commande la plus récente
 */
export function sortRdExpressByOrdoOrder<T extends ExpressSortableCommande>(commandes: T[]): T[] {
  return [...commandes].sort((a, b) => {
    const pa = a.rd_express_priorite_active ? 0 : 1;
    const pb = b.rd_express_priorite_active ? 0 : 1;
    if (pa !== pb) return pa - pb;

    const oa = a.rd_express_ordre ?? Number.POSITIVE_INFINITY;
    const ob = b.rd_express_ordre ?? Number.POSITIVE_INFINITY;
    if (oa !== ob) return oa - ob;

    const ua = a.est_urgent ? 0 : 1;
    const ub = b.est_urgent ? 0 : 1;
    if (ua !== ub) return ua - ub;

    const da = a.date_livraison || '9999-12-31';
    const db = b.date_livraison || '9999-12-31';
    if (da !== db) return da.localeCompare(db);

    return (b.date_commande || '').localeCompare(a.date_commande || '');
  });
}

export function normKey(v?: string | null): string {
  return (v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Calcule le reste non produit encore simplement coupé :
 *   reste = max(0, qteRecue - qteFinie)
 */
export function computeResteNonProduitCoupe(qteRecue: number, qteFinie: number): number {
  const r = Number.isFinite(qteRecue) ? Math.max(0, Math.round(qteRecue)) : 0;
  const f = Number.isFinite(qteFinie) ? Math.max(0, Math.round(qteFinie)) : 0;
  return Math.max(0, r - f);
}

/**
 * Construit un index commande_id -> rang de priorité actif (1, 2, 3...)
 * ainsi qu'un index par référence normalisée si commande_id est absent.
 */
export interface ActivePriorityEntry {
  mission: MissionJour;
  /** Ordre séquentiel garanti unique : 1, 2, 3… (jamais deux #1) */
  ordre: number;
}

/**
 * Classe les missions actives dans un ordre strictement séquentiel (1, 2, 3…)
 * pour éviter les doublons "#1 / #1" lorsque des priorités viennent de dates différentes.
 */
export function rankActiveMissions(missions: MissionJour[]): ActivePriorityEntry[] {
  const active = [...missions]
    .filter((m) => m.statut === 'en_cours')
    .sort((a, b) => {
      const ra = a.priorite_rang ?? 999;
      const rb = b.priorite_rang ?? 999;
      if (ra !== rb) return ra - rb;
      const da = a.date || '9999-12-31';
      const db = b.date || '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      return (a.created_at || '').localeCompare(b.created_at || '');
    });
  return active.map((mission, idx) => ({ mission, ordre: idx + 1 }));
}

export function buildActivePriorityLookup(missions: MissionJour[]): {
  byCommandeId: Map<string, ActivePriorityEntry>;
  byRef: Map<string, ActivePriorityEntry>;
} {
  const byCommandeId = new Map<string, ActivePriorityEntry>();
  const byRef = new Map<string, ActivePriorityEntry>();
  for (const entry of rankActiveMissions(missions)) {
    const m = entry.mission;
    if (m.commande_id && !byCommandeId.has(m.commande_id)) {
      byCommandeId.set(m.commande_id, entry);
    }
    const rk = normKey(m.commande_ref);
    if (rk && !byRef.has(rk)) {
      byRef.set(rk, entry);
    }
  }
  return { byCommandeId, byRef };
}

export function getCommandePriorityMission(
  cmd: Pick<ExpressSortableCommande, 'id' | 'reference'>,
  lookup: { byCommandeId: Map<string, ActivePriorityEntry>; byRef: Map<string, ActivePriorityEntry> },
): ActivePriorityEntry | null {
  return lookup.byCommandeId.get(cmd.id) ?? lookup.byRef.get(normKey(cmd.reference)) ?? null;
}

/**
 * Trie les commandes pour Chaîne Express :
 * 1. Priorités actives (ordre 1, 2, 3…)
 * 2. Commandes marquées urgentes (est_urgent)
 * 3. Date de livraison la plus proche en premier
 * 4. Date de commande la plus récente
 */
export function sortRdExpressCommandes<T extends ExpressSortableCommande>(
  commandes: T[],
  lookup: { byCommandeId: Map<string, ActivePriorityEntry>; byRef: Map<string, ActivePriorityEntry> },
): T[] {
  return [...commandes].sort((a, b) => {
    const ma = getCommandePriorityMission(a, lookup);
    const mb = getCommandePriorityMission(b, lookup);
    const ra = ma ? ma.ordre : Number.POSITIVE_INFINITY;
    const rb = mb ? mb.ordre : Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra - rb;

    const ua = a.est_urgent ? 0 : 1;
    const ub = b.est_urgent ? 0 : 1;
    if (ua !== ub) return ua - ub;

    const da = a.date_livraison || '9999-12-31';
    const db = b.date_livraison || '9999-12-31';
    if (da !== db) return da.localeCompare(db);

    return (b.date_commande || '').localeCompare(a.date_commande || '');
  });
}

/**
 * Agrège les lots coupés / reçus d'après Coupe pour une commande donnée.
 * Combine :
 * - Les mouvements semi_fini_mouvements 'ajout' (créés par Coupe à la fin de coupe)
 * - Les mouvements 'production'/'etiquete'/'remise_etiquetage' destinés à chaine_express ou rd
 * - Repli sur les tâches Coupe terminées (tache_details.extras.coupe_lignes) si aucun mouvement 'ajout' n'existe
 */
export function extractCoupeEntriesForCommande(
  commandeId: string,
  mouvements: SemiFiniMouvement[],
  coupeTasks: CoupeTaskLite[],
): CoupeReceivedEntry[] {
  const entries: CoupeReceivedEntry[] = [];
  const cmdMouv = mouvements.filter((m) => m.commande_id === commandeId);

  const ajouts = cmdMouv.filter((m) => m.type_mouvement === 'ajout');
  const envoisExpress = cmdMouv.filter(
    (m) =>
      (m.type_mouvement === 'production' ||
        m.type_mouvement === 'etiquete' ||
        m.type_mouvement === 'remise_etiquetage') &&
      (m.destination === 'chaine_express' || m.destination === 'rd'),
  );

  for (const m of ajouts) {
    entries.push({
      key: `m-ajout-${m.id}`,
      source: 'coupe',
      article: m.article,
      couleur: m.couleur ?? '',
      taille: m.taille ?? '',
      quantite: Number(m.quantite) || 0,
      date: m.date_mouvement,
      note: m.note || 'Coupé (Coupe)',
    });
  }

  for (const m of envoisExpress) {
    entries.push({
      key: `m-env-${m.id}`,
      source: 'etiquetage',
      article: m.article,
      couleur: m.couleur ?? '',
      taille: m.taille ?? '',
      quantite: Number(m.quantite) || 0,
      date: m.date_mouvement,
      note: m.note || 'Envoyé vers Chaîne Express',
    });
  }

  // Repli : si la tâche Coupe est terminée mais n'a pas généré de mouvement 'ajout'
  if (ajouts.length === 0) {
    const doneCoupe = coupeTasks.filter((t) => t.commande_id === commandeId && t.statut === 'termine');
    for (const ct of doneCoupe) {
      const ex = ct.tache_details?.extras ?? {};
      const couleur = ct.tache_details?.tissu_couleur ?? '';
      let parsed = false;
      if (ex.coupe_lignes) {
        try {
          const arr = JSON.parse(ex.coupe_lignes) as { article?: string; taille?: string; quantite?: string | number }[];
          if (Array.isArray(arr) && arr.length > 0) {
            arr.forEach((row, idx) => {
              const q = parseInt(String(row.quantite ?? 0), 10) || 0;
              if (q > 0) {
                parsed = true;
                entries.push({
                  key: `ct-${ct.id}-${idx}`,
                  source: 'coupe',
                  article: (row.article || ct.modele || 'Article').trim(),
                  couleur,
                  taille: (row.taille || '').trim(),
                  quantite: q,
                  date: ct.date,
                  note: 'Coupé (Fiche Coupe terminée)',
                });
              }
            });
          }
        } catch {
          // ignore malformed json
        }
      }
      if (!parsed) {
        const q = parseInt(ex.coupe_total || '0', 10) || Number(ct.tache_details?.quantite_prevue ?? 0);
        if (q > 0) {
          entries.push({
            key: `ct-${ct.id}-tot`,
            source: 'coupe',
            article: ct.modele || 'Article',
            couleur,
            taille: '',
            quantite: q,
            date: ct.date,
            note: 'Coupé (Fiche Coupe terminée)',
          });
        }
      }
    }
  }

  return entries;
}

/**
 * Estime la quantité coupée / envoyée pour une ligne d'article précise (par article + taille).
 * Ne double-compte pas 'coupe' et 'etiquetage' : prend le maximum entre ce qui a été coupé et ce qui a été transféré.
 */
export function matchCoupeQtyForLine(
  line: { article: string; taille: string; couleur: string },
  entries: CoupeReceivedEntry[],
): number {
  const artNorm = normKey(line.article);
  const tailleNorm = normKey(line.taille);

  const matches = (e: CoupeReceivedEntry) => {
    const eArt = normKey(e.article);
    const artOk = !artNorm || !eArt || eArt.includes(artNorm) || artNorm.includes(eArt);
    const eTaille = normKey(e.taille);
    const tailleOk = !tailleNorm || !eTaille || eTaille === tailleNorm;
    return artOk && tailleOk;
  };

  let sumCoupe = 0;
  let sumEtiq = 0;
  for (const e of entries) {
    if (!matches(e)) continue;
    if (e.source === 'coupe') sumCoupe += e.quantite;
    else sumEtiq += e.quantite;
  }
  return Math.max(sumCoupe, sumEtiq);
}
