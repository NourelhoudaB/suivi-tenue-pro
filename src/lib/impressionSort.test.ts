import { describe, expect, it } from 'vitest';
import {
  detectPersoCibleFromLignes,
  getTaskDeliveryDate,
  getTaskOriginPriority,
  isTaskPersonnalisee,
  sortImpressionTasks,
  validateEtiquetageSplit,
} from './impressionSort';

describe('impressionSort & etiquetage split', () => {
  it('sorts P1 (production after traceur) before P2 (stock), and within each: urgent first then earliest delivery date', () => {
    const mk = (
      id: string,
      priorite: 'haute' | 'normale',
      circuit: 'production' | 'stock',
      deliv: string | null,
    ) => ({
      id,
      priorite,
      circuit_perso: circuit,
      origine_note: circuit === 'stock' ? 'Circuit Stock → DTF' : 'Tracé terminé → DTF',
      nature_production: null,
      created_at: '2026-12-26T10:00:00Z',
      commandes: { reference: id, date_livraison: deliv },
      tache_details: { extras: { type_ligne: circuit === 'stock' ? 'standard' : 'personnalise' } } as never,
    });

    const items = [
      mk('p2-urg', 'haute', 'stock', '2026-12-27'),
      mk('p2-soon', 'normale', 'stock', '2026-12-28'),
      mk('p1-late', 'normale', 'production', '2026-12-30'),
      mk('p1-soon', 'normale', 'production', '2026-12-28'),
      mk('p1-urg-late', 'haute', 'production', '2026-12-31'),
      mk('p1-urg-soon', 'haute', 'production', '2026-12-29'),
      mk('p1-nodate', 'normale', 'production', null),
    ];

    expect(getTaskOriginPriority(items[0])).toBe(2);
    expect(getTaskOriginPriority(items[2])).toBe(1);

    const sorted = sortImpressionTasks(items).map((x) => x.id);
    expect(sorted).toEqual([
      'p1-urg-soon',
      'p1-urg-late',
      'p1-soon',
      'p1-late',
      'p1-nodate',
      'p2-urg',
      'p2-soon',
    ]);
  });

  it('extracts delivery date from commandes or extras.date_max', () => {
    expect(
      getTaskDeliveryDate({
        commandes: { reference: 'C1', date_livraison: '2026-12-29' },
        tache_details: null,
      }),
    ).toBe('2026-12-29');
    expect(
      getTaskDeliveryDate({
        commandes: null,
        tache_details: { extras: { date_max: 'Livraison 05/01/2027' } } as never,
      }),
    ).toBe('2027-01-05');
  });

  it('detects perso cible from commande_lignes', () => {
    expect(detectPersoCibleFromLignes([{ specs: { marquage: 'DTF' } }])).toBe('dtf');
    expect(detectPersoCibleFromLignes([{ specs: { marquage: 'Broderie' } }])).toBe('broderie');
    expect(
      detectPersoCibleFromLignes([
        { specs: { marquage: 'Broderie' } },
        { specs: { marquage: 'DTF' } },
      ]),
    ).toBe('les_deux');
    expect(detectPersoCibleFromLignes([{ specs: { marquage: 'Sans marquage' } }])).toBe('aucune');
  });

  it('validates etiquetage quantity split with overlap for les_deux', () => {
    // 30 pcs: 15 Broderie, 10 DTF, dont 5 avec les deux -> 20 perso + 10 standard = 30
    expect(
      validateEtiquetageSplit(30, 'les_deux', {
        qteBroderie: 15,
        qteDtf: 10,
        qteLesDeux: 5,
        qteStandard: 10,
      }).ok,
    ).toBe(true);

    // Overlap > min(b, d) should fail
    expect(
      validateEtiquetageSplit(30, 'les_deux', {
        qteBroderie: 15,
        qteDtf: 10,
        qteLesDeux: 12,
        qteStandard: 17,
      }).ok,
    ).toBe(false);

    // Standard single mode: 20 DTF + 10 Standard = 30
    expect(
      validateEtiquetageSplit(30, 'dtf', {
        qteBroderie: 0,
        qteDtf: 20,
        qteLesDeux: 0,
        qteStandard: 10,
      }).ok,
    ).toBe(true);
  });

  it('identifies standard vs personnalise correctly', () => {
    expect(isTaskPersonnalisee({ nature_production: 'reassort_stock', tache_details: null })).toBe(false);
    expect(isTaskPersonnalisee({ nature_production: 'personnalisee', tache_details: null })).toBe(true);
  });
});
