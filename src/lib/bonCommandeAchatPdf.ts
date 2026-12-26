import { SERVICE_ACHAT_LABELS } from './constants';
import type { DemandeAchat } from './types';

function pdfSafe(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatTnd(val: number | null | undefined): string {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return '0,000 TND';
  return `${n.toFixed(3).replace('.', ',')} TND`;
}

export async function generateBonCommandeAchatPdf(opts: {
  bcRef: string;
  fournisseur: string;
  dateIso: string;
  demandes: DemandeAchat[];
  tvaPct?: number;
  timbreTnd?: number;
  notes?: string;
}) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const tvaPct = opts.tvaPct ?? 19;
  const timbre = opts.timbreTnd ?? 1.0;

  // En-tête Tenue Pro
  doc.setFillColor(185, 28, 28);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('SOCIETE TENUE PRO', 14, 12);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('Direction Financiere & Achats — Fabrication de vetements professionnels', 14, 19);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text("BON D'ACHAT", 196, 12, { align: 'right' });
  doc.setFontSize(10);
  doc.text(pdfSafe(opts.bcRef), 196, 19, { align: 'right' });

  // Bloc infos fournisseur & date
  doc.setTextColor(20, 20, 20);
  doc.setDrawColor(215, 215, 215);
  doc.setFillColor(248, 248, 248);
  doc.roundedRect(14, 33, 90, 24, 2, 2, 'FD');
  doc.roundedRect(108, 33, 88, 24, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(110, 110, 110);
  doc.text('FOURNISSEUR', 18, 39);
  doc.text('REFERENCES COMMANDE', 112, 39);

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(10.5);
  doc.text(pdfSafe(opts.fournisseur || 'Fournisseur a preciser'), 18, 46);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`N BC : ${pdfSafe(opts.bcRef)}`, 112, 46);
  doc.text(`Date : ${pdfSafe(opts.dateIso)}`, 112, 52);

  // Tableau des lignes
  let y = 66;
  doc.setFillColor(30, 30, 30);
  doc.rect(14, y, 182, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Service', 16, y + 5.5);
  doc.text('Designation / Article', 48, y + 5.5);
  doc.text('Qte', 124, y + 5.5, { align: 'right' });
  doc.text('Unite', 130, y + 5.5);
  doc.text('PU HT', 166, y + 5.5, { align: 'right' });
  doc.text('Total HT', 194, y + 5.5, { align: 'right' });

  y += 8;
  let totalHt = 0;
  doc.setTextColor(25, 25, 25);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);

  for (let i = 0; i < opts.demandes.length; i++) {
    const d = opts.demandes[i];
    if (y > 245) {
      doc.addPage();
      y = 20;
    }
    const qte = Number(d.quantite) || 0;
    const pu = Number(d.prix_unitaire ?? 0) || (qte > 0 && d.montant_estime ? Number(d.montant_estime) / qte : 0);
    const ligneHt = Number(d.montant_reel ?? d.montant_estime ?? qte * pu) || 0;
    totalHt += ligneHt;

    if (i % 2 === 1) {
      doc.setFillColor(247, 247, 247);
      doc.rect(14, y, 182, 8, 'F');
    }
    doc.setDrawColor(230, 230, 230);
    doc.line(14, y + 8, 196, y + 8);

    doc.text(pdfSafe(SERVICE_ACHAT_LABELS[d.service] ?? d.service).slice(0, 18), 16, y + 5.3);
    doc.text(pdfSafe(d.article).slice(0, 42), 48, y + 5.3);
    doc.text(String(qte), 124, y + 5.3, { align: 'right' });
    doc.text(pdfSafe(d.unite || 'u.').slice(0, 10), 130, y + 5.3);
    doc.text(pu > 0 ? pu.toFixed(3) : '-', 166, y + 5.3, { align: 'right' });
    doc.text(ligneHt > 0 ? ligneHt.toFixed(3) : '-', 194, y + 5.3, { align: 'right' });
    y += 8;
  }

  // Totaux fiscaux tunisiens (HT, TVA 19%, Timbre 1.000 TND, Net TTC)
  y += 6;
  const tva = totalHt * (tvaPct / 100);
  const ttc = totalHt + tva + (totalHt > 0 ? timbre : 0);

  doc.setFillColor(248, 248, 248);
  doc.setDrawColor(200, 200, 200);
  doc.roundedRect(120, y, 76, 30, 2, 2, 'FD');

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('Total HT :', 124, y + 7);
  doc.text(`${totalHt.toFixed(3)} TND`, 192, y + 7, { align: 'right' });
  doc.text(`TVA (${tvaPct}%) :`, 124, y + 13);
  doc.text(`${tva.toFixed(3)} TND`, 192, y + 13, { align: 'right' });
  doc.text('Timbre fiscal :', 124, y + 19);
  doc.text(`${(totalHt > 0 ? timbre : 0).toFixed(3)} TND`, 192, y + 19, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(185, 28, 28);
  doc.text('NET A PAYER TTC :', 124, y + 26.5);
  doc.text(`${ttc.toFixed(3)} TND`, 192, y + 26.5, { align: 'right' });

  if (opts.notes?.trim()) {
    doc.setTextColor(60, 60, 60);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`Notes : ${pdfSafe(opts.notes).slice(0, 95)}`, 14, y + 8);
  }

  // Signatures
  const sigY = Math.min(265, y + 44);
  doc.setTextColor(40, 40, 40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Visa Direction Financiere', 30, sigY);
  doc.text('Cachet & Signature Fournisseur', 135, sigY);
  doc.setDrawColor(190, 190, 190);
  doc.line(22, sigY + 14, 82, sigY + 14);
  doc.line(128, sigY + 14, 190, sigY + 14);

  doc.save(`${pdfSafe(opts.bcRef).replace(/\s+/g, '_')}.pdf`);
}
