import { describe, expect, it } from 'vitest';
import { escapeCsvCell, formatDate, formatDateTime, matchesOrderSearch, sanitizeHttpUrl } from './format';

describe('format utilities', () => {
  it('formats valid ISO dates and gracefully handles invalid dates', () => {
    expect(formatDate('2026-12-23')).toBe('23/12/2026');
    expect(formatDate(null)).toBe('—');
    expect(formatDate('not-a-date')).toBe('—');
    expect(formatDateTime('invalid-timestamp')).toBe('—');
  });

  it('sanitizes URLs to allow only http(s) and safe relative paths', () => {
    expect(sanitizeHttpUrl('https://tenuepro.tn/products/polo')).toBe('https://tenuepro.tn/products/polo');
    expect(sanitizeHttpUrl('http://example.com/a.jpg')).toBe('http://example.com/a.jpg');
    expect(sanitizeHttpUrl('/logo.png')).toBe('/logo.png');
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeHttpUrl('//evil.example/x')).toBeNull();
    expect(sanitizeHttpUrl('')).toBeNull();
  });

  it('neutralizes CSV formula injection while escaping quotes', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(escapeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(escapeCsvCell('-2+3')).toBe('"\'-2+3"');
    expect(escapeCsvCell('@cmd')).toBe('"\'@cmd"');
    expect(escapeCsvCell('Polo "Pro"')).toBe('"Polo ""Pro"""');
  });

  it('matches order search tolerating punctuation and spaces', () => {
    expect(matchesOrderSearch('245', ['CMD-2026-245', 'Client'])).toBe(true);
    expect(matchesOrderSearch('cmd2026', ['CMD-2026-245'])).toBe(true);
    expect(matchesOrderSearch('xyz', ['CMD-2026-245'])).toBe(false);
  });
});
