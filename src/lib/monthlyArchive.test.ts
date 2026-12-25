import { describe, expect, it } from 'vitest';
import {
  formatMonthLabel,
  getMonthKey,
  groupByMonth,
  NO_DATE_MONTH_KEY,
  resolveCommandeDeliveryDate,
} from './monthlyArchive';

describe('monthlyArchive', () => {
  it('extracts YYYY-MM keys from YYYY-MM-DD and ISO timestamps', () => {
    expect(getMonthKey('2026-12-25')).toBe('2026-12');
    expect(getMonthKey('2026-01-05')).toBe('2026-01');
    expect(getMonthKey('2026-11-18T14:30:00.000Z')).toBe('2026-11');
    expect(getMonthKey(null)).toBe(NO_DATE_MONTH_KEY);
    expect(getMonthKey('')).toBe(NO_DATE_MONTH_KEY);
    expect(getMonthKey('invalid')).toBe(NO_DATE_MONTH_KEY);
  });

  it('formats month keys into capitalized French month + year labels', () => {
    expect(formatMonthLabel('2026-12')).toBe('Décembre 2026');
    expect(formatMonthLabel('2026-01')).toBe('Janvier 2026');
    expect(formatMonthLabel('2026-08')).toBe('Août 2026');
    expect(formatMonthLabel(NO_DATE_MONTH_KEY)).toBe('Sans date');
  });

  it('groups items by month descending with sans-date last', () => {
    const items = [
      { id: '1', date: '2026-10-03' },
      { id: '2', date: '2026-12-20' },
      { id: '3', date: '2026-12-02' },
      { id: '4', date: null },
      { id: '5', date: '2026-11-15' },
    ];
    const buckets = groupByMonth(items, (x) => x.date);
    expect(buckets.map((b) => [b.key, b.count])).toEqual([
      ['2026-12', 2],
      ['2026-11', 1],
      ['2026-10', 1],
      [NO_DATE_MONTH_KEY, 1],
    ]);
    expect(buckets[0].items.map((x) => x.id)).toEqual(['2', '3']);
  });

  it('resolves commande delivery date preferring latest expedie_at', () => {
    expect(
      resolveCommandeDeliveryDate({
        date_commande: '2026-10-01',
        date_livraison: '2026-10-15',
        commande_lignes: [
          { expedie: true, expedie_at: '2026-11-02T10:00:00Z' },
          { expedie: true, expedie_at: '2026-12-05T09:00:00Z' },
        ],
      }),
    ).toBe('2026-12-05T09:00:00Z');

    expect(
      resolveCommandeDeliveryDate({
        date_commande: '2026-10-01',
        date_livraison: '2026-10-20',
        commande_lignes: [{ expedie: true, expedie_at: null }],
      }),
    ).toBe('2026-10-20');
  });
});
