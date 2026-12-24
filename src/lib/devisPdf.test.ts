import { describe, expect, it } from 'vitest';
import { computeDevisTotals, formatDateFrSlash, formatTnd } from './devisPdf';

describe('devisPdf Tunisian calculations', () => {
  it('matches the empty template totals (timbre 1,000 -> Total TTC 1,000)', () => {
    const res = computeDevisTotals([
      {
        id: '1',
        produit: 'Veste de chef vierge',
        quantite: 0,
        prix_unitaire_ht: 0,
        prix_unitaire_ht_remise: 0,
      },
    ]);
    expect(formatTnd(res.total_ht)).toBe('0,000');
    expect(formatTnd(res.total_ht_remise)).toBe('0,000');
    expect(formatTnd(res.montant_fodec)).toBe('0,000');
    expect(formatTnd(res.montant_tva)).toBe('0,000');
    expect(formatTnd(res.droit_timbre)).toBe('1,000');
    expect(formatTnd(res.livraison)).toBe('0,000');
    expect(formatTnd(res.total_ttc)).toBe('1,000');
  });

  it('computes HT, Remisé HT, Fodec 1%, TVA 19% on (HT+Fodec), Timbre and Livraison accurately', () => {
    const res = computeDevisTotals(
      [
        {
          id: '1',
          produit: 'Veste de chef vierge',
          quantite: 10,
          prix_unitaire_ht: 50,
          prix_unitaire_ht_remise: 45,
        },
      ],
      { fodec_pct: 1, tva_pct: 19, droit_timbre: 1, livraison: 7 },
    );
    // Total HT = 500, Total HT remisé = 450
    // Fodec 1% = 4.500
    // TVA 19% on (450 + 4.5) = 454.5 * 0.19 = 86.355
    // TTC = 450 + 4.5 + 86.355 + 1 + 7 = 548.855
    expect(res.total_ht).toBe(500);
    expect(res.total_ht_remise).toBe(450);
    expect(res.montant_fodec).toBe(4.5);
    expect(res.montant_tva).toBe(86.355);
    expect(res.total_ttc).toBe(548.855);
    expect(formatTnd(res.total_ttc)).toBe('548,855');
  });

  it('formats dates as DD/MM/YYYY', () => {
    expect(formatDateFrSlash('2026-01-03')).toBe('03/01/2026');
  });
});
