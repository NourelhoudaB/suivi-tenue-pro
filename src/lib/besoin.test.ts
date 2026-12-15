import { describe, expect, it } from 'vitest';
import { besoinToCsv, calculerBesoin } from './besoin';

const stock = [
  { matiereId: 'tissu', nom: 'Tissu', unite: 'm', dispo: 100 },
  { matiereId: 'bouton', nom: 'Boutons', unite: 'pcs', dispo: 1000 },
];

describe('calculerBesoin', () => {
  it('calcule Σ(qté × conso) × (1 + perte)', () => {
    const r = calculerBesoin(
      [{ modeleId: 'A', quantite: 40 }, { modeleId: 'A', quantite: 60 }],
      [{ modeleId: 'A', matiereId: 'tissu', consoParPiece: 1.2, pertePct: 5 }],
      stock,
    );
    expect(r).toHaveLength(1);
    expect(r[0].calcule).toBe(126); // 100 × 1.2 × 1.05
    expect(r[0].manque).toBe(26);
    expect(r[0].penurie).toBe(true);
  });

  it('additionne plusieurs modèles avec pertes différentes', () => {
    const r = calculerBesoin(
      [{ modeleId: 'A', quantite: 10 }, { modeleId: 'B', quantite: 10 }],
      [
        { modeleId: 'A', matiereId: 'tissu', consoParPiece: 1, pertePct: 10 },
        { modeleId: 'B', matiereId: 'tissu', consoParPiece: 2, pertePct: 0 },
      ],
      stock,
    );
    expect(r[0].calcule).toBe(31); // 11 + 20
    expect(r[0].penurie).toBe(false);
  });

  it('pas de pénurie quand le stock suffit', () => {
    const r = calculerBesoin(
      [{ modeleId: 'A', quantite: 100 }],
      [{ modeleId: 'A', matiereId: 'bouton', consoParPiece: 3, pertePct: 2 }],
      stock,
    );
    expect(r[0].calcule).toBe(306);
    expect(r[0].manque).toBe(0);
  });

  it('la correction manuelle remplace le calcul', () => {
    const r = calculerBesoin(
      [{ modeleId: 'A', quantite: 100 }],
      [{ modeleId: 'A', matiereId: 'tissu', consoParPiece: 1, pertePct: 0 }],
      stock,
      [{ matiereId: 'tissu', quantite: 150, note: 'chute coupe' }],
    );
    expect(r[0].calcule).toBe(100);
    expect(r[0].retenu).toBe(150);
    expect(r[0].manque).toBe(50);
    expect(r[0].note).toBe('chute coupe');
  });

  it('ignore les modèles absents de la commande et trie les pénuries en premier', () => {
    const r = calculerBesoin(
      [{ modeleId: 'A', quantite: 200 }],
      [
        { modeleId: 'A', matiereId: 'bouton', consoParPiece: 1, pertePct: 0 },
        { modeleId: 'A', matiereId: 'tissu', consoParPiece: 1, pertePct: 0 },
        { modeleId: 'Z', matiereId: 'tissu', consoParPiece: 9, pertePct: 0 },
      ],
      stock,
    );
    expect(r[0].matiereId).toBe('tissu');
    expect(r[0].calcule).toBe(200);
  });

  it('exporte en CSV avec BOM', () => {
    const csv = besoinToCsv(calculerBesoin(
      [{ modeleId: 'A', quantite: 1 }],
      [{ modeleId: 'A', matiereId: 'tissu', consoParPiece: 1, pertePct: 0 }], stock));
    expect(csv.startsWith('\uFEFF"Matière"')).toBe(true);
    expect(csv.split('\r\n')).toHaveLength(2);
  });
});
