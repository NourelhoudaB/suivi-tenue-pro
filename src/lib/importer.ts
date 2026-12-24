export interface ImportRow {
  line: number;
  client: string; reference: string; dateLivraison: string | null;
  modele: string; taille: string; couleur: string; quantite: number;
  errors: string[];
}

const norm = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const SYNONYMS: Record<string, string[]> = {
  client: ['client', 'nom client', 'societe'],
  reference: ['reference', 'ref', 'reference commande', 'ref commande', 'commande', 'n commande', 'num commande', 'no commande'],
  dateLivraison: ['date livraison', 'livraison', 'date de livraison', 'delai', 'date liv'],
  modele: ['modele', 'model', 'article', 'designation', 'code modele', 'produit'],
  taille: ['taille', 'size', 'tailles'],
  couleur: ['couleur', 'color', 'coloris'],
  quantite: ['quantite', 'qte', 'qty', 'quantity', 'nombre'],
};

export function mapHeaders(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of headers) {
    const n = norm(h);
    for (const [key, syn] of Object.entries(SYNONYMS)) {
      if (!map[key] && syn.includes(n)) map[key] = h;
    }
  }
  return map;
}

/** Accepte JJ/MM/AAAA, JJ-MM-AAAA, AAAA-MM-JJ, Date Excel (nombre) → 'AAAA-MM-JJ' ou null */
export function parseDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date && !isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(s);
  if (m) return valid(+m[3], +m[2], +m[1]);
  m = /^(\d{4})[/.\-](\d{1,2})[/.\-](\d{1,2})/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  return null;
}
function valid(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function validateRows(raw: Record<string, unknown>[]): { rows: ImportRow[]; missing: string[] } {
  const headers = raw.length ? Object.keys(raw[0]) : [];
  const map = mapHeaders(headers);
  const required = ['client', 'reference', 'modele', 'quantite'];
  const labels: Record<string, string> = { client: 'Client', reference: 'Référence commande', modele: 'Modèle', quantite: 'Quantité' };
  const missing = required.filter((k) => !map[k]).map((k) => labels[k]);
  if (missing.length) return { rows: [], missing };

  const get = (r: Record<string, unknown>, k: string) => (map[k] ? String(r[map[k]] ?? '').trim() : '');
  const rows = raw.map((r, i): ImportRow => {
    const errors: string[] = [];
    const client = get(r, 'client');
    const reference = get(r, 'reference');
    const modele = get(r, 'modele');
    const qte = Number(get(r, 'quantite').replace(/\s/g, '').replace(',', '.'));
    const rawDate = map.dateLivraison ? r[map.dateLivraison] : null;
    const dateLivraison = parseDate(rawDate);
    if (!client) errors.push('Client manquant');
    if (!reference) errors.push('Référence manquante');
    if (!modele) errors.push('Modèle manquant');
    if (!Number.isInteger(qte) || qte <= 0) errors.push('Quantité invalide');
    if (rawDate && !dateLivraison) errors.push('Date invalide');
    return {
      line: i + 2, client, reference, dateLivraison, modele,
      taille: get(r, 'taille') || 'U', couleur: get(r, 'couleur'),
      quantite: Number.isInteger(qte) ? qte : 0, errors,
    };
  });
  return { rows, missing: [] };
}

export async function parseFile(file: File): Promise<Record<string, unknown>[]> {
  if (/\.(xlsx|xls)$/i.test(file.name)) {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName || !wb.Sheets[firstSheetName]) return [];
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheetName], { defval: '', raw: true });
  }
  const { default: Papa } = await import('papaparse');
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, unknown>>(file, {
      header: true, skipEmptyLines: true, delimiter: '', // auto : « ; » ou « , »
      complete: (res) => resolve(res.data),
      error: reject,
    });
  });
}

export const CSV_TEMPLATE =
  'Client;Référence commande;Date livraison;Modèle;Taille;Couleur;Quantité\r\n' +
  'Hôtel Exemple;CMD-2026-100;30/01/2027;POLO-HOM;M;Blanc;40\r\n' +
  'Hôtel Exemple;CMD-2026-100;30/01/2027;POLO-HOM;L;Blanc;60\r\n';
