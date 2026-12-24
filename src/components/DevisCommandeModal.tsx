import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { todayDateStr } from '../lib/planJour';
import {
  computeDevisTotals,
  formatTnd,
  generateDevisPdf,
  printDevisPdf,
  round3,
  TENUE_PRO_COMPANY,
  type DevisLigneInput,
} from '../lib/devisPdf';
import { Btn, Input, Spinner } from './ui';
import { useToast } from './Toast';

export interface DevisSourceCommande {
  id: string;
  reference: string;
  clientNom: string;
  clientTel?: string | null;
  lignes: {
    id: string;
    produit: string;
    quantite: number;
  }[];
}

interface SavedDevisRow {
  id: string;
  commande_id: string;
  numero: string;
  date_devis: string;
  client_nom: string;
  client_info: string;
  lignes: DevisLigneInput[];
  fodec_pct: number;
  tva_pct: number;
  droit_timbre: number;
  livraison: number;
  updated_at: string;
}

function buildDefaultLignes(source: DevisSourceCommande): DevisLigneInput[] {
  if (source.lignes.length > 0) {
    return source.lignes.map((l) => ({
      id: l.id,
      produit: l.produit,
      quantite: l.quantite,
      prix_unitaire_ht: 0,
      prix_unitaire_ht_remise: 0,
    }));
  }
  return [
    {
      id: `line-${Date.now()}`,
      produit: 'Article',
      quantite: 1,
      prix_unitaire_ht: 0,
      prix_unitaire_ht_remise: 0,
    },
  ];
}

