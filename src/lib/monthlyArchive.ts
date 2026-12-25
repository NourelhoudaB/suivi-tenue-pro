const TZ = 'Africa/Tunis';

export const NO_DATE_MONTH_KEY = 'sans-date';

export interface MonthBucket<T> {
  key: string;
  label: string;
  items: T[];
  count: number;
}

/**
 * Extrait la clé de mois 'YYYY-MM' à partir d'une date ISO ('YYYY-MM-DD' ou timestamp).
 * Retourne 'sans-date' si la date est absente ou invalide.
 */
export function getMonthKey(dateStr: string | null | undefined): string {
  if (!dateStr) return NO_DATE_MONTH_KEY;
  const trimmed = dateStr.trim();
  const isoMatch = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(trimmed);
  if (isoMatch) {
    const monthNum = Number(isoMatch[2]);
    if (monthNum >= 1 && monthNum <= 12) return `${isoMatch[1]}-${isoMatch[2]}`;
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return NO_DATE_MONTH_KEY;
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    timeZone: TZ,
  }).formatToParts(dt);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  if (!year || !month) return NO_DATE_MONTH_KEY;
  return `${year}-${month}`;
}

/**
 * Formate une clé 'YYYY-MM' en libellé français capitalisé (ex: 'Décembre 2026').
 */
export function formatMonthLabel(monthKey: string): string {
  if (!monthKey || monthKey === NO_DATE_MONTH_KEY) return 'Sans date';
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return monthKey;
  const dt = new Date(Date.UTC(year, month - 1, 15, 12, 0, 0));
  const raw = new Intl.DateTimeFormat('fr-FR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * Regroupe une liste d'éléments par mois décroissant (le mois le plus récent en premier).
 */
export function groupByMonth<T>(
  items: T[],
  getDate: (item: T) => string | null | undefined,
): MonthBucket<T>[] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = getMonthKey(getDate(item));
    const arr = map.get(key);
    if (arr) arr.push(item);
    else map.set(key, [item]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => {
      if (a === NO_DATE_MONTH_KEY) return 1;
      if (b === NO_DATE_MONTH_KEY) return -1;
      return b.localeCompare(a);
    })
    .map(([key, list]) => ({
      key,
      label: formatMonthLabel(key),
      items: list,
      count: list.length,
    }));
}

/**
 * Retourne la date de livraison la plus récente parmi les lignes expédiées d'une commande,
 * avec repli sur date_livraison puis date_commande.
 */
export function resolveCommandeDeliveryDate(cmd: {
  date_livraison?: string | null;
  date_commande?: string | null;
  last_update_at?: string | null;
  commande_lignes?: Array<{ expedie?: boolean; expedie_at?: string | null }> | null;
}): string | null {
  let latestExpedieAt: string | null = null;
  for (const l of cmd.commande_lignes ?? []) {
    if (l.expedie && l.expedie_at) {
      if (!latestExpedieAt || l.expedie_at > latestExpedieAt) {
        latestExpedieAt = l.expedie_at;
      }
    }
  }
  return latestExpedieAt || cmd.date_livraison || cmd.last_update_at || cmd.date_commande || null;
}
