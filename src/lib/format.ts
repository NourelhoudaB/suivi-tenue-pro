const TZ = 'Africa/Tunis';

/** 'YYYY-MM-DD' → 'DD/MM/YYYY' (sans décalage de fuseau) */
export function formatDate(d: string | null | undefined): string {
  if (!d) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (m && d.length === 10) return `${m[3]}/${m[2]}/${m[1]}`;
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ,
  }).format(new Date(d));
}

export function formatDateTime(d: string | null | undefined): string {
  if (!d) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ,
  }).format(new Date(d)).replace(',', '');
}

/** Date du jour en Tunisie au format YYYY-MM-DD */
export function todayTN(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
}

export function isLate(due: string | null | undefined): boolean {
  return !!due && due < todayTN();
}

export function num(n: number, digits = 2): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(n);
}
