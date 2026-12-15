/** Calcul du besoin matière : Σ(qté × conso) × (1 + perte%) – fonction pure (testée). */
export interface LigneQte { modeleId: string; quantite: number }
export interface Conso { modeleId: string; matiereId: string; consoParPiece: number; pertePct: number }
export interface OverrideIn { matiereId: string; quantite: number; note?: string }
export interface StockIn { matiereId: string; nom: string; unite: string; dispo: number }
export interface BesoinResult {
  matiereId: string; nom: string; unite: string;
  calcule: number;       // besoin calculé
  override: number | null;
  note: string;
  retenu: number;        // override si présent, sinon calcule
  dispo: number;
  manque: number;        // max(0, retenu - dispo)
  penurie: boolean;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function calculerBesoin(
  lignes: LigneQte[], consos: Conso[], stock: StockIn[], overrides: OverrideIn[] = [],
): BesoinResult[] {
  const qteParModele = new Map<string, number>();
  for (const l of lignes) qteParModele.set(l.modeleId, (qteParModele.get(l.modeleId) ?? 0) + l.quantite);

  const brut = new Map<string, number>();
  for (const c of consos) {
    const q = qteParModele.get(c.modeleId);
    if (!q) continue;
    // Σ(qté × conso) × (1 + perte) appliqué par modèle (la perte est propre à chaque modèle)
    brut.set(c.matiereId, (brut.get(c.matiereId) ?? 0) + q * c.consoParPiece * (1 + c.pertePct / 100));
  }
  const ov = new Map(overrides.map((o) => [o.matiereId, o]));
  const ids = new Set<string>([...brut.keys(), ...ov.keys()]);

  const out: BesoinResult[] = [];
  for (const id of ids) {
    const s = stock.find((x) => x.matiereId === id);
    const calcule = r2(brut.get(id) ?? 0);
    const o = ov.get(id);
    const retenu = o ? r2(o.quantite) : calcule;
    const dispo = s?.dispo ?? 0;
    const manque = r2(Math.max(0, retenu - dispo));
    out.push({
      matiereId: id, nom: s?.nom ?? '?', unite: s?.unite ?? '',
      calcule, override: o ? r2(o.quantite) : null, note: o?.note ?? '',
      retenu, dispo, manque, penurie: manque > 0,
    });
  }
  return out.sort((a, b) => Number(b.penurie) - Number(a.penurie) || a.nom.localeCompare(b.nom, 'fr'));
}

export function besoinToCsv(rows: BesoinResult[]): string {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const head = ['Matière', 'Unité', 'Besoin calculé', 'Correction manuelle', 'Note', 'Besoin retenu', 'Stock dispo', 'Manque'];
  const lines = rows.map((r) =>
    [r.nom, r.unite, r.calcule, r.override ?? '', r.note, r.retenu, r.dispo, r.manque].map(esc).join(';'));
  return '\uFEFF' + [head.map(esc).join(';'), ...lines].join('\r\n');
}
