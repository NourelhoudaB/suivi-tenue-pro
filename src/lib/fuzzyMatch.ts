/**
 * Normalisation et détection de noms proches pour prévenir les doublons
 * (ex: Lynda / Linda / Liiinda, sweatshirt / sweet / swit, capelo / CAPELLO).
 */

export function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalisation phonétique / anti-répétitions pour comparer deux saisies proches. */
export function phoneticKey(raw: string): string {
  return normalizeText(raw)
    .replace(/y/g, 'i')
    .replace(/ph/g, 'f')
    .replace(/ee|ea/g, 'i')
    .replace(/([a-z0-9])\1+/g, '$1') // Liiinda -> linda, capello -> capelo
    .replace(/\s+/g, '');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export interface SmartOption {
  id: string;
  label: string;
  sub?: string;
  img?: string;
  badge?: string;
}

/**
 * Retourne un score de similarité entre 0 et 1 (1 = quasi identique).
 */
export function similarityScore(query: string, candidate: string): number {
  const nq = normalizeText(query);
  const nc = normalizeText(candidate);
  if (!nq || !nc) return 0;
  if (nq === nc) return 1;

  const pq = phoneticKey(query);
  const pc = phoneticKey(candidate);
  if (pq && pc && pq === pc) return 0.96;

  // Préfixe ou inclusion forte (ex: "swit" / "sweet" dans "sweatshirt")
  if (pc.includes(pq) || pq.includes(pc)) {
    const ratio = Math.min(pq.length, pc.length) / Math.max(pq.length, pc.length);
    if (pq.length >= 3 && ratio >= 0.38) return Math.max(0.75, ratio);
  }

  const maxLen = Math.max(pq.length, pc.length);
  if (maxLen === 0) return 0;
  const dist = levenshtein(pq, pc);
  const score = 1 - dist / maxLen;

  // Vérifier aussi mot par mot (ex: "sweat" vs "sweat shirt manches raglan")
  const qWords = nq.split(' ').filter((w) => w.length >= 3);
  const cWords = nc.split(' ').filter((w) => w.length >= 3);
  let bestWordScore = 0;
  for (const qw of qWords) {
    const pqw = phoneticKey(qw);
    for (const cw of cWords) {
      const pcw = phoneticKey(cw);
      const wMax = Math.max(pqw.length, pcw.length);
      if (!wMax) continue;
      if (pqw.length >= 3 && (pcw.startsWith(pqw) || pqw.startsWith(pcw))) {
        bestWordScore = Math.max(bestWordScore, 0.85);
        continue;
      }
      const ws = 1 - levenshtein(pqw, pcw) / wMax;
      if (ws > bestWordScore) bestWordScore = ws;
    }
  }

  return Math.max(score, bestWordScore * 0.85);
}

/**
 * Retourne les suggestions proches pour "Voulez-vous dire ... ?"
 * uniquement si aucune correspondance exacte n'existe.
 */
export function findSimilarOptions(
  query: string,
  options: SmartOption[],
  limit = 3,
): SmartOption[] {
  const nq = normalizeText(query);
  if (nq.length < 2) return [];

  const exact = options.some((o) => normalizeText(o.label) === nq);
  if (exact) return [];

  const scored: { opt: SmartOption; score: number }[] = [];
  const seenLabels = new Set<string>();

  for (const opt of options) {
    const key = normalizeText(opt.label);
    if (seenLabels.has(key)) continue;
    const sc = similarityScore(query, opt.label);
    if (sc >= 0.58) {
      seenLabels.add(key);
      scored.push({ opt, score: sc });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.opt.label.localeCompare(b.opt.label))
    .slice(0, limit)
    .map((s) => s.opt);
}
