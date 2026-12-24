import { describe, expect, it } from 'vitest';
import {
  buildActivePriorityLookup,
  computeResteNonProduitCoupe,
  extractCoupeEntriesForCommande,
  matchCoupeQtyForLine,
  rankActiveMissions,
  sortRdExpressByOrdoOrder,
  sortRdExpressCommandes,
  type CoupeTaskLite,
} from './rdExpress';
import type { MissionJour, SemiFiniMouvement } from './types';

function makeMission(overrides: Partial<MissionJour>): MissionJour {
  return {
    id: 'm1',
    date: '2026-12-24',
    commande_id: null,
    commande_ref: '',
    client_nom: '',
    priorite_rang: 1,
    objectif: '',
    statut: 'en_cours',
    created_by: null,
    created_by_nom: 'Ordo',
    created_at: '2026-12-24T08:00:00Z',
    updated_at: '2026-12-24T08:00:00Z',
    ...overrides,
  };
}

describe('rdExpress helpers', () => {
  it('computes reste non produit encore simplement coupe accurately', () => {
    expect(computeResteNonProduitCoupe(20, 8)).toBe(12);
    expect(computeResteNonProduitCoupe(10, 10)).toBe(0);
    expect(computeResteNonProduitCoupe(10, 15)).toBe(0);
    expect(computeResteNonProduitCoupe(0, 0)).toBe(0);
    expect(computeResteNonProduitCoupe(-5, 2)).toBe(0);
  });

  it('sorts commandes by active priority rank, then urgent, then delivery date', () => {
    const missions = [
      makeMission({ id: 'm2', commande_id: 'c2', commande_ref: 'CMD-2', priorite_rang: 2 }),
      makeMission({ id: 'm1', commande_id: 'c3', commande_ref: 'CMD-3', priorite_rang: 1 }),
      makeMission({ id: 'm3', commande_id: 'c4', commande_ref: 'CMD-4', priorite_rang: 1, statut: 'livree' }),
    ];
    const lookup = buildActivePriorityLookup(missions);

    const cmds = [
      { id: 'c1', reference: 'CMD-1', date_commande: '2026-12-20', date_livraison: '2026-12-30', est_urgent: false },
      { id: 'c4', reference: 'CMD-4', date_commande: '2026-12-21', date_livraison: '2026-12-26', est_urgent: true },
      { id: 'c2', reference: 'CMD-2', date_commande: '2026-12-19', date_livraison: '2026-12-29', est_urgent: false },
      { id: 'c3', reference: 'CMD-3', date_commande: '2026-12-18', date_livraison: '2026-12-31', est_urgent: false },
    ];

    const sorted = sortRdExpressCommandes(cmds, lookup);
    expect(sorted.map((c) => c.id)).toEqual(['c3', 'c2', 'c4', 'c1']);
  });

  it('assigns strict sequential ranks 1, 2, 3 even when multiple active missions share priorite_rang 1', () => {
    const missions = [
      makeMission({ id: 'm-new', date: '2026-12-24', commande_ref: 'CMD-2', priorite_rang: 1 }),
      makeMission({ id: 'm-old', date: '2026-12-22', commande_ref: 'CMD-1', priorite_rang: 1 }),
      makeMission({ id: 'm-third', date: '2026-12-24', commande_ref: 'CMD-3', priorite_rang: 2 }),
    ];
    const ranked = rankActiveMissions(missions);
    expect(ranked.map((r) => [r.ordre, r.mission.commande_ref])).toEqual([
      [1, 'CMD-1'],
      [2, 'CMD-2'],
      [3, 'CMD-3'],
    ]);
  });

  it('sorts R&D/Express orders strictly by Ordo priority flag and rd_express_ordre', () => {
    const cmds = [
      { id: 'c1', reference: 'CMD-1', date_commande: '2026-12-24', date_livraison: '2026-12-25', est_urgent: true, rd_express_priorite_active: false, rd_express_ordre: null },
      { id: 'c2', reference: 'CMD-2', date_commande: '2026-12-20', date_livraison: '2026-12-30', est_urgent: false, rd_express_priorite_active: true, rd_express_ordre: 2 },
      { id: 'c3', reference: 'CMD-3', date_commande: '2026-12-19', date_livraison: '2026-12-31', est_urgent: false, rd_express_priorite_active: true, rd_express_ordre: 1 },
    ];
    expect(sortRdExpressByOrdoOrder(cmds).map((c) => c.id)).toEqual(['c3', 'c2', 'c1']);
  });

  it('extracts coupe entries from semi_fini_mouvements and falls back to completed coupe tasks', () => {
    const mouvs: SemiFiniMouvement[] = [
      {
        id: 'mv1',
        date_mouvement: '2026-12-24',
        semi_fini_id: null,
        tache_id: 't1',
        commande_id: 'cmd-a',
        type_mouvement: 'ajout',
        article: 'Blouse médicale - Clinique X',
        couleur: 'Blanc',
        taille: 'M',
        quantite: 15,
        destination: '',
        operateur: '',
        note: 'Ajout Coupe',
        created_by: null,
        created_at: '2026-12-24T09:00:00Z',
      },
    ];
    const entries = extractCoupeEntriesForCommande('cmd-a', mouvs, []);
    expect(entries).toHaveLength(1);
    expect(matchCoupeQtyForLine({ article: 'Blouse médicale', taille: 'M', couleur: 'Blanc' }, entries)).toBe(15);
    expect(matchCoupeQtyForLine({ article: 'Blouse médicale', taille: 'L', couleur: 'Blanc' }, entries)).toBe(0);

    const tasks: CoupeTaskLite[] = [
      {
        id: 'ct1',
        commande_id: 'cmd-b',
        statut: 'termine',
        modele: 'Tablier',
        date: '2026-12-24',
        tache_details: {
          tissu_couleur: 'Noir',
          quantite_prevue: 12,
          extras: {
            coupe_lignes: JSON.stringify([{ article: 'Tablier', taille: 'U', quantite: '12' }]),
          },
        },
      },
    ];
    const fallbackEntries = extractCoupeEntriesForCommande('cmd-b', [], tasks);
    expect(fallbackEntries).toHaveLength(1);
    expect(matchCoupeQtyForLine({ article: 'Tablier', taille: 'U', couleur: 'Noir' }, fallbackEntries)).toBe(12);
  });
});