export default function DevisCommandeModal({
  commande,
  onClose,
}: {
  commande: DevisSourceCommande;
  onClose: () => void;
}) {
  const { profile, hasAnyRole } = useAuth();
  const canEdit = hasAnyRole(['commercial', 'ordo', 'responsable']);
  const qc = useQueryClient();
  const toast = useToast();

  const { data: savedDevis, isLoading } = useQuery({
    queryKey: ['commandes_devis', commande.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes_devis')
        .select('*')
        .eq('commande_id', commande.id)
        .maybeSingle();
      if (error) return null;
      return (data ?? null) as SavedDevisRow | null;
    },
  });

  const [dateDevis, setDateDevis] = useState(() => todayDateStr());
  const [clientNom, setClientNom] = useState(commande.clientNom);
  const [clientInfo, setClientInfo] = useState(commande.clientTel ? `Tél : ${commande.clientTel}` : '');
  const [lignes, setLignes] = useState<DevisLigneInput[]>(() => buildDefaultLignes(commande));
  const [fodecPct, setFodecPct] = useState(1);
  const [tvaPct, setTvaPct] = useState(19);
  const [droitTimbre, setDroitTimbre] = useState(1);
  const [livraison, setLivraison] = useState(0);
  const [remiseGlobalePct, setRemiseGlobalePct] = useState('');
  const [pdfBusy, setPdfBusy] = useState<'pdf' | 'print' | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (isLoading || hydrated) return;
    if (savedDevis) {
      setDateDevis(savedDevis.date_devis || todayDateStr());
      setClientNom(savedDevis.client_nom || commande.clientNom);
      setClientInfo(savedDevis.client_info ?? '');
      setLignes(
        Array.isArray(savedDevis.lignes) && savedDevis.lignes.length > 0
          ? savedDevis.lignes
          : buildDefaultLignes(commande),
      );
      setFodecPct(Number(savedDevis.fodec_pct ?? 1));
      setTvaPct(Number(savedDevis.tva_pct ?? 19));
      setDroitTimbre(Number(savedDevis.droit_timbre ?? 1));
      setLivraison(Number(savedDevis.livraison ?? 0));
    }
    setHydrated(true);
  }, [isLoading, hydrated, savedDevis, commande]);

  const totals = useMemo(
    () =>
      computeDevisTotals(lignes, {
        fodec_pct: fodecPct,
        tva_pct: tvaPct,
        droit_timbre: droitTimbre,
        livraison,
      }),
    [lignes, fodecPct, tvaPct, droitTimbre, livraison],
  );

  function updateLigne(id: string, patch: Partial<DevisLigneInput>) {
    setLignes((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        const next = { ...l, ...patch };
        // Si on saisit le Prix unitaire HT et que le remisé suivait encore l'ancien prix unitaire, on le synchronise auto
        if (
          patch.prix_unitaire_ht !== undefined &&
          patch.prix_unitaire_ht_remise === undefined &&
          l.prix_unitaire_ht_remise === l.prix_unitaire_ht
        ) {
          next.prix_unitaire_ht_remise = patch.prix_unitaire_ht;
        }
        return next;
      }),
    );
  }

  function applyGlobalRemise(pctRaw: string) {
    setRemiseGlobalePct(pctRaw);
    const pct = Number(pctRaw);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return;
    const factor = 1 - pct / 100;
    setLignes((prev) =>
      prev.map((l) => ({
        ...l,
        prix_unitaire_ht_remise: round3(l.prix_unitaire_ht * factor),
      })),
    );
  }

  function addLigne() {
    setLignes((prev) => [
      ...prev,
      {
        id: `extra-${Date.now()}-${prev.length}`,
        produit: '',
        quantite: 1,
        prix_unitaire_ht: 0,
        prix_unitaire_ht_remise: 0,
      },
    ]);
  }

  function removeLigne(id: string) {
    setLignes((prev) => prev.filter((l) => l.id !== id));
  }

  const saveDevis = useMutation({
    mutationFn: async () => {
      const payload = {
        commande_id: commande.id,
        numero: savedDevis?.numero || `DEV-${commande.reference}`,
        date_devis: dateDevis || todayDateStr(),
        client_nom: clientNom.trim(),
        client_info: clientInfo.trim(),
        lignes: totals.lignes.map((l) => ({
          id: l.id,
          produit: l.produit.trim() || 'Article',
          quantite: l.quantite,
          prix_unitaire_ht: l.prix_unitaire_ht,
          prix_unitaire_ht_remise: l.prix_unitaire_ht_remise,
        })),
        fodec_pct: fodecPct,
        tva_pct: tvaPct,
        droit_timbre: totals.droit_timbre,
        livraison: totals.livraison,
        total_ht: totals.total_ht,
        total_ht_remise: totals.total_ht_remise,
        montant_fodec: totals.montant_fodec,
        montant_tva: totals.montant_tva,
        total_ttc: totals.total_ttc,
        updated_by: profile?.id ?? null,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase
        .from('commandes_devis')
        .upsert(payload, { onConflict: 'commande_id' });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes_devis', commande.id] });
      qc.invalidateQueries({ queryKey: ['commandes_devis'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  async function handleExport(mode: 'pdf' | 'print') {
    setPdfBusy(mode);
    try {
      if (canEdit) {
        await saveDevis.mutateAsync();
      }
      const pdfData = {
        reference: commande.reference,
        date_devis: dateDevis || todayDateStr(),
        client_nom: clientNom.trim(),
        client_info: clientInfo.trim(),
        lignes: totals.lignes,
        fodec_pct: fodecPct,
        tva_pct: tvaPct,
        droit_timbre: totals.droit_timbre,
        livraison: totals.livraison,
      };
      if (mode === 'pdf') {
        await generateDevisPdf(pdfData);
        toast(`Devis-${commande.reference}.pdf téléchargé ✔`, 'ok');
      } else {
        await printDevisPdf(pdfData);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur lors de la génération du devis', 'err');
    } finally {
      setPdfBusy(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Devis ${commande.reference}`}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Barre supérieure */}
        <div className="flex items-center justify-between gap-2 border-b border-gray-200 bg-surface px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-brand px-2 py-0.5 text-xs font-extrabold uppercase text-white">Devis</span>
            <span className="font-mono text-sm font-bold text-ink">{commande.reference}</span>
            {savedDevis && (
              <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">
                ✔ Enregistré
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-300 bg-white text-sm font-bold text-ink hover:border-brand hover:text-brand"
            aria-label="Fermer"
          >
            ✕
          </button>
        </div>

        {/* Corps fidèle au modèle SOCIETE TENUE PRO SK */}
        {isLoading ? (
          <div className="p-8">
            <Spinner />
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            {/* En-tête société + Logo */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-200 pb-4">
              <div className="flex flex-col gap-0.5 text-xs">
                <div className="text-base font-extrabold text-brand">{TENUE_PRO_COMPANY.nom}</div>
                <div className="text-gray-800">{TENUE_PRO_COMPANY.adresse}</div>
                <div className="font-bold text-ink">{TENUE_PRO_COMPANY.tel}</div>
                <div className="text-gray-700">{TENUE_PRO_COMPANY.mf}</div>

                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <span className="text-2xl font-extrabold text-brand">Devis</span>
                  <Input
                    type="date"
                    disabled={!canEdit}
                    value={dateDevis}
                    onChange={(e) => setDateDevis(e.target.value)}
                    className="!min-h-[34px] w-36 text-xs font-bold"
                  />
                </div>

                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <Input
                    disabled={!canEdit}
                    value={clientNom}
                    onChange={(e) => setClientNom(e.target.value)}
                    placeholder="Nom du client"
                    className="!min-h-[34px] text-xs font-semibold"
                  />
                  <Input
                    disabled={!canEdit}
                    value={clientInfo}
                    onChange={(e) => setClientInfo(e.target.value)}
                    placeholder="Tél / Adresse / MF client (optionnel)"
                    className="!min-h-[34px] text-xs"
                  />
                </div>
              </div>

              <img
                src="/logo.png"
                alt="Tenue Pro"
                className="h-24 w-24 shrink-0 object-contain sm:h-28 sm:w-28"
              />
            </div>

            {/* Raccourci remise globale + bouton ajouter ligne */}
            {canEdit && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-gray-600">Remise rapide (%) :</span>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    placeholder="0%"
                    value={remiseGlobalePct}
                    onChange={(e) => applyGlobalRemise(e.target.value)}
                    className="!min-h-[32px] w-20 text-center text-xs font-bold"
                  />
                </div>
                <button
                  type="button"
                  onClick={addLigne}
                  className="min-h-[32px] rounded-md border border-brand/40 bg-red-50 px-3 text-xs font-bold text-brand hover:bg-brand hover:text-white"
                >
                  + Ajouter un produit
                </button>
              </div>
            )}

            {/* Tableau 6 colonnes exactes */}
            <div className="mt-3 overflow-x-auto rounded-lg border border-gray-300">
              <table className="w-full min-w-[680px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-gray-300 bg-white text-center font-bold text-ink">
                    <th className="border-r border-brand/60 border-t-2 border-t-brand px-2 py-2.5 text-left">Produits</th>
                    <th className="w-16 border-r border-brand/60 border-t-2 border-t-brand px-2 py-2.5">Qté</th>
                    <th className="w-28 border-r border-brand/60 border-t-2 border-t-brand px-2 py-2.5">Prix unitaire HT</th>
                    <th className="w-28 border-r border-gray-300 px-2 py-2.5">Prix Total HT</th>
                    <th className="w-32 border-r border-gray-300 px-2 py-2.5">Prix unitaire HT remisé</th>
                    <th className="w-28 px-2 py-2.5">Total remisé HT</th>
                    {canEdit && <th className="w-8 px-1" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {totals.lignes.map((l, idx) => (
                    <tr key={l.id} className={idx % 2 === 0 ? 'bg-gray-50/80' : 'bg-white'}>
                      <td className="border-r border-gray-200 px-2 py-1.5">
                        {canEdit ? (
                          <input
                            type="text"
                            value={l.produit}
                            onChange={(e) => updateLigne(l.id, { produit: e.target.value })}
                            placeholder="Nom du produit"
                            className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                          />
                        ) : (
                          <span className="font-semibold text-ink">{l.produit}</span>
                        )}
                      </td>
                      <td className="border-r border-gray-200 px-1.5 py-1.5 text-center">
                        {canEdit ? (
                          <input
                            type="number"
                            min={0}
                            value={l.quantite}
                            onChange={(e) => updateLigne(l.id, { quantite: Math.max(0, Number(e.target.value) || 0) })}
                            className="w-14 rounded border border-gray-200 bg-white px-1 py-1 text-center text-xs font-bold text-ink focus:border-brand focus:outline-none"
                          />
                        ) : (
                          <span>{l.quantite}</span>
                        )}
                      </td>
                      <td className="border-r border-gray-200 px-1.5 py-1.5 text-right">
                        {canEdit ? (
                          <input
                            type="number"
                            min={0}
                            step="0.001"
                            value={l.prix_unitaire_ht}
                            onChange={(e) =>
                              updateLigne(l.id, { prix_unitaire_ht: Math.max(0, Number(e.target.value) || 0) })
                            }
                            className="w-24 rounded border border-gray-200 bg-white px-1.5 py-1 text-right font-mono text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                          />
                        ) : (
                          <span className="font-mono">{formatTnd(l.prix_unitaire_ht)}</span>
                        )}
                      </td>
                      <td className="border-r border-gray-200 px-2 py-1.5 text-right font-mono font-semibold text-ink">
                        {formatTnd(l.prix_total_ht)}
                      </td>
                      <td className="border-r border-gray-200 px-1.5 py-1.5 text-right">
                        {canEdit ? (
                          <input
                            type="number"
                            min={0}
                            step="0.001"
                            value={l.prix_unitaire_ht_remise}
                            onChange={(e) =>
                              updateLigne(l.id, { prix_unitaire_ht_remise: Math.max(0, Number(e.target.value) || 0) })
                            }
                            className="w-24 rounded border border-gray-200 bg-white px-1.5 py-1 text-right font-mono text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                          />
                        ) : (
                          <span className="font-mono">{formatTnd(l.prix_unitaire_ht_remise)}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-bold text-ink">
                        {formatTnd(l.total_remise_ht)}
                      </td>
                      {canEdit && (
                        <td className="px-1 text-center">
                          {lignes.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeLigne(l.id)}
                              className="text-gray-400 hover:text-brand"
                              title="Supprimer la ligne"
                            >
                              ✕
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Bloc totaux exactement comme le modèle officiel */}
            <div className="mt-2 flex flex-col items-end gap-2">
              <div className="grid w-full max-w-md grid-cols-2 border border-gray-300 text-xs">
                <div className="border-b border-r border-gray-300 bg-surface/60 px-3 py-1.5 font-semibold text-gray-700">
                  Total HT (avant remise)
                </div>
                <div className="border-b border-gray-300 px-3 py-1.5 text-right font-mono font-semibold text-ink">
                  {formatTnd(totals.total_ht)}
                </div>

                <div className="border-b border-r border-gray-300 bg-surface px-3 py-1.5 font-extrabold text-ink">
                  TOTAL HT
                </div>
                <div className="border-b border-gray-300 px-3 py-1.5 text-right font-mono font-extrabold text-ink">
                  {formatTnd(totals.total_ht_remise)}
                </div>

                <div className="flex items-center justify-between border-b border-r border-gray-300 px-3 py-1.5">
                  <span>Fodec</span>
                  {canEdit ? (
                    <span className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={fodecPct}
                        onChange={(e) => setFodecPct(Math.max(0, Number(e.target.value) || 0))}
                        className="w-12 rounded border border-gray-200 px-1 py-0.5 text-right text-[11px] font-bold"
                      />
                      <span>%</span>
                    </span>
                  ) : (
                    <span>{fodecPct}%</span>
                  )}
                </div>
                <div className="border-b border-gray-300 px-3 py-1.5 text-right font-mono">
                  {formatTnd(totals.montant_fodec)}
                </div>

                <div className="flex items-center justify-between border-b border-r border-gray-300 px-3 py-1.5">
                  <span>TVA</span>
                  {canEdit ? (
                    <span className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={tvaPct}
                        onChange={(e) => setTvaPct(Math.max(0, Number(e.target.value) || 0))}
                        className="w-12 rounded border border-gray-200 px-1 py-0.5 text-right text-[11px] font-bold"
                      />
                      <span>%</span>
                    </span>
                  ) : (
                    <span>{tvaPct}%</span>
                  )}
                </div>
                <div className="border-b border-gray-300 px-3 py-1.5 text-right font-mono">
                  {formatTnd(totals.montant_tva)}
                </div>

                <div className="border-b border-r border-gray-300 px-3 py-1.5">Droit de timbre</div>
                <div className="border-b border-gray-300 px-2 py-1 text-right">
                  {canEdit ? (
                    <input
                      type="number"
                      min={0}
                      step="0.100"
                      value={droitTimbre}
                      onChange={(e) => setDroitTimbre(Math.max(0, Number(e.target.value) || 0))}
                      className="w-24 rounded border border-gray-200 px-1.5 py-0.5 text-right font-mono text-xs font-semibold"
                    />
                  ) : (
                    <span className="font-mono">{formatTnd(totals.droit_timbre)}</span>
                  )}
                </div>

                <div className="border-b border-r border-gray-300 px-3 py-1.5">Livraison</div>
                <div className="border-b border-gray-300 px-2 py-1 text-right">
                  {canEdit ? (
                    <input
                      type="number"
                      min={0}
                      step="0.500"
                      value={livraison}
                      onChange={(e) => setLivraison(Math.max(0, Number(e.target.value) || 0))}
                      className="w-24 rounded border border-gray-200 px-1.5 py-0.5 text-right font-mono text-xs font-semibold"
                    />
                  ) : (
                    <span className="font-mono">{formatTnd(totals.livraison)}</span>
                  )}
                </div>

                <div className="border-r border-gray-300 bg-gray-100 px-3 py-2 text-sm font-extrabold text-ink">
                  Total TTC
                </div>
                <div className="bg-gray-100 px-3 py-2 text-right font-mono text-sm font-extrabold text-brand">
                  {formatTnd(totals.total_ttc)}
                </div>
              </div>
            </div>

            {/* Mentions officielles de pied de devis */}
            <div className="mt-5 flex flex-col gap-2 text-xs text-gray-800">
              <p>Nous restons à votre disposition pour toute information complémentaire.</p>
              <p className="mt-2">Cordialement</p>
              <p className="font-bold">&quot;BON POUR ACCORD ET EXECUTION DU DEVIS&quot;</p>
              <div className="mt-1 rounded bg-gray-100 py-1.5 text-center text-sm font-medium text-gray-700">
                Merci pour votre Confiance
              </div>
            </div>
          </div>
        )}

        {/* Barre d'actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-200 bg-surface px-4 py-3">
          {canEdit && (
            <Btn
              type="button"
              variant="ghost"
              disabled={saveDevis.isPending || pdfBusy !== null}
              onClick={() =>
                saveDevis.mutate(undefined, {
                  onSuccess: () => toast('Devis enregistré ✔', 'ok'),
                })
              }
              className="!min-h-[36px] text-xs font-bold"
            >
              {saveDevis.isPending ? 'Enregistrement…' : '💾 Enregistrer'}
            </Btn>
          )}
          <Btn
            type="button"
            variant="ghost"
            disabled={pdfBusy !== null || saveDevis.isPending}
            onClick={() => void handleExport('print')}
            className="!min-h-[36px] text-xs font-bold"
          >
            {pdfBusy === 'print' ? 'Ouverture…' : '🖨 Imprimer'}
          </Btn>
          <Btn
            type="button"
            disabled={pdfBusy !== null || saveDevis.isPending}
            onClick={() => void handleExport('pdf')}
            className="!min-h-[36px] text-xs font-bold"
          >
            {pdfBusy === 'pdf' ? 'Génération…' : '⬇ Télécharger PDF'}
          </Btn>
        </div>
      </div>
    </div>
  );
}
