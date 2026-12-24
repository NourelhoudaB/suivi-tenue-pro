const TZ = 'Africa/Tunis';

/** 'YYYY-MM-DD' → 'DD/MM/YYYY' (sans décalage de fuseau) */
export function formatDate(d: string | null | undefined): string {
  if (!d) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (m && d.length === 10) return `${m[3]}/${m[2]}/${m[1]}`;
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ,
  }).format(dt);
}

export function formatDateTime(d: string | null | undefined): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ,
  }).format(dt).replace(',', '');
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

/** Calcule la durée en minutes entre started_at et finished_at (ou maintenant si en cours). */
export function calcDurationMinutes(startedAt?: string | null, finishedAt?: string | null): number | null {
  if (!startedAt) return null;
  const start = new Date(startedAt).getTime();
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round((end - start) / 60000);
}

/** Formate un nombre de minutes en texte lisible ("1h 25min", "18 min", "< 1 min"). */
export function formatMinutes(totalMinutes: number | null): string {
  if (totalMinutes === null || totalMinutes < 0) return '—';
  if (totalMinutes < 1) return '< 1 min';
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}min`;
}

/** Formate la durée d'une tâche entre Démarrer et Terminer. */
export function formatTaskDuration(startedAt?: string | null, finishedAt?: string | null): string {
  const mins = calcDurationMinutes(startedAt, finishedAt);
  if (mins === null) return '—';
  const txt = formatMinutes(mins);
  return finishedAt ? txt : `En cours (${txt})`;
}

/**
 * Recherche insensible à la casse et tolérante aux espaces/tirets
 * (permet de retrouver par N° de commande ex: "245" ou "CMD-...", N° téléphone client, nom, etc.).
 */
export function matchesOrderSearch(query: string, fields: Array<string | null | undefined>): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  if (hay.includes(q)) return true;
  const qCompact = q.replace(/[^a-z0-9]/g, '');
  if (qCompact.length >= 2) {
    const hayCompact = hay.replace(/[^a-z0-9]/g, '');
    if (hayCompact.includes(qCompact)) return true;
  }
  return false;
}

/** Autorise uniquement les URLs http(s) ou chemins relatifs sûrs (bloque javascript:, data:, etc.). */
export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    return null;
  } catch {
    return null;
  }
}

/** Neutralise l'injection de formules Excel (=, +, -, @, tab, CR) et échappe les guillemets CSV. */
export function escapeCsvCell(v: unknown): string {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}
