import { useEffect, useMemo, useRef, useState } from 'react';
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
import { downloadLogoFile, uploadLogoFile } from './ImagePicker';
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
  total_ht?: number;
  pdf_url?: string | null;
  pdf_name?: string | null;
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
  const [activeTab, setActiveTab] = useState<'numerique' | 'pdf'>('numerique');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfName, setPdfName] = useState<string | null>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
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
      setPdfUrl(savedDevis.pdf_url ?? null);
      setPdfName(savedDevis.pdf_name ?? null);
      if (savedDevis.pdf_url && Number(savedDevis.total_ht ?? 0) === 0) {
        setActiveTab('pdf');
      }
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

  function buildDevisPayload(overrides?: { pdf_url?: string | null; pdf_name?: string | null }) {
    return {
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
      pdf_url: overrides && 'pdf_url' in overrides ? overrides.pdf_url : pdfUrl,
      pdf_name: overrides && 'pdf_name' in overrides ? overrides.pdf_name : pdfName,
      updated_by: profile?.id ?? null,
      updated_at: new Date().toISOString(),
    };
  }

  const saveDevis = useMutation({
    mutationFn: async (overrides?: { pdf_url?: string | null; pdf_name?: string | null }) => {
      const payload = buildDevisPayload(overrides);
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

  async function handleUploadPdf(file: File | null) {
    if (!file || !canEdit) return;
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      toast('Veuillez sélectionner un fichier au format PDF (.pdf)', 'err');
      return;
    }
    setUploadingPdf(true);
    try {
      const uploaded = await uploadLogoFile(file, 'devis-pdf');
      await saveDevis.mutateAsync({ pdf_url: uploaded.url, pdf_name: uploaded.fileName });
      setPdfUrl(uploaded.url);
      setPdfName(uploaded.fileName);
      setActiveTab('pdf');
      toast(`Devis PDF « ${uploaded.fileName} » enregistré ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur lors de l’import du PDF', 'err');
    } finally {
      setUploadingPdf(false);
      if (pdfInputRef.current) pdfInputRef.current.value = '';
    }
  }

  async function handleRemovePdf() {
    if (!canEdit || !pdfUrl) return;
    setUploadingPdf(true);
    try {
      await saveDevis.mutateAsync({ pdf_url: null, pdf_name: null });
      setPdfUrl(null);
      setPdfName(null);
      toast('Devis PDF retiré ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur lors de la suppression du PDF', 'err');
    } finally {
      setUploadingPdf(false);
    }
  }

  async function handleExport(mode: 'pdf' | 'print') {
    setPdfBusy(mode);
    try {
      if (canEdit) {
        await saveDevis.mutateAsync(undefined);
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
            {pdfUrl && (
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-800">
                📎 PDF joint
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

        {/* Sélecteur mode : Devis numérique ou Devis PDF importé */}
        <div className="flex items-center gap-2 border-b border-gray-200 bg-white px-4 py-2">
          <button
            type="button"
            onClick={() => setActiveTab('numerique')}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition-colors ${
              activeTab === 'numerique'
                ? 'bg-ink text-white shadow-sm'
                : 'border border-gray-200 bg-surface text-gray-700 hover:border-ink hover:text-ink'
            }`}
          >
            🧾 Devis numérique
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('pdf')}
            className={`flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors ${
              activeTab === 'pdf'
                ? 'bg-brand text-white shadow-sm'
                : 'border border-gray-200 bg-surface text-gray-700 hover:border-brand hover:text-brand'
            }`}
          >
            <span>📎 Devis PDF</span>
            {pdfUrl && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${
                  activeTab === 'pdf' ? 'bg-white/20 text-white' : 'bg-green-100 text-green-800'
                }`}
              >
                ✔
              </span>
            )}
          </button>
          <input
            ref={pdfInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => void handleUploadPdf(e.target.files?.[0] ?? null)}
          />
        </div>

        {/* Corps fidèle au modèle SOCIETE TENUE PRO SK ou PDF importé */}
        {isLoading ? (
          <div className="p-8">
            <Spinner />
          </div>
        ) : activeTab === 'pdf' ? (
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4 sm:p-6">
            {pdfUrl ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0 flex-1 truncate font-bold text-indigo-950">
                    📄 {pdfName || `Devis-${commande.reference}.pdf`}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[32px] items-center rounded-md border border-indigo-300 bg-white px-2.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
                    >
                      ↗ Ouvrir
                    </a>
                    <button
                      type="button"
                      onClick={() => void downloadLogoFile(pdfUrl, pdfName || `Devis-${commande.reference}.pdf`)}
                      className="inline-flex min-h-[32px] items-center rounded-md bg-ink px-2.5 text-xs font-bold text-white hover:bg-gray-800"
                    >
                      ⬇ Télécharger
                    </button>
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          disabled={uploadingPdf}
                          onClick={() => pdfInputRef.current?.click()}
                          className="inline-flex min-h-[32px] items-center rounded-md border border-gray-300 bg-white px-2.5 text-xs font-bold text-ink hover:border-brand hover:text-brand disabled:opacity-50"
                        >
                          {uploadingPdf ? 'Import…' : '🔄 Remplacer'}
                        </button>
                        <button
                          type="button"
                          disabled={uploadingPdf}
                          onClick={() => void handleRemovePdf()}
                          className="inline-flex min-h-[32px] items-center rounded-md border border-red-200 bg-white px-2.5 text-xs font-bold text-brand hover:bg-red-50 disabled:opacity-50"
                        >
                          🗑 Retirer
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <iframe
                  src={pdfUrl}
                  title={pdfName || `Devis ${commande.reference}`}
                  className="h-[58vh] min-h-[360px] w-full rounded-xl border border-gray-200 bg-gray-50"
                />
              </>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-gray-300 bg-surface/60 px-6 py-12 text-center">
                <div className="text-3xl">📄</div>
                <div className="max-w-md">
                  <div className="text-sm font-bold text-ink">
                    {canEdit ? 'Insérer un devis au format PDF (optionnel)' : 'Aucun devis PDF importé'}
                  </div>
                  <p className="mt-1 text-xs text-gray-600">
                    {canEdit
                      ? 'Vous pouvez importer un devis PDF déjà préparé à la place ou en complément du devis numérique.'
                      : 'Aucun fichier PDF n’a été joint à ce devis pour le moment.'}
                  </p>
                </div>
                {canEdit && (
                  <Btn
                    type="button"
                    disabled={uploadingPdf}
                    onClick={() => pdfInputRef.current?.click()}
                    className="!min-h-[40px] px-4 text-xs font-bold"
                  >
                    {uploadingPdf ? 'Importation en cours…' : '📎 Choisir un fichier PDF'}
                  </Btn>
                )}
              </div>
            )}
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
              <p className="font-bold">&quot;BON POUR ACCORD ET EXÉCUTION DU DEVIS&quot;</p>
              <div className="mt-1 rounded bg-gray-100 py-1.5 text-center text-sm font-medium text-gray-700">
                Merci pour votre Confiance
              </div>
            </div>
          </div>
        )}

        {/* Barre d'actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-200 bg-surface px-4 py-3">
          {activeTab === 'pdf' ? (
            <>
              {canEdit && (
                <Btn
                  type="button"
                  variant={pdfUrl ? 'ghost' : 'primary'}
                  disabled={uploadingPdf}
                  onClick={() => pdfInputRef.current?.click()}
                  className="!min-h-[36px] text-xs font-bold"
                >
                  {uploadingPdf ? 'Importation…' : pdfUrl ? '🔄 Remplacer le PDF' : '📎 Importer un PDF'}
                </Btn>
              )}
              {pdfUrl && (
                <Btn
                  type="button"
                  onClick={() => void downloadLogoFile(pdfUrl, pdfName || `Devis-${commande.reference}.pdf`)}
                  className="!min-h-[36px] text-xs font-bold"
                >
                  ⬇ Télécharger le PDF
                </Btn>
              )}
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
