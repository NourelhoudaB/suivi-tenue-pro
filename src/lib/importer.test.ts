import { describe, expect, it } from 'vitest';
import { mapHeaders, parseDate, validateRows } from './importer';

describe('importer', () => {
  it('reconnaît les en-têtes avec accents et variantes', () => {
    const m = mapHeaders(['Client', 'Réf commande', 'Date de livraison', 'Modèle', 'Qté']);
    expect(m.reference).toBe('Réf commande');
    expect(m.dateLivraison).toBe('Date de livraison');
    expect(m.quantite).toBe('Qté');
  });
  it('parse les dates', () => {
    expect(parseDate('05/01/2027')).toBe('2027-01-05');
    expect(parseDate('2027-01-05')).toBe('2027-01-05');
    expect(parseDate('31/02/2027')).toBeNull();
    expect(parseDate(46027)).toBe('2026-01-05');
  });
  it('valide les lignes', () => {
    const { rows, missing } = validateRows([
      { Client: 'A', Référence: 'R1', Modèle: 'M1', Quantité: '10', Taille: 'M' },
      { Client: '', Référence: 'R1', Modèle: 'M1', Quantité: '0' },
    ]);
    expect(missing).toEqual([]);
    expect(rows[0].errors).toEqual([]);
    expect(rows[1].errors).toContain('Client manquant');
    expect(rows[1].errors).toContain('Quantité invalide');
  });
  it('signale les colonnes manquantes', () => {
    expect(validateRows([{ Foo: 1 }]).missing.length).toBe(4);
  });
});
