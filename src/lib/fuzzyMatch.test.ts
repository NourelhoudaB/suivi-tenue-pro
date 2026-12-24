import { describe, expect, it } from 'vitest';
import { findSimilarOptions, type SmartOption } from './fuzzyMatch';

describe('fuzzyMatch – détection des noms proches', () => {
  const clients: SmartOption[] = [
    { id: '1', label: 'Linda' },
    { id: '2', label: 'CAPELLO' },
    { id: '3', label: 'SMS TECH' },
  ];

  const articles: SmartOption[] = [
    { id: 'a', label: 'Sweatshirt Flexi Pro' },
    { id: 'b', label: 'Pantalon Industriel' },
    { id: 'c', label: 'Tablier imperméable noir' },
  ];

  it('propose Linda pour Lynda et Liiinda', () => {
    expect(findSimilarOptions('Lynda', clients)[0]?.label).toBe('Linda');
    expect(findSimilarOptions('Liiinda', clients)[0]?.label).toBe('Linda');
  });

  it('propose CAPELLO pour capelo', () => {
    expect(findSimilarOptions('capelo', clients)[0]?.label).toBe('CAPELLO');
  });

  it('propose Sweatshirt Flexi Pro pour sweet et swit', () => {
    expect(findSimilarOptions('sweet', articles)[0]?.label).toBe('Sweatshirt Flexi Pro');
    expect(findSimilarOptions('swit', articles)[0]?.label).toBe('Sweatshirt Flexi Pro');
  });

  it('propose Pantalon Industriel pour PANTALON INDUSTRUIL', () => {
    expect(findSimilarOptions('PANTALON INDUSTRUIL', articles)[0]?.label).toBe('Pantalon Industriel');
  });

  it('ne retourne rien si correspondance exacte', () => {
    expect(findSimilarOptions('Linda', clients)).toEqual([]);
  });
});
