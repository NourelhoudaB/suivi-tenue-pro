import { useMemo, useState } from 'react';
import { SERVICE_ACHAT_LABELS, STATUT_ACHAT_LABELS } from '../../lib/constants';
import { formatDate } from '../../lib/format';
import { formatTnd, generateBonCommandeAchatPdf } from '../../lib/bonCommandeAchatPdf';
import { todayDateStr } from '../../lib/planJour';
import type { DemandeAchat, DemandeAchatPiece, TypePieceAchat } from '../../lib/types';
import { Btn, Card, Empty, Input } from '../ui';

const PIECE_LABELS: Record<TypePieceAchat, string> = {
  devis: 'Devis',
  facture: 'Facture',
  bl: 'BL',
  autre: 'Pièce',
};

function getBcMontant(d: DemandeAchat): number {
  if (d.prix_unitaire != null && Number(d.prix_unitaire) > 0) {
    return Number(d.prix_unitaire) * (Number(d.quantite) || 0);
  }
  if (d.montant_estime != null && Number(d.montant_estime) > 0) return Number(d.montant_estime);
  return 0;
}

function getFactureMontant(d: DemandeAchat): number {
  if (d.montant_reel != null && Number(d.montant_reel) > 0) return Number(d.montant_reel);
  return getBcMontant(d);
}

