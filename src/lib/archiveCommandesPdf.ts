import { formatDate } from './format';

export interface ArchiveCommandePdfLine {
  article: string;
  couleur: string;
  taille: string;
  quantite: number;
  marquage?: string | null;
}

export interface ArchiveCommandePdfItem {
  reference: string;
  client: string;
  telephone?: string | null;
  commercial?: string | null;
  typeCommande?: string | null;
  dateCommande?: string | null;
  dateLivraison?: string | null;
  totalPcs: number;
  lignes: ArchiveCommandePdfLine[];
}

function pdfSafe(text: string): string {
  return (text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013|\u2014/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

/**
 * Génère et télécharge un PDF récapitulatif A4 Paysage (Tenue Pro)
 * contenant toutes les commandes faites & livrées d'un mois ou d'une période personnalisée.
 */
export async function generateArchiveCommandesPdf(opts: {
  periodLabel: string;
  fileSuffix: string;
  items: ArchiveCommandePdfItem[];
}): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 297
  const pageH = doc.internal.pageSize.getHeight(); // 210
  const margin = 10;
  const contentW = pageW - margin * 2;

  const totalCmds = opts.items.length;
  const totalPcs = opts.items.reduce((s, it) => s + (Number(it.totalPcs) || 0), 0);
  const totalLines = opts.items.reduce((s, it) => s + it.lignes.length, 0);

  // Colonnes (total = 277 mm)
  const cols = [
    { key: 'ref', label: 'N° Commande', w: 34 },
    { key: 'client', label: 'Client / Tél', w: 46 },
    { key: 'comm', label: 'Commercial', w: 28 },
    { key: 'type', label: 'Type', w: 20 },
    { key: 'articles', label: 'Articles (Couleur · Taille · Marquage · Qté)', w: 93 },
    { key: 'pcs', label: 'Qté', w: 14 },
    { key: 'cree', label: 'Créée le', w: 21 },
    { key: 'liv', label: 'Livrée le', w: 21 },
  ] as const;

  function drawHeader() {
    // Bandeau rouge Tenue Pro
    doc.setFillColor(204, 30, 44);
    doc.rect(0, 0, pageW, 3.5, 'F');

    // En-tête noir
    doc.setFillColor(20, 20, 24);
    doc.rect(0, 3.5, pageW, 20, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(pdfSafe('TENUE PRO — ARCHIVE DES COMMANDES LIVRÉES'), margin, 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(225, 225, 230);
    doc.text(pdfSafe(`Période : ${opts.periodLabel}`), margin, 18.5);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(255, 210, 120);
    const kpiStr = pdfSafe(`${totalCmds} commande(s) · ${totalPcs} pièce(s) · ${totalLines} ligne(s)`);
    doc.text(kpiStr, pageW - margin, 12, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(190, 190, 200);
    doc.text(pdfSafe(`Généré le ${formatDate(new Date().toISOString())}`), pageW - margin, 18.5, { align: 'right' });
  }

  function drawTableHeader(y: number): number {
    doc.setFillColor(40, 42, 48);
    doc.rect(margin, y, contentW, 7.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    let x = margin;
    for (const c of cols) {
      const align = c.key === 'pcs' ? 'right' : 'left';
      const tx = align === 'right' ? x + c.w - 2 : x + 2;
      doc.text(pdfSafe(c.label), tx, y + 5, { align });
      x += c.w;
    }
    return y + 7.5;
  }

  drawHeader();
  let y = drawTableHeader(28);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);

  opts.items.forEach((item, idx) => {
    const clientLines = doc.splitTextToSize(
      pdfSafe(item.telephone ? `${item.client}\n${item.telephone}` : item.client),
      cols[1].w - 4,
    ) as string[];

    const artTexts = item.lignes.length
      ? item.lignes.map((l) => {
          const meta = [l.couleur, l.taille ? `T.${l.taille}` : '', l.marquage || ''].filter(Boolean).join(' · ');
          return pdfSafe(`• ${l.article}${meta ? ` (${meta})` : ''} ×${l.quantite}`);
        })
      : ['—'];
    const wrappedArtLines: string[] = [];
    for (const t of artTexts) {
      const split = doc.splitTextToSize(t, cols[4].w - 4) as string[];
      wrappedArtLines.push(...split);
    }

    const lineCount = Math.max(clientLines.length, wrappedArtLines.length, 1);
    const rowH = Math.max(8, lineCount * 3.8 + 3.5);

    if (y + rowH > pageH - 14) {
      doc.addPage();
      drawHeader();
      y = drawTableHeader(28);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
    }

    // Fond alterné
    if (idx % 2 === 1) {
      doc.setFillColor(247, 248, 250);
      doc.rect(margin, y, contentW, rowH, 'F');
    }

    // Bordure inférieure légère
    doc.setDrawColor(228, 230, 235);
    doc.line(margin, y + rowH, margin + contentW, y + rowH);

    let x = margin;
    doc.setTextColor(25, 25, 30);

    // 1. Ref
    doc.setFont('helvetica', 'bold');
    doc.text(pdfSafe(item.reference), x + 2, y + 4.8);
    x += cols[0].w;

    // 2. Client + tel
    doc.setFont('helvetica', 'normal');
    clientLines.forEach((cl, i) => {
      doc.setFont('helvetica', i === 0 ? 'bold' : 'normal');
      doc.setTextColor(i === 0 ? 25 : 100, i === 0 ? 25 : 100, i === 0 ? 30 : 110);
      doc.text(cl, x + 2, y + 4.8 + i * 3.8);
    });
    x += cols[1].w;

    // 3. Commercial
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(50, 50, 60);
    doc.text(pdfSafe((item.commercial || '—').slice(0, 18)), x + 2, y + 4.8);
    x += cols[2].w;

    // 4. Type
    doc.text(pdfSafe(item.typeCommande || '—'), x + 2, y + 4.8);
    x += cols[3].w;

    // 5. Articles
    doc.setTextColor(30, 30, 35);
    wrappedArtLines.forEach((al, i) => {
      doc.text(al, x + 2, y + 4.8 + i * 3.8);
    });
    x += cols[4].w;

    // 6. Total pcs
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(204, 30, 44);
    doc.text(String(item.totalPcs), x + cols[5].w - 2, y + 4.8, { align: 'right' });
    x += cols[5].w;

    // 7. Créée le
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(70, 70, 80);
    doc.text(pdfSafe(formatDate(item.dateCommande)), x + 2, y + 4.8);
    x += cols[6].w;

    // 8. Livrée le
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(21, 128, 61);
    doc.text(pdfSafe(formatDate(item.dateLivraison)), x + 2, y + 4.8);

    y += rowH;
  });

  // Pied de page numéroté
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(130, 130, 140);
    doc.text(
      pdfSafe(`Tenue Pro — Sauvegarde archive commandes (${opts.periodLabel})`),
      margin,
      pageH - 6,
    );
    doc.text(`Page ${p} / ${totalPages}`, pageW - margin, pageH - 6, { align: 'right' });
  }

  const safeSlug = opts.fileSuffix.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'archive';
  doc.save(`Archive-Commandes-${safeSlug}.pdf`);
}
