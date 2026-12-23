import { hasBroderie, hasDTF } from './constants';
import { formatDate } from './format';

export interface BonCommandePdfRow {
  article: string;
  taille: string;
  couleur: string;
  quantite: number;
  qte_livree?: number | null;
  type_ligne?: string | null;
  marquage?: string | null;
}

export interface BonCommandePdfImage {
  url: string;
  titre?: string | null;
  source?: string | null;
}

function normMatchText(s?: string | null): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const MATCH_STOP_WORDS = new Set(['avec', 'sans', 'pour', 'dans', 'standard', 'personnalise', 'article', 'modele', 'tenue']);

/**
 * Filtre les images catalogue qui ne correspondent à aucun article commandé
 * (ex: ligne supprimée ou déjà expédiée), tout en conservant les photos uploadées.
 */
export function filterImagesForOrderedArticles<T extends { url: string; titre?: string | null; source?: string | null }>(
  images: T[],
  orderedArticles: string[],
): T[] {
  const normArticles = orderedArticles.map((a) => normMatchText(a)).filter(Boolean);
  if (normArticles.length === 0) return images;

  const articleTokenSets = normArticles.map(
    (a) => new Set(a.split(' ').filter((w) => w.length >= 4 && !MATCH_STOP_WORDS.has(w))),
  );

  return images.filter((im) => {
    if (im.source !== 'catalogue') return true;
    const rawTitle = (im.titre ?? '').trim();
    if (!rawTitle) return true;
    const basePart = rawTitle.split(/\s*[—–·-]\s*/)[0] ?? rawTitle;
    const normTitle = normMatchText(basePart);
    if (!normTitle) return true;

    const titleTokens = normTitle.split(' ').filter((w) => w.length >= 4 && !MATCH_STOP_WORDS.has(w));
    return normArticles.some((art, idx) => {
      if (art.includes(normTitle) || normTitle.includes(art)) return true;
      const artTokens = articleTokenSets[idx];
      return titleTokens.some((tok) => artTokens.has(tok));
    });
  });
}

export interface BonCommandePdfData {
  reference: string;
  client: string;
  telephone?: string | null;
  commercial?: string | null;
  dateCommande?: string | null;
  dateLivraison?: string | null;
  notes?: string | null;
  rows: BonCommandePdfRow[];
  images?: BonCommandePdfImage[];
}

function cleanPdfText(s: string): string {
  return s
    .replace(/[–—]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

let cachedLogoDataUrl: string | null | undefined;

async function getTenueProLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl !== undefined) return cachedLogoDataUrl;
  try {
    const res = await fetch('/logo.png');
    if (!res.ok) {
      cachedLogoDataUrl = null;
      return null;
    }
    const blob = await res.blob();
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    cachedLogoDataUrl = dataUrl;
    return dataUrl;
  } catch {
    cachedLogoDataUrl = null;
    return null;
  }
}

/** Déduit le libellé de la colonne Type / Marquage (Standard vs Personnalisé + Broderie / Impression DTF). */
export function resolveTypeMarquageLabel(
  row: Pick<BonCommandePdfRow, 'article' | 'type_ligne' | 'marquage'>,
  commandeNotes?: string | null,
): string {
  const typeLabel = row.type_ligne === 'standard' ? 'Standard' : 'Personnalisé';
  if (row.marquage && row.marquage.trim()) {
    return `${typeLabel} · ${row.marquage.trim()}`;
  }

  // Chercher la mention spécifique de cet article dans les notes de commande
  const notes = commandeNotes ?? '';
  let scope = notes;
  if (notes && row.article) {
    const parts = notes.split('|').map((s) => s.trim());
    const matched = parts.find((p) => p.toLowerCase().includes(row.article.trim().toLowerCase()));
    if (matched) scope = matched;
  }

  const brod = hasBroderie(scope);
  const dtf = hasDTF(scope) || /impression|s[ée]rigraphie|flocage/i.test(scope);
  if (brod && dtf) return `${typeLabel} · Broderie + Impression`;
  if (brod) return `${typeLabel} · Broderie`;
  if (dtf) return `${typeLabel} · Impression`;
  if (/sans marquage/i.test(scope)) return `${typeLabel} · Sans marquage`;
  return typeLabel;
}

