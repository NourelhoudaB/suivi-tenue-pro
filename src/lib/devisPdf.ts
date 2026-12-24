export interface DevisLigneInput {
  id: string;
  produit: string;
  quantite: number;
  prix_unitaire_ht: number;
  prix_unitaire_ht_remise: number;
}

export interface DevisLigneComputed extends DevisLigneInput {
  prix_total_ht: number;
  total_remise_ht: number;
}

export interface DevisTaxOptions {
  fodec_pct: number;
  tva_pct: number;
  droit_timbre: number;
  livraison: number;
}

export interface DevisTotals {
  lignes: DevisLigneComputed[];
  total_ht: number;
  total_ht_remise: number;
  montant_fodec: number;
  montant_tva: number;
  droit_timbre: number;
  livraison: number;
  total_ttc: number;
}

export interface DevisPdfData {
  numero?: string;
  reference: string;
  date_devis: string; // YYYY-MM-DD
  client_nom: string;
  client_info?: string;
  lignes: DevisLigneInput[];
  fodec_pct: number;
  tva_pct: number;
  droit_timbre: number;
  livraison: number;
}

export const TENUE_PRO_COMPANY = {
  nom: 'SOCIETE TENUE PRO SK',
  adresse: 'CITE ONS SAKIET EZIT DIVISION NUM 9,5 SFAX',
  tel: '(+216)56 666 996 / 58 666 182',
  mf: 'MF: 1935089G/A/M/000',
};

