import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ToggleExpedie } from '../components/ToggleExpedie';
import { formatDate } from '../lib/format';
import { useToast } from '../components/Toast';

interface Row {
  id: string; commande_id: string; reference: string; client: string; date_livraison: string | null;
  modele_code: string; modele_nom: string; taille: string; couleur: string; quantite: number; en_retard: boolean;
}

async function generateBonLivraisonPdf(rows: Row[]) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const margin = 14;
  const contentW = pageW - margin * 2;
  const first = rows[0];
  const todayFr = new Date().toLocaleDateString('fr-FR');
  const totalPcs = rows.reduce((s, r) => s + r.quantite, 0);

  const clean = (s: string) =>
    s
      .replace(/[–—]/g, '-')
      .replace(/[’‘]/g, "'")
      .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
      .trim();

  // En-tête Tenue Pro
  doc.setFillColor(224, 32, 39);
  doc.rect(0, 0, pageW, 4, 'F');
  doc.setFillColor(24, 24, 27);
  doc.rect(0, 4, pageW, 24, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('TENUE PRO', margin, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(212, 212, 216);
  doc.text('BON DE LIVRAISON', margin, 22);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(clean(first.reference), pageW - margin, 15, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(200, 200, 205);
  doc.text(`Date : ${todayFr}`, pageW - margin, 22, { align: 'right' });

  // Bloc infos client & livraison
  let y = 36;
  doc.setFillColor(247, 247, 245);
  doc.setDrawColor(228, 228, 231);
  doc.roundedRect(margin, y, contentW, 20, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('CLIENT', margin + 4, y + 6);
  doc.text('COMMANDE', margin + 85, y + 6);
  doc.text('LIVRAISON PRÉVUE', margin + 135, y + 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(24, 24, 27);
  doc.text(clean(first.client || '-'), margin + 4, y + 14);
  doc.setFontSize(10);
  doc.text(clean(first.reference), margin + 85, y + 14);
  doc.text(first.date_livraison ? clean(formatDate(first.date_livraison)) : '-', margin + 135, y + 14);

  y += 28;

  // Tableau des articles
  const drawHeader = () => {
    doc.setFillColor(31, 41, 55);
    doc.rect(margin, y, contentW, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text('Modèle / Article', margin + 3, y + 5.3);
    doc.text('Taille', margin + 100, y + 5.3, { align: 'center' });
    doc.text('Couleur', margin + 132, y + 5.3, { align: 'center' });
    doc.text('Quantité', margin + contentW - 3, y + 5.3, { align: 'right' });
    y += 8;
  };

  drawHeader();
  rows.forEach((r, idx) => {
    if (y > pageH - 50) {
      doc.addPage();
      y = 18;
      drawHeader();
    }
    if (idx % 2 === 1) {
      doc.setFillColor(249, 250, 251);
      doc.rect(margin, y, contentW, 8, 'F');
    }
    doc.setDrawColor(235, 235, 238);
    doc.line(margin, y + 8, margin + contentW, y + 8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(24, 24, 27);
    doc.text(clean(r.modele_nom || r.modele_code), margin + 3, y + 5.4);

    doc.setFont('helvetica', 'normal');
    doc.text(clean(r.taille || '-'), margin + 100, y + 5.4, { align: 'center' });
    doc.text(clean(r.couleur || '-'), margin + 132, y + 5.4, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.text(`${r.quantite} pcs`, margin + contentW - 3, y + 5.4, { align: 'right' });
    y += 8;
  });

  // Ligne Total
  y += 3;
  doc.setFillColor(254, 242, 242);
  doc.setDrawColor(224, 32, 39);
  doc.roundedRect(margin + contentW - 64, y, 64, 10, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(224, 32, 39);
  doc.text(`TOTAL : ${totalPcs} pièce(s)`, margin + contentW - 32, y + 6.6, { align: 'center' });

  // Cadres Signatures
  const sigY = Math.max(y + 22, pageH - 52);
  const boxW = (contentW - 10) / 2;
  doc.setDrawColor(200, 200, 205);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(margin, sigY, boxW, 28, 2, 2, 'FD');
  doc.roundedRect(margin + boxW + 10, sigY, boxW, 28, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(75, 85, 99);
  doc.text('Signature Responsable Stock', margin + boxW / 2, sigY + 6, { align: 'center' });
  doc.text('Signature & Cachet Client', margin + boxW + 10 + boxW / 2, sigY + 6, { align: 'center' });

  // Pied de page
  doc.setDrawColor(228, 228, 231);
  doc.line(margin, pageH - 12, pageW - margin, pageH - 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text('Tenue Pro - Bon de livraison généré automatiquement', margin, pageH - 7.5);

  doc.save(`BL-${first.reference}.pdf`);
}

/** Liste live des lignes non expédiées (Realtime sur commande_lignes). */
export default function AExpedier() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [pdfCmdId, setPdfCmdId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['a_expedier', 'liste'],
    queryFn: async () => {
      const { data, error } = await supabase.from('a_expedier').select('*').order('date_livraison', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as Row[];
    },
  });
  const list = (data ?? []).filter((r) => !q || `${r.client} ${r.reference} ${r.modele_code} ${r.modele_nom}`.toLowerCase().includes(q.toLowerCase()));
  const groups = new Map<string, Row[]>();
  list.forEach((r) => groups.set(r.commande_id, [...(groups.get(r.commande_id) ?? []), r]));

  async function handleBlPdf(ls: Row[]) {
    setPdfCmdId(ls[0].commande_id);
    try {
      await generateBonLivraisonPdf(ls);
      toast(`Bon de livraison BL-${ls[0].reference}.pdf téléchargé ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur génération BL', 'err');
    } finally {
      setPdfCmdId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<span className="rounded-full bg-brand px-3 py-1 text-sm font-bold text-white">{data?.length ?? 0}</span>}>À expédier / Livraison</PageTitle>
      <Input type="search" placeholder="Rechercher client, commande, modèle…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
      {isLoading ? <Spinner /> : groups.size === 0 ? <Empty text="Tout est expédié 🎉" /> : (
        [...groups.values()].map((ls) => (
          <section key={ls[0].commande_id} className="flex flex-col gap-2">
            <div className={`flex flex-wrap items-center justify-between gap-2 rounded px-3 py-2 ${ls[0].en_retard ? 'border-2 border-brand bg-red-50/40 text-brand' : 'bg-surface'}`}>
              <div>
                <span className="font-serif font-bold">{ls[0].reference} · {ls[0].client}</span>
                <span className="ml-2 text-xs font-semibold">{ls[0].en_retard ? '⚠ ' : '🚚 '}{formatDate(ls[0].date_livraison)}</span>
              </div>
              <button
                type="button"
                disabled={pdfCmdId === ls[0].commande_id}
                onClick={() => handleBlPdf(ls)}
                className="min-h-[34px] rounded border border-gray-300 bg-white px-2.5 text-xs font-semibold text-ink hover:border-brand hover:text-brand disabled:opacity-50"
              >
                {pdfCmdId === ls[0].commande_id ? 'PDF…' : '📄 Bon de livraison (PDF)'}
              </button>
            </div>
            {ls.map((r) => (
              <Card key={r.id} className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{r.modele_nom || r.modele_code} · {r.taille} · {r.couleur || '—'}</div>
                  <div className="text-sm text-gray-600">Quantité : <b>{r.quantite}</b></div>
                </div>
                <ToggleExpedie ligne={{ id: r.id, expedie: false }} />
              </Card>
            ))}
          </section>
        ))
      )}
    </div>
  );
}