interface LoadedPdfImage {
  dataUrl: string;
  width: number;
  height: number;
  titre: string;
}

/** Charge une image distante (JPEG/PNG/WebP) et la convertit en JPEG DataURL compatible jsPDF. */
async function loadPdfImage(item: BonCommandePdfImage): Promise<LoadedPdfImage | null> {
  const url = (item.url ?? '').trim();
  if (!url) return null;
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;

    if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
      const bitmap = await createImageBitmap(blob);
      try {
        const maxSide = 700;
        const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height, 1));
        const w = Math.max(1, Math.round(bitmap.width * ratio));
        const h = Math.max(1, Math.round(bitmap.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(bitmap, 0, 0, w, h);
        return {
          dataUrl: canvas.toDataURL('image/jpeg', 0.85),
          width: w,
          height: h,
          titre: cleanPdfText(item.titre || ''),
        };
      } finally {
        bitmap.close();
      }
    }

    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (!dataUrl) return null;
    return { dataUrl, width: 1, height: 1, titre: cleanPdfText(item.titre || '') };
  } catch {
    return null;
  }
}

async function buildBonCommandeDoc(data: BonCommandePdfData) {
  const orderedArticleNames = data.rows.map((r) => r.article).filter(Boolean);
  const matchingImgs = filterImagesForOrderedArticles(data.images ?? [], orderedArticleNames);
  const uniqueImgs: BonCommandePdfImage[] = [];
  const seenImgUrl = new Set<string>();
  for (const im of matchingImgs) {
    const u = (im?.url ?? '').trim();
    if (!u || seenImgUrl.has(u)) continue;
    seenImgUrl.add(u);
    uniqueImgs.push(im);
    if (uniqueImgs.length >= 12) break;
  }

  const [{ jsPDF }, logoDataUrl, loadedImagesRaw] = await Promise.all([
    import('jspdf'),
    getTenueProLogoDataUrl(),
    Promise.all(uniqueImgs.map((im) => loadPdfImage(im))),
  ]);
  const loadedImages = loadedImagesRaw.filter((x): x is LoadedPdfImage => x !== null);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const margin = 14;
  const contentW = pageW - margin * 2;
  const todayFr = new Date().toLocaleDateString('fr-FR');
  const totalPcs = data.rows.reduce((s, r) => s + r.quantite, 0);

  // En-tête Tenue Pro (Bon de commande) avec logo
  doc.setFillColor(224, 32, 39);
  doc.rect(0, 0, pageW, 4, 'F');
  doc.setFillColor(24, 24, 27);
  doc.rect(0, 4, pageW, 28, 'F');

  let titleX = margin;
  if (logoDataUrl) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(margin, 7.5, 21, 21, 2, 2, 'F');
    doc.addImage(logoDataUrl, 'PNG', margin + 1, 8.5, 19, 19);
    titleX = margin + 25;
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('TENUE PRO', titleX, 16.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(248, 113, 113);
  doc.text('BON DE COMMANDE', titleX, 24);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(cleanPdfText(data.reference), pageW - margin, 16.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(200, 200, 205);
  doc.text(`Édité le : ${todayFr}`, pageW - margin, 23.5, { align: 'right' });

  // Bloc infos client & commande
  let y = 39;
  doc.setFillColor(247, 247, 245);
  doc.setDrawColor(228, 228, 231);
  doc.roundedRect(margin, y, contentW, 22, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('CLIENT', margin + 4, y + 6);
  doc.text('COMMANDE', margin + 78, y + 6);
  doc.text('LIVRAISON PRÉVUE', margin + 132, y + 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(24, 24, 27);
  doc.text(cleanPdfText(data.client || '-'), margin + 4, y + 13.5);
  doc.setFontSize(9.5);
  doc.text(cleanPdfText(data.reference), margin + 78, y + 13.5);
  doc.text(data.dateLivraison ? cleanPdfText(formatDate(data.dateLivraison)) : '-', margin + 132, y + 13.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  if (data.telephone) doc.text(`Tél : ${cleanPdfText(data.telephone)}`, margin + 4, y + 19);
  if (data.commercial) doc.text(`Commercial : ${cleanPdfText(data.commercial)}`, margin + 78, y + 19);
  if (data.dateCommande) doc.text(`Créée le : ${cleanPdfText(formatDate(data.dateCommande))}`, margin + 132, y + 19);

  y += 28;

  // Tableau 5 colonnes : Modèle / Article | Type / Marquage | Taille | Couleur | Quantité
  const drawHeader = () => {
    doc.setFillColor(31, 41, 55);
    doc.rect(margin, y, contentW, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text('Modèle / Article', margin + 3, y + 5.3);
    doc.text('Type / Marquage', margin + 68, y + 5.3);
    doc.text('Taille', margin + 123, y + 5.3, { align: 'center' });
    doc.text('Couleur', margin + 146, y + 5.3, { align: 'center' });
    doc.text('Qté', margin + contentW - 3, y + 5.3, { align: 'right' });
    y += 8;
  };

  drawHeader();
  data.rows.forEach((r, idx) => {
    if (y > pageH - 52) {
      doc.addPage();
      y = 18;
      drawHeader();
    }
    if (idx % 2 === 1) {
      doc.setFillColor(249, 250, 251);
      doc.rect(margin, y, contentW, 8.5, 'F');
    }
    doc.setDrawColor(235, 235, 238);
    doc.line(margin, y + 8.5, margin + contentW, y + 8.5);

    const artTxt = cleanPdfText(r.article).slice(0, 34);
    const typeTxt = cleanPdfText(resolveTypeMarquageLabel(r, data.notes)).slice(0, 28);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(24, 24, 27);
    doc.text(artTxt, margin + 3, y + 5.6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(55, 65, 81);
    doc.text(typeTxt, margin + 68, y + 5.6);

    doc.setTextColor(24, 24, 27);
    doc.text(cleanPdfText(r.taille || '-'), margin + 123, y + 5.6, { align: 'center' });
    doc.text(cleanPdfText(r.couleur || '-').slice(0, 14), margin + 146, y + 5.6, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.text(`${r.quantite} pcs`, margin + contentW - 3, y + 5.6, { align: 'right' });
    y += 8.5;
  });

  // Ligne Total
  y += 4;
  if (y + 18 > pageH - 14) {
    doc.addPage();
    y = 20;
  }
  doc.setFillColor(254, 242, 242);
  doc.setDrawColor(224, 32, 39);
  doc.roundedRect(margin + contentW - 64, y, 64, 10, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(224, 32, 39);
  doc.text(`TOTAL : ${totalPcs} pièce(s)`, margin + contentW - 32, y + 6.6, { align: 'center' });
  y += 14;

  // Galerie Photos des articles commandés
  if (loadedImages.length > 0) {
    const cols = 4;
    const gap = 4;
    const cardW = (contentW - gap * (cols - 1)) / cols;
    const imgBoxH = 34;
    const cardH = imgBoxH + 7;

    if (y + 10 + cardH > pageH - 16) {
      doc.addPage();
      y = 18;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(31, 41, 55);
    doc.text(`PHOTOS DES ARTICLES (${loadedImages.length})`, margin, y + 4);
    y += 7;

    loadedImages.forEach((im, idx) => {
      const col = idx % cols;
      if (col === 0 && idx > 0) {
        y += cardH + gap;
      }
      if (col === 0 && y + cardH > pageH - 16) {
        doc.addPage();
        y = 18;
      }
      const x = margin + col * (cardW + gap);
      doc.setFillColor(250, 250, 250);
      doc.setDrawColor(220, 220, 225);
      doc.roundedRect(x, y, cardW, cardH, 1.5, 1.5, 'FD');

      const pad = 1.5;
      const availW = cardW - pad * 2;
      const availH = imgBoxH - pad * 2;
      const aspect = im.width / Math.max(im.height, 1);
      let drawW = availW;
      let drawH = drawW / Math.max(aspect, 0.01);
      if (drawH > availH) {
        drawH = availH;
        drawW = drawH * aspect;
      }
      const imgX = x + pad + (availW - drawW) / 2;
      const imgY = y + pad + (availH - drawH) / 2;
      try {
        doc.addImage(im.dataUrl, 'JPEG', imgX, imgY, drawW, drawH);
      } catch {
        // ignore single bad image
      }

      if (im.titre) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(55, 65, 81);
        doc.text(im.titre.slice(0, 24), x + cardW / 2, y + imgBoxH + 4.5, { align: 'center' });
      }
    });
    y += cardH + 6;
  }

  // Cadres Signatures
  if (y + 34 > pageH - 14) {
    doc.addPage();
    y = 20;
  }
  const sigY = Math.min(Math.max(y + 4, pageH - 46), pageH - 42);
  const boxW = (contentW - 10) / 2;
  doc.setDrawColor(200, 200, 205);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(margin, sigY, boxW, 26, 2, 2, 'FD');
  doc.roundedRect(margin + boxW + 10, sigY, boxW, 26, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(75, 85, 99);
  doc.text('Visa Responsable / Commercial', margin + boxW / 2, sigY + 6, { align: 'center' });
  doc.text('Signature & Cachet Client', margin + boxW + 10 + boxW / 2, sigY + 6, { align: 'center' });

  // Pied de page
  doc.setDrawColor(228, 228, 231);
  doc.line(margin, pageH - 12, pageW - margin, pageH - 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text('Tenue Pro - BON DE COMMANDE généré automatiquement', margin, pageH - 7.5);

  return doc;
}

async function buildBonLivraisonDoc(data: BonCommandePdfData) {
  const [{ jsPDF }, logoDataUrl] = await Promise.all([import('jspdf'), getTenueProLogoDataUrl()]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const margin = 14;
  const contentW = pageW - margin * 2;
  const todayFr = new Date().toLocaleDateString('fr-FR');
  const totalCmd = data.rows.reduce((s, r) => s + r.quantite, 0);
  const totalLivre = data.rows.reduce(
    (s, r) => s + (r.qte_livree != null && r.qte_livree > 0 ? r.qte_livree : r.quantite),
    0,
  );
  const refClean = cleanPdfText(data.reference);

  // En-tête distinct BON DE LIVRAISON (accent vert émeraude) avec logo
  doc.setFillColor(15, 118, 110);
  doc.rect(0, 0, pageW, 5, 'F');
  doc.setFillColor(17, 24, 39);
  doc.rect(0, 5, pageW, 28, 'F');

  let titleX = margin;
  if (logoDataUrl) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(margin, 8.5, 21, 21, 2, 2, 'F');
    doc.addImage(logoDataUrl, 'PNG', margin + 1, 9.5, 19, 19);
    titleX = margin + 25;
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('BON DE LIVRAISON', titleX, 17.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(153, 246, 228);
  doc.text('TENUE PRO · Expédition & Remise Client', titleX, 24.5);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`BL-${refClean}`, pageW - margin, 17.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(209, 213, 219);
  doc.text(`Date de livraison : ${todayFr}`, pageW - margin, 24.5, { align: 'right' });

  // Bloc infos livraison & destinataire
  let y = 40;
  doc.setFillColor(240, 253, 250);
  doc.setDrawColor(153, 246, 228);
  doc.roundedRect(margin, y, contentW, 22, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 118, 110);
  doc.text('DESTINATAIRE / CLIENT', margin + 4, y + 6);
  doc.text('RÉF. COMMANDE', margin + 80, y + 6);
  doc.text('DATE DE LIVRAISON', margin + 132, y + 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(17, 24, 39);
  doc.text(cleanPdfText(data.client || '-'), margin + 4, y + 13.5);
  doc.setFontSize(9.5);
  doc.text(refClean, margin + 80, y + 13.5);
  doc.text(todayFr, margin + 132, y + 13.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  if (data.telephone) doc.text(`Tél : ${cleanPdfText(data.telephone)}`, margin + 4, y + 19);
  if (data.commercial) doc.text(`Commercial : ${cleanPdfText(data.commercial)}`, margin + 80, y + 19);
  if (data.dateLivraison) doc.text(`Prévue : ${cleanPdfText(formatDate(data.dateLivraison))}`, margin + 132, y + 19);

  y += 28;

  // Tableau 6 colonnes : Modèle / Article | Type / Marquage | Taille | Couleur | Qté cmd | Qté livrée
  const drawHeader = () => {
    doc.setFillColor(15, 118, 110);
    doc.rect(margin, y, contentW, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text('Modèle / Article', margin + 3, y + 5.3);
    doc.text('Type / Marquage', margin + 62, y + 5.3);
    doc.text('Taille', margin + 114, y + 5.3, { align: 'center' });
    doc.text('Couleur', margin + 135, y + 5.3, { align: 'center' });
    doc.text('Qté cmd', margin + 158, y + 5.3, { align: 'right' });
    doc.text('Qté livrée', margin + contentW - 3, y + 5.3, { align: 'right' });
    y += 8;
  };

  drawHeader();
  data.rows.forEach((r, idx) => {
    if (y > pageH - 64) {
      doc.addPage();
      y = 18;
      drawHeader();
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentW, 8.5, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + 8.5, margin + contentW, y + 8.5);

    const artTxt = cleanPdfText(r.article).slice(0, 30);
    const typeTxt = cleanPdfText(resolveTypeMarquageLabel(r, data.notes)).slice(0, 25);
    const qteLiv = r.qte_livree != null && r.qte_livree > 0 ? r.qte_livree : r.quantite;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(17, 24, 39);
    doc.text(artTxt, margin + 3, y + 5.6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(55, 65, 81);
    doc.text(typeTxt, margin + 62, y + 5.6);

    doc.setTextColor(17, 24, 39);
    doc.text(cleanPdfText(r.taille || '-'), margin + 114, y + 5.6, { align: 'center' });
    doc.text(cleanPdfText(r.couleur || '-').slice(0, 12), margin + 135, y + 5.6, { align: 'center' });
    doc.text(`${r.quantite}`, margin + 158, y + 5.6, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 118, 110);
    doc.text(`${qteLiv} pcs`, margin + contentW - 3, y + 5.6, { align: 'right' });
    y += 8.5;
  });

  // Ligne Total livré
  y += 4;
  if (y + 62 > pageH - 14) {
    doc.addPage();
    y = 20;
  }
  doc.setFillColor(240, 253, 250);
  doc.setDrawColor(15, 118, 110);
  doc.roundedRect(margin + contentW - 78, y, 78, 10, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 118, 110);
  doc.text(
    `TOTAL LIVRÉ : ${totalLivre} / ${totalCmd} pièce(s)`,
    margin + contentW - 39,
    y + 6.6,
    { align: 'center' },
  );

  // Encadré de réception + Signatures
  const recY = Math.min(Math.max(y + 16, pageH - 60), pageH - 58);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, recY, contentW, 12, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    'Marchandise livrée et reçue conforme en quantité et qualité. Date de réception : ____ / ____ / ________',
    margin + 4,
    recY + 7.5,
  );

  const sigY = recY + 16;
  const boxW = (contentW - 10) / 2;
  doc.setDrawColor(200, 200, 205);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(margin, sigY, boxW, 26, 2, 2, 'FD');
  doc.roundedRect(margin + boxW + 10, sigY, boxW, 26, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(75, 85, 99);
  doc.text('Signature Responsable Stock / Expéditeur', margin + boxW / 2, sigY + 6, { align: 'center' });
  doc.text('Signature & Cachet Client (Bon pour réception)', margin + boxW + 10 + boxW / 2, sigY + 6, { align: 'center' });

  // Pied de page
  doc.setDrawColor(228, 228, 231);
  doc.line(margin, pageH - 12, pageW - margin, pageH - 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text(`Tenue Pro - BON DE LIVRAISON BL-${refClean}`, margin, pageH - 7.5);

  return doc;
}

export async function generateBonCommandePdf(data: BonCommandePdfData) {
  const doc = await buildBonCommandeDoc(data);
  doc.save(`BC-${cleanPdfText(data.reference)}.pdf`);
}

export async function printBonCommandePdf(data: BonCommandePdfData) {
  const doc = await buildBonCommandeDoc(data);
  doc.autoPrint();
  const blobUrl = URL.createObjectURL(doc.output('blob'));
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    iframe.remove();
    URL.revokeObjectURL(blobUrl);
  };
  const fallbackTimer = setTimeout(cleanup, 90_000);
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.open(blobUrl, '_blank');
    }
    setTimeout(() => {
      clearTimeout(fallbackTimer);
      cleanup();
    }, 60_000);
  };
  iframe.onerror = () => {
    clearTimeout(fallbackTimer);
    cleanup();
  };
  iframe.src = blobUrl;
  document.body.appendChild(iframe);
}

export async function generateBonLivraisonPdf(data: BonCommandePdfData) {
  const doc = await buildBonLivraisonDoc(data);
  doc.save(`BL-${cleanPdfText(data.reference)}.pdf`);
}