export function round3(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

/** Formate un montant tunisien à 3 décimales avec virgule (ex: 1 250,000 ou 1,000). */
export function formatTnd(n: number): string {
  const safe = round3(Number.isFinite(n) ? n : 0);
  const fixed = safe.toFixed(3);
  const [intPart, decPart] = fixed.split('.');
  const spacedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${spacedInt},${decPart}`;
}

export function formatDateFrSlash(isoDate?: string | null): string {
  if (!isoDate) return '';
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Calcul fiscal tunisien exact pour le Devis Tenue Pro :
 * - Prix Total HT = Qté × Prix unitaire HT
 * - Total remisé HT = Qté × Prix unitaire HT remisé
 * - Fodec (1% par défaut) = TOTAL HT (remisé) × fodec_pct / 100
 * - TVA (19% par défaut) = (TOTAL HT + Fodec) × tva_pct / 100
 * - Total TTC = TOTAL HT + Fodec + TVA + Droit de timbre + Livraison
 */
export function computeDevisTotals(
  lignes: DevisLigneInput[],
  opts: Partial<DevisTaxOptions> = {},
): DevisTotals {
  const fodecPct = Math.max(0, Number(opts.fodec_pct ?? 1) || 0);
  const tvaPct = Math.max(0, Number(opts.tva_pct ?? 19) || 0);
  const droitTimbre = round3(Math.max(0, Number(opts.droit_timbre ?? 1) || 0));
  const livraison = round3(Math.max(0, Number(opts.livraison ?? 0) || 0));

  const computedLignes: DevisLigneComputed[] = lignes.map((l) => {
    const qte = Math.max(0, Number(l.quantite) || 0);
    const pu = round3(Math.max(0, Number(l.prix_unitaire_ht) || 0));
    const puRem = round3(Math.max(0, Number(l.prix_unitaire_ht_remise) || 0));
    return {
      ...l,
      quantite: qte,
      prix_unitaire_ht: pu,
      prix_unitaire_ht_remise: puRem,
      prix_total_ht: round3(qte * pu),
      total_remise_ht: round3(qte * puRem),
    };
  });

  const totalHt = round3(computedLignes.reduce((s, l) => s + l.prix_total_ht, 0));
  const totalHtRemise = round3(computedLignes.reduce((s, l) => s + l.total_remise_ht, 0));
  const montantFodec = round3(totalHtRemise * (fodecPct / 100));
  const montantTva = round3((totalHtRemise + montantFodec) * (tvaPct / 100));
  const totalTtc = round3(totalHtRemise + montantFodec + montantTva + droitTimbre + livraison);

  return {
    lignes: computedLignes,
    total_ht: totalHt,
    total_ht_remise: totalHtRemise,
    montant_fodec: montantFodec,
    montant_tva: montantTva,
    droit_timbre: droitTimbre,
    livraison,
    total_ttc: totalTtc,
  };
}

function cleanPdfText(s: string): string {
  return (s ?? '')
    .replace(/[–—]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

let cachedDevisLogo: string | null | undefined;
async function getLogoDataUrl(): Promise<string | null> {
  if (cachedDevisLogo !== undefined) return cachedDevisLogo;
  try {
    const res = await fetch('/logo.png');
    if (!res.ok) {
      cachedDevisLogo = null;
      return null;
    }
    const blob = await res.blob();
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    cachedDevisLogo = dataUrl;
    return dataUrl;
  } catch {
    cachedDevisLogo = null;
    return null;
  }
}

async function buildDevisPdfDoc(data: DevisPdfData) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentW = pageW - margin * 2;
  const totals = computeDevisTotals(data.lignes, {
    fodec_pct: data.fodec_pct,
    tva_pct: data.tva_pct,
    droit_timbre: data.droit_timbre,
    livraison: data.livraison,
  });

  const RED: [number, number, number] = [220, 38, 38];
  const INK: [number, number, number] = [20, 20, 20];
  const MUTED: [number, number, number] = [90, 90, 90];
  const BORDER: [number, number, number] = [130, 130, 130];

  // --- EN-TÊTE SOCIÉTÉ (GAUCHE) ---
  let y = 16;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...RED);
  doc.text(TENUE_PRO_COMPANY.nom, margin, y);

  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...INK);
  doc.text(TENUE_PRO_COMPANY.adresse, margin, y);

  y += 4.5;
  doc.setFont('helvetica', 'bold');
  doc.text(TENUE_PRO_COMPANY.tel, margin, y);

  y += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.text(TENUE_PRO_COMPANY.mf, margin, y);

  // Titre "Devis" + Date + Client
  y += 9;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  doc.setTextColor(...RED);
  doc.text('Devis', margin, y);

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...INK);
  doc.text(formatDateFrSlash(data.date_devis), margin, y);
  if (data.reference) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    doc.text(`Réf : ${cleanPdfText(data.reference)}`, margin + 28, y);
  }

  if (data.client_nom || data.client_info) {
    y += 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    if (data.client_nom) {
      doc.text(`Client : ${cleanPdfText(data.client_nom)}`, margin, y);
      y += 4.5;
    }
    if (data.client_info) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...MUTED);
      const infoLines = doc.splitTextToSize(cleanPdfText(data.client_info), 110);
      doc.text(infoLines, margin, y);
      y += infoLines.length * 4;
    }
  }

  // --- LOGO TENUE PRO (DROITE) ---
  const logoDataUrl = await getLogoDataUrl();
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', pageW - margin - 42, 10, 40, 40);
    } catch {
      // ignore image error
    }
  }

  // Ligne de séparation fine
  y = Math.max(y + 6, 56);
  doc.setDrawColor(215, 215, 215);
  doc.setLineWidth(0.3);
  doc.line(margin, y, pageW - margin, y);
  y += 6;

  // --- TABLEAU 6 COLONNES EXACTES ---
  // Produits | Qté | Prix unitaire HT | Prix Total HT | Prix unitaire HT remisé | Total remisé HT
  const colW = [58, 16, 26, 28, 30, 28]; // sum = 186mm (= contentW on A4 with 12mm margins)
  const colX: number[] = [];
  let cx = margin;
  for (const w of colW) {
    colX.push(cx);
    cx += w;
  }

  const headerH = 13;
  const drawTableHeader = (topY: number) => {
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.3);
    // Bordure rouge en haut des 3 premières colonnes comme sur le modèle officiel
    doc.rect(margin, topY, contentW, headerH);
    for (let i = 1; i < colW.length; i++) {
      doc.line(colX[i], topY, colX[i], topY + headerH);
    }
    doc.setDrawColor(...RED);
    doc.setLineWidth(0.45);
    doc.line(colX[0], topY, colX[3], topY);
    doc.line(colX[0], topY, colX[0], topY + headerH);
    doc.line(colX[1], topY, colX[1], topY + headerH);
    doc.line(colX[2], topY, colX[2], topY + headerH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    const headers = [
      ['Produits'],
      ['Qté'],
      ['Prix unitaire', 'HT'],
      ['Prix Total HT'],
      ['Prix unitaire HT', 'remisé'],
      ['Total remisé HT'],
    ];
    headers.forEach((lines, i) => {
      const center = colX[i] + colW[i] / 2;
      if (lines.length === 1) {
        doc.text(lines[0], center, topY + 7.8, { align: 'center' });
      } else {
        doc.text(lines[0], center, topY + 5.5, { align: 'center' });
        doc.text(lines[1], center, topY + 10.0, { align: 'center' });
      }
    });
  };

  drawTableHeader(y);
  y += headerH;

  const displayRows: DevisLigneComputed[] =
    totals.lignes.length > 0
      ? totals.lignes
      : [
          {
            id: 'empty',
            produit: '—',
            quantite: 0,
            prix_unitaire_ht: 0,
            prix_unitaire_ht_remise: 0,
            prix_total_ht: 0,
            total_remise_ht: 0,
          },
        ];

  displayRows.forEach((row, idx) => {
    const prodLines = doc.splitTextToSize(cleanPdfText(row.produit || 'Article'), colW[0] - 4);
    const rowH = Math.max(8, prodLines.length * 4.2 + 3.5);

    if (y + rowH > pageH - 68) {
      doc.addPage();
      y = 18;
      drawTableHeader(y);
      y += headerH;
    }

    if (idx % 2 === 0) {
      doc.setFillColor(244, 244, 244);
      doc.rect(margin, y, contentW, rowH, 'F');
    }

    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(margin, y, contentW, rowH);
    for (let i = 1; i < colW.length; i++) {
      doc.line(colX[i], y, colX[i], y + rowH);
    }

    const textY = y + rowH / 2 + 1.3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...INK);
    doc.text(prodLines, colX[0] + 2, y + 4.8);

    doc.setFont('helvetica', 'normal');
    doc.text(String(row.quantite), colX[1] + colW[1] / 2, textY, { align: 'center' });
    doc.text(formatTnd(row.prix_unitaire_ht), colX[2] + colW[2] - 2.5, textY, { align: 'right' });
    doc.text(formatTnd(row.prix_total_ht), colX[3] + colW[3] - 2.5, textY, { align: 'right' });
    doc.text(formatTnd(row.prix_unitaire_ht_remise), colX[4] + colW[4] - 2.5, textY, { align: 'right' });
    doc.text(formatTnd(row.total_remise_ht), colX[5] + colW[5] - 2.5, textY, { align: 'right' });

    y += rowH;
  });

  // --- BLOC TOTAUX EXACTEMENT SOUS LES COLONNES 3-4 ET 5-6 ---
  const totRowH = 8;
  if (y + totRowH * 6 + 38 > pageH) {
    doc.addPage();
    y = 20;
  }

  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.3);

  // Ligne 1 : Total HT (col 3-4) | TOTAL HT (col 5-6)
  doc.rect(colX[2], y, colW[2], totRowH);
  doc.rect(colX[3], y, colW[3], totRowH);
  doc.rect(colX[4], y, colW[4], totRowH);
  doc.rect(colX[5], y, colW[5], totRowH);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text('Total HT', colX[2] + 2, y + 5.4);
  doc.text(formatTnd(totals.total_ht), colX[3] + colW[3] - 2.5, y + 5.4, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.text('TOTAL HT', colX[4] + colW[4] / 2, y + 5.4, { align: 'center' });
  doc.text(formatTnd(totals.total_ht_remise), colX[5] + colW[5] - 2.5, y + 5.4, { align: 'right' });
  y += totRowH;

  // Lignes suivantes sous col 5-6 : Fodec, TVA, Droit de timbre, Livraison, Total TTC
  const summaryRows: { label: string; value: string; bold?: boolean }[] = [
    { label: `Fodec ${data.fodec_pct}%`, value: formatTnd(totals.montant_fodec) },
    { label: `TVA ${data.tva_pct}%`, value: formatTnd(totals.montant_tva) },
    { label: 'Droit de timbre', value: formatTnd(totals.droit_timbre) },
    { label: 'Livraison', value: formatTnd(totals.livraison) },
    { label: 'Total TTC', value: formatTnd(totals.total_ttc), bold: true },
  ];

  for (const sr of summaryRows) {
    if (sr.bold) {
      doc.setFillColor(248, 248, 248);
      doc.rect(colX[4], y, colW[4] + colW[5], totRowH, 'F');
    }
    doc.rect(colX[4], y, colW[4], totRowH);
    doc.rect(colX[5], y, colW[5], totRowH);
    doc.setFont('helvetica', sr.bold ? 'bold' : 'normal');
    doc.setFontSize(sr.bold ? 9.5 : 9);
    doc.setTextColor(...INK);
    doc.text(sr.label, colX[4] + colW[4] / 2, y + 5.4, { align: 'center' });
    doc.text(sr.value, colX[5] + colW[5] - 2.5, y + 5.4, { align: 'right' });
    y += totRowH;
  }

  // --- PIED DE PAGE OFFICIEL ---
  y += 12;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text('Nous restons à votre disposition pour toute information complémentaire.', margin, y);

  y += 12;
  doc.text('Cordialement', margin, y);

  y += 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('"BON POUR ACCORD ET EXECUTION DU DEVIS"', margin, y);

  y += 5;
  doc.setFillColor(238, 238, 238);
  doc.rect(margin, y, contentW, 7.5, 'F');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(70, 70, 70);
  doc.text('Merci pour votre Confiance', pageW / 2, y + 5.2, { align: 'center' });

  return doc;
}

export async function generateDevisPdf(data: DevisPdfData): Promise<void> {
  const doc = await buildDevisPdfDoc(data);
  const safeRef = (data.reference || 'devis').replace(/[^a-zA-Z0-9_-]+/g, '-');
  doc.save(`Devis-${safeRef}.pdf`);
}

export async function printDevisPdf(data: DevisPdfData): Promise<void> {
  const doc = await buildDevisPdfDoc(data);
  doc.autoPrint();
  const blobUrl = doc.output('bloburl');
  window.open(String(blobUrl), '_blank', 'noopener,noreferrer');
}