export function FinanceBonsAchatTab({
  demandes,
  pieces,
  canManage,
  onUploadPiece,
  uploadingKey,
}: {
  demandes: DemandeAchat[];
  pieces: DemandeAchatPiece[];
  canManage: boolean;
  onUploadPiece: (opts: { demandeId: string | null; bcRef: string; typePiece: TypePieceAchat; file: File }) => void;
  uploadingKey: string | null;
}) {
  const [search, setSearch] = useState('');
  const [expandedBc, setExpandedBc] = useState<string | null>(null);
  const [uploadType, setUploadType] = useState<TypePieceAchat>('facture');

  const bcGroups = useMemo(() => {
    const map = new Map<string, DemandeAchat[]>();
    for (const d of demandes) {
      if (!d.bon_commande_ref) continue;
      const list = map.get(d.bon_commande_ref) ?? [];
      list.push(d);
      map.set(d.bon_commande_ref, list);
    }

    const q = search.trim().toLowerCase();
    return [...map.entries()]
      .map(([bcRef, rows]) => {
        const dateIso = (rows[0].bon_commande_at || rows[0].commandee_at || rows[0].created_at || todayDateStr()).slice(0, 10);
        const fournisseur = rows.find((r) => r.fournisseur)?.fournisseur || 'Fournisseur non renseigné';
        const totalBc = rows.reduce((s, r) => s + getBcMontant(r), 0);
        const totalFacture = rows.reduce((s, r) => s + getFactureMontant(r), 0);
        const hasReel = rows.some((r) => r.montant_reel != null && Number(r.montant_reel) > 0);
        const ecartTnd = hasReel ? totalFacture - totalBc : 0;
        const ecartPct = hasReel && totalBc > 0 ? Math.round((ecartTnd / totalBc) * 100) : 0;

        const recuesCount = rows.filter((r) => r.statut === 'recue').length;
        const receptionStatus: 'complete' | 'partielle' | 'attente' =
          recuesCount === rows.length ? 'complete' : recuesCount > 0 ? 'partielle' : 'attente';

        const payeesCount = rows.filter((r) => r.statut_paiement === 'paye').length;
        const partielCount = rows.filter((r) => r.statut_paiement === 'partiel').length;
        const paiementStatus: 'paye' | 'partiel' | 'non_paye' =
          payeesCount === rows.length ? 'paye' : payeesCount > 0 || partielCount > 0 ? 'partiel' : 'non_paye';

        const bcPieces = pieces.filter(
          (p) => p.bon_commande_ref === bcRef || rows.some((r) => r.id === p.demande_id),
        );

        return {
          bcRef,
          dateIso,
          fournisseur,
          rows,
          totalBc,
          totalFacture,
          hasReel,
          ecartTnd,
          ecartPct,
          recuesCount,
          receptionStatus,
          paiementStatus,
          bcPieces,
        };
      })
      .filter((g) => {
        if (!q) return true;
        return (
          g.bcRef.toLowerCase().includes(q) ||
          g.fournisseur.toLowerCase().includes(q) ||
          g.rows.some((r) => r.article.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.bcRef.localeCompare(a.bcRef));
  }, [demandes, pieces, search]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-gray-600">
          {bcGroups.length} bon(s) d&apos;achat émis · Rapprochement 3 voies (BC ↔ Réception ↔ Facture)
        </div>
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher N° BC, fournisseur, article…"
          className="!min-h-[36px] w-64 text-xs"
        />
      </div>

      {bcGroups.length === 0 ? (
        <Empty text="Aucun bon d'achat émis pour le moment." />
      ) : (
        <div className="flex flex-col gap-2.5">
          {bcGroups.map((g) => {
            const isOpen = expandedBc === g.bcRef;
            return (
              <Card key={g.bcRef} className="flex flex-col gap-2.5 p-3.5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        🧾 {g.bcRef}
                      </span>
                      <span className="font-bold text-ink">{g.fournisseur}</span>
                      <span className="text-[11px] text-gray-500">· {formatDate(g.dateIso)}</span>
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-700">
                        {g.rows.length} ligne{g.rows.length > 1 ? 's' : ''}
                      </span>
                    </div>

                    {/* Rapprochement 3 voies */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`rounded-full px-2 py-0.5 font-bold ${
                          g.receptionStatus === 'complete'
                            ? 'bg-emerald-100 text-emerald-900'
                            : g.receptionStatus === 'partielle'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-gray-100 text-gray-700'
                        }`}
                      >
                        {g.receptionStatus === 'complete'
                          ? `✔ Réception complète (${g.recuesCount}/${g.rows.length})`
                          : g.receptionStatus === 'partielle'
                            ? `⏳ Réception partielle (${g.recuesCount}/${g.rows.length})`
                            : '⏳ En attente réception'}
                      </span>

                      <span
                        className={`rounded-full px-2 py-0.5 font-bold ${
                          g.paiementStatus === 'paye'
                            ? 'bg-emerald-100 text-emerald-900'
                            : g.paiementStatus === 'partiel'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-red-50 text-brand'
                        }`}
                      >
                        {g.paiementStatus === 'paye'
                          ? '💳 Payé ✔'
                          : g.paiementStatus === 'partiel'
                            ? '💳 Paiement partiel'
                            : '💳 Non payé'}
                      </span>

                      {g.hasReel && Math.abs(g.ecartTnd) > 0.005 ? (
                        <span
                          className={`rounded-full px-2 py-0.5 font-bold ${
                            g.ecartTnd > 0 ? 'bg-red-100 text-brand' : 'bg-blue-100 text-blue-900'
                          }`}
                        >
                          ⚠ Écart Facture/BC : {g.ecartTnd > 0 ? '+' : ''}
                          {formatTnd(g.ecartTnd)} ({g.ecartPct > 0 ? '+' : ''}
                          {g.ecartPct}%)
                        </span>
                      ) : g.hasReel ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
                          ✔ Facture conforme au BC
                        </span>
                      ) : null}

                      {g.bcPieces.length > 0 && (
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-900">
                          📎 {g.bcPieces.length} pièce{g.bcPieces.length > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <div className="text-right">
                      <div className="text-[10px] uppercase text-gray-400">Total BC HT</div>
                      <div className="font-mono text-sm font-extrabold text-ink">{formatTnd(g.totalBc)}</div>
                    </div>
                    <Btn
                      type="button"
                      variant="ghost"
                      onClick={() =>
                        generateBonCommandeAchatPdf({
                          bcRef: g.bcRef,
                          fournisseur: g.fournisseur,
                          dateIso: g.dateIso,
                          demandes: g.rows,
                        })
                      }
                      className="!min-h-[34px] border-emerald-300 px-2.5 text-xs font-bold text-emerald-900"
                    >
                      📄 PDF
                    </Btn>
                    <button
                      type="button"
                      onClick={() => setExpandedBc(isOpen ? null : g.bcRef)}
                      className="min-h-[34px] rounded-lg border border-gray-200 px-2.5 text-xs font-semibold text-gray-700 hover:border-gray-400"
                    >
                      {isOpen ? '▴ Fermer' : '▾ Détails'}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-2.5">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-gray-200 text-[10px] uppercase text-gray-500">
                            <th className="py-1 pr-2">Service</th>
                            <th className="py-1 px-2">Article</th>
                            <th className="py-1 px-2 text-right">Qté</th>
                            <th className="py-1 px-2 text-right">PU HT</th>
                            <th className="py-1 px-2 text-right">Montant BC</th>
                            <th className="py-1 px-2 text-right">Facturé</th>
                            <th className="py-1 pl-2">Statut</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {g.rows.map((r) => (
                            <tr key={r.id}>
                              <td className="py-1.5 pr-2 font-semibold">{SERVICE_ACHAT_LABELS[r.service] ?? r.service}</td>
                              <td className="py-1.5 px-2 font-bold text-ink">{r.article}</td>
                              <td className="py-1.5 px-2 text-right">
                                {r.quantite} {r.unite}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono">
                                {r.prix_unitaire != null ? formatTnd(Number(r.prix_unitaire)) : '—'}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono">{formatTnd(getBcMontant(r))}</td>
                              <td className="py-1.5 px-2 text-right font-mono font-bold">
                                {r.montant_reel != null ? formatTnd(Number(r.montant_reel)) : '—'}
                              </td>
                              <td className="py-1.5 pl-2">{STATUT_ACHAT_LABELS[r.statut]}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Pièces jointes du BC */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface/60 p-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-bold text-gray-600">📎 Pièces jointes :</span>
                        {g.bcPieces.length === 0 ? (
                          <span className="text-[11px] text-gray-400">Aucune pièce jointe</span>
                        ) : (
                          g.bcPieces.map((p) => (
                            <a
                              key={p.id}
                              href={p.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-indigo-900 hover:bg-indigo-50"
                            >
                              {PIECE_LABELS[p.type_piece]} · {p.nom_fichier}
                            </a>
                          ))
                        )}
                      </div>

                      {canManage && (
                        <div className="flex items-center gap-1.5">
                          <select
                            value={uploadType}
                            onChange={(e) => setUploadType(e.target.value as TypePieceAchat)}
                            className="min-h-[30px] rounded border border-gray-300 bg-white px-2 text-[11px] font-semibold"
                          >
                            <option value="facture">Facture</option>
                            <option value="devis">Devis</option>
                            <option value="bl">Bon de livraison</option>
                            <option value="autre">Autre</option>
                          </select>
                          <label className="cursor-pointer rounded-md border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-900 hover:bg-indigo-700 hover:text-white">
                            {uploadingKey === g.bcRef ? 'Envoi…' : '+ Joindre PDF/Photo'}
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              className="hidden"
                              disabled={uploadingKey === g.bcRef}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  onUploadPiece({
                                    demandeId: g.rows[0]?.id ?? null,
                                    bcRef: g.bcRef,
                                    typePiece: uploadType,
                                    file,
                                  });
                                }
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
