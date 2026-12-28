import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { updateRow } from '../lib/offline';
import { Empty, Input, PageTitle, Seg, Spinner } from '../components/ui';
import { ToggleExpedie, type EtatExpedition } from '../components/ToggleExpedie';
import { generateBonLivraisonPdf, printBonCommandePdf, resolveTypeMarquageLabel } from '../lib/bonCommandePdf';
import { generateArchiveCommandesPdf } from '../lib/archiveCommandesPdf';
import { useCommandeImages } from '../lib/planJour';
import { formatDate, formatDateTime } from '../lib/format';
import { formatMonthLabel, getMonthKey, groupByMonth } from '../lib/monthlyArchive';
import { MonthlyArchiveBar, type ArchivePdfRequest } from '../components/MonthlyArchiveBar';
import { LotsPretsControlePanel, useLotsPretsControleCount } from '../components/LotsPretsControlePanel';
import { useToast } from '../components/Toast';

interface Row {
  id: string;
  commande_id: string;
  reference: string;
  client: string;
  date_livraison: string | null;
  modele_code: string;
  modele_nom: string;
  taille: string;
  couleur: string;
  quantite: number;
  en_retard: boolean;
  type_ligne?: string | null;
  etat_expedition?: EtatExpedition | null;
  qte_livree?: number | null;
  commande_notes?: string | null;
}

interface DeliveredRow {
  id: string;
  commande_id: string;
  taille: string;
  couleur: string;
  quantite: number;
  expedie: boolean;
  expedie_at: string | null;
  etat_expedition?: EtatExpedition | null;
  qte_livree?: number | null;
  modeles?: { code: string; nom: string } | null;
  commandes?: { reference: string; clients?: { nom: string } | null } | null;
}

interface ColisageInfo {
  id: string;
  colisage_nb_cartons: number | null;
  colisage_transporteur: string | null;
  colisage_tracking: string | null;
  colisage_verifie: boolean;
  colisage_note: string | null;
}

type StatusFilter = 'all' | 'retard' | 'pret' | 'non_pret';

/** Liste live des lignes non expédiées, segmentée clairement par commande + annulation des livraisons récentes. */
export default function AExpedier() {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'a_expedier' | 'prets_controle' | 'livrees'>('a_expedier');
  const { data: lotsControle } = useLotsPretsControleCount();
  const [archiveMonth, setArchiveMonth] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [q, setQ] = useState('');
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [archivePdfBusy, setArchivePdfBusy] = useState(false);
  const [undoBusy, setUndoBusy] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [expandAll, setExpandAll] = useState(false);

  // Modale Colisage / Préparation commande
  const [colisageCmd, setColisageCmd] = useState<{ id: string; ref: string; client: string } | null>(null);
  const [cCartons, setCCartons] = useState('1');
  const [cTransporteur, setCTransporteur] = useState('');
  const [cTracking, setCTracking] = useState('');
  const [cVerifie, setCVerifie] = useState(false);
  const [cNote, setCNote] = useState('');

  function toggleCmd(cmdId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(cmdId)) next.delete(cmdId);
      else next.add(cmdId);
      return next;
    });
  }

  const { data = [], isLoading } = useQuery({
    queryKey: ['a_expedier', 'liste'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('a_expedier')
        .select('*')
        .order('date_livraison', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  const { data: delivered = [], isLoading: loadingDelivered } = useQuery({
    queryKey: ['a_expedier', 'livrees_recentes'],
    enabled: tab === 'livrees',
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commande_lignes')
        .select('id, commande_id, taille, couleur, quantite, expedie, expedie_at, etat_expedition, qte_livree, modeles(code, nom), commandes(reference, clients(nom))')
        .eq('expedie', true)
        .order('expedie_at', { ascending: false, nullsFirst: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as unknown as DeliveredRow[];
    },
  });

  const allCmdIds = useMemo(() => [...new Set(data.map((r) => r.commande_id))], [data]);
  const { data: imagesByCmd = {} } = useCommandeImages(allCmdIds);

  const { data: colisageByCmd = {} } = useQuery({
    queryKey: ['a_expedier', 'colisage', allCmdIds.join(',')],
    enabled: allCmdIds.length > 0,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('commandes')
        .select('id, colisage_nb_cartons, colisage_transporteur, colisage_tracking, colisage_verifie, colisage_note')
        .in('id', allCmdIds);
      if (error) return {} as Record<string, ColisageInfo>;
      const map: Record<string, ColisageInfo> = {};
      for (const r of (rows ?? []) as ColisageInfo[]) map[r.id] = r;
      return map;
    },
  });

  const saveColisageMut = useMutation({
    mutationFn: async () => {
      if (!colisageCmd) return;
      const nb = parseInt(cCartons, 10);
      const { error } = await supabase.rpc('maj_colisage_commande', {
        p_commande_id: colisageCmd.id,
        p_nb_cartons: Number.isFinite(nb) && nb > 0 ? nb : null,
        p_transporteur: cTransporteur.trim(),
        p_tracking: cTracking.trim(),
        p_verifie: cVerifie,
        p_note: cNote.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast('Colisage enregistré ✔', 'ok');
      setColisageCmd(null);
      qc.invalidateQueries({ queryKey: ['a_expedier', 'colisage'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  function openColisageModal(cmdId: string, ref: string, client: string) {
    const cur = colisageByCmd[cmdId];
    setColisageCmd({ id: cmdId, ref, client });
    setCCartons(cur?.colisage_nb_cartons ? String(cur.colisage_nb_cartons) : '1');
    setCTransporteur(cur?.colisage_transporteur ?? '');
    setCTracking(cur?.colisage_tracking ?? '');
    setCVerifie(Boolean(cur?.colisage_verifie));
    setCNote(cur?.colisage_note ?? '');
  }

  const kpis = useMemo(() => {
    const cmdSet = new Set<string>();
    const lateCmds = new Set<string>();
    let totalPcs = 0;
    let readyLines = 0;
    for (const r of data) {
      cmdSet.add(r.commande_id);
      if (r.en_retard) lateCmds.add(r.commande_id);
      totalPcs += r.quantite;
      if (r.etat_expedition === 'pret') readyLines += 1;
    }
    return {
      commandes: cmdSet.size,
      lignes: data.length,
      pieces: totalPcs,
      enRetard: lateCmds.size,
      pretes: readyLines,
    };
  }, [data]);

  const groups = useMemo(() => {
    const query = q.trim().toLowerCase();
    const filtered = data.filter((r) => {
      if (statusFilter === 'retard' && !r.en_retard) return false;
      if (statusFilter === 'pret' && r.etat_expedition !== 'pret') return false;
      if (statusFilter === 'non_pret' && r.etat_expedition === 'pret') return false;
      if (!query) return true;
      return `${r.client} ${r.reference} ${r.modele_code} ${r.modele_nom} ${r.couleur} ${r.taille}`
        .toLowerCase()
        .includes(query);
    });
    const map = new Map<string, Row[]>();
    for (const r of filtered) {
      map.set(r.commande_id, [...(map.get(r.commande_id) ?? []), r]);
    }
    return [...map.values()];
  }, [data, q, statusFilter]);

  const allDeliveredGroups = useMemo(() => {
    const query = q.trim().toLowerCase();
    const filtered = delivered.filter(
      (r) =>
        !query ||
        `${r.commandes?.clients?.nom ?? ''} ${r.commandes?.reference ?? ''} ${r.modeles?.nom ?? ''} ${r.modeles?.code ?? ''} ${r.couleur} ${r.taille}`
          .toLowerCase()
          .includes(query),
    );
    const map = new Map<string, DeliveredRow[]>();
    for (const r of filtered) {
      map.set(r.commande_id, [...(map.get(r.commande_id) ?? []), r]);
    }
    return [...map.values()];
  }, [delivered, q]);

  const deliveredMonthBuckets = useMemo(
    () =>
      groupByMonth(allDeliveredGroups, (ls) => {
        let latest: string | null = null;
        for (const r of ls) {
          if (r.expedie_at && (!latest || r.expedie_at > latest)) latest = r.expedie_at;
        }
        return latest;
      }),
    [allDeliveredGroups],
  );

  const effectiveArchiveMonth =
    archiveMonth && (archiveMonth === 'all' || deliveredMonthBuckets.some((b) => b.key === archiveMonth))
      ? archiveMonth
      : deliveredMonthBuckets[0]?.key ?? 'all';

  const deliveredGroups = useMemo(() => {
    if (effectiveArchiveMonth === 'all') return allDeliveredGroups;
    return deliveredMonthBuckets.find((b) => b.key === effectiveArchiveMonth)?.items ?? [];
  }, [allDeliveredGroups, deliveredMonthBuckets, effectiveArchiveMonth]);

  async function handleDownloadDeliveredPdf(req: ArchivePdfRequest) {
    setArchivePdfBusy(true);
    try {
      const getGroupDate = (ls: DeliveredRow[]) => {
        let latest: string | null = null;
        for (const r of ls) {
          if (r.expedie_at && (!latest || r.expedie_at > latest)) latest = r.expedie_at;
        }
        return latest;
      };
      let subset = allDeliveredGroups;
      let periodLabel = 'Toutes les commandes livrées';
      let fileSuffix = 'livrees-tout';

      if (req.mode === 'period' && req.dateFrom && req.dateTo) {
        subset = allDeliveredGroups.filter((ls) => {
          const d = (getGroupDate(ls) || '').slice(0, 10);
          return Boolean(d) && d >= req.dateFrom! && d <= req.dateTo!;
        });
        periodLabel = `Du ${formatDate(req.dateFrom)} au ${formatDate(req.dateTo)}`;
        fileSuffix = `livrees-${req.dateFrom}_au_${req.dateTo}`;
      } else if (req.monthKey && req.monthKey !== 'all') {
        subset = allDeliveredGroups.filter((ls) => getMonthKey(getGroupDate(ls)) === req.monthKey);
        periodLabel = formatMonthLabel(req.monthKey);
        fileSuffix = `livrees-${req.monthKey}`;
      }

      if (subset.length === 0) {
        toast('Aucune commande livrée sur cette période.', 'info');
        return;
      }

      await generateArchiveCommandesPdf({
        periodLabel,
        fileSuffix,
        items: subset.map((ls) => ({
          reference: ls[0].commandes?.reference || 'Commande',
          client: ls[0].commandes?.clients?.nom || 'Client',
          dateLivraison: getGroupDate(ls),
          totalPcs: ls.reduce((s, r) => s + r.quantite, 0),
          lignes: ls.map((r) => ({
            article: r.modeles?.nom || r.modeles?.code || 'Article',
            couleur: r.couleur || '',
            taille: r.taille || '',
            quantite: r.quantite,
          })),
        })),
      });
      toast(`PDF archive téléchargé (${subset.length} commande(s)) ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur lors de la génération du PDF', 'err');
    } finally {
      setArchivePdfBusy(false);
    }
  }

  async function undoDelivered(row: DeliveredRow) {
    setUndoBusy(row.id);
    try {
      await updateRow('commande_lignes', row.id, {
        expedie: false,
        expedie_at: null,
        etat_expedition: 'non_pret',
        qte_livree: 0,
      });
      qc.invalidateQueries({ predicate: (qr) => ['commandes', 'a_expedier'].includes(String(qr.queryKey[0])) });
      toast('Livraison annulée — la pièce est revenue dans « À expédier » ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setUndoBusy(null);
    }
  }

  async function handlePdf(ls: Row[], kind: 'commande' | 'livraison') {
    const key = `${ls[0].commande_id}-${kind}`;
    setPdfBusy(key);
    try {
      const payload = {
        reference: ls[0].reference,
        client: ls[0].client,
        dateLivraison: ls[0].date_livraison,
        notes: ls[0].commande_notes,
        rows: ls.map((r) => ({
          article: r.modele_nom || r.modele_code,
          taille: r.taille,
          couleur: r.couleur,
          quantite: r.quantite,
          qte_livree: r.qte_livree,
          type_ligne: r.type_ligne,
        })),
        images: (imagesByCmd[ls[0].commande_id] ?? []).map((im) => ({ url: im.url, titre: im.titre, source: im.source })),
      };
      if (kind === 'commande') {
        await printBonCommandePdf(payload);
        toast(`Impression du Bon de commande ${ls[0].reference} ouverte ✔`, 'ok');
      } else {
        await generateBonLivraisonPdf(payload);
        toast(`Bon de livraison BL-${ls[0].reference}.pdf téléchargé ✔`, 'ok');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur génération PDF', 'err');
    } finally {
      setPdfBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageTitle
        right={
          <span className="rounded-full bg-brand px-3.5 py-1 text-xs font-extrabold text-white shadow-sm">
            {kpis.commandes} cmd · {kpis.pieces} pcs
          </span>
        }
      >
        À expédier / Livraison
      </PageTitle>

      {/* Bandeau KPI synthétique */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-300/90 bg-white p-3 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Commandes</div>
          <div className="mt-0.5 text-2xl font-extrabold text-ink">{kpis.commandes}</div>
        </div>
        <div className="rounded-xl border border-gray-300/90 bg-white p-3 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Pièces à livrer</div>
          <div className="mt-0.5 text-2xl font-extrabold text-ink">{kpis.pieces}</div>
        </div>
        <div className={`rounded-xl border p-3 shadow-sm ${kpis.enRetard > 0 ? 'border-red-300 bg-red-50' : 'border-gray-300/90 bg-white'}`}>
          <div className={`text-[11px] font-bold uppercase tracking-wide ${kpis.enRetard > 0 ? 'text-brand' : 'text-gray-500'}`}>
            En retard
          </div>
          <div className={`mt-0.5 text-2xl font-extrabold ${kpis.enRetard > 0 ? 'text-brand' : 'text-ink'}`}>
            {kpis.enRetard}
          </div>
        </div>
        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wide text-blue-900">Lignes prêtes</div>
          <div className="mt-0.5 text-2xl font-extrabold text-blue-900">{kpis.pretes}</div>
        </div>
      </div>

      {/* Alerte rapide si des pièces contrôlées & emballées attendent la prise en charge Stock */}
      {(lotsControle?.aPrendrePcs ?? 0) > 0 && tab !== 'prets_controle' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs">
          <span className="font-bold text-amber-950">
            📦 {lotsControle!.aPrendrePcs} pièce(s) contrôlées &amp; emballées prêtes au Contrôle — à prendre en Stock pour expédition
          </span>
          <button
            type="button"
            onClick={() => setTab('prets_controle')}
            className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white hover:bg-amber-700"
          >
            Voir &amp; Prendre →
          </button>
        </div>
      )}

      {/* Onglets principaux */}
      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'a_expedier', label: `📦 À expédier (${kpis.lignes})` },
          { v: 'prets_controle', label: `✅ Contrôlées & Emballées (${lotsControle?.totalLots ?? 0})` },
          { v: 'livrees', label: '📁 Archives livrées' },
        ]}
      />

      {/* Recherche + filtres rapides */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <Input
          type="search"
          placeholder="Rechercher client, N° commande, article, couleur, taille…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Rechercher"
          className="flex-1"
        />
        {tab === 'a_expedier' && (
          <div className="flex flex-wrap gap-1.5">
            {([
              ['all', 'Toutes'],
              ['retard', `🚨 Retard (${kpis.enRetard})`],
              ['pret', `✔ Prêtes (${kpis.pretes})`],
              ['non_pret', '⏳ Non prêtes'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setStatusFilter(v)}
                className={`min-h-[38px] rounded-full border px-3 text-xs font-bold transition-colors ${
                  statusFilter === v
                    ? 'border-ink bg-ink text-white shadow-sm'
                    : 'border-gray-300 bg-white text-ink hover:border-brand'
                }`}
              >
                {lbl}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setExpandAll((v) => !v);
                setExpandedIds(new Set());
              }}
              className="min-h-[38px] rounded-full border border-gray-300 bg-white px-3 text-xs font-bold text-gray-700 transition-colors hover:border-ink hover:text-ink"
            >
              {expandAll ? '▴ Tout masquer' : '▾ Tout afficher'}
            </button>
          </div>
        )}
      </div>

      {tab === 'prets_controle' ? (
        <LotsPretsControlePanel search={q} />
      ) : tab === 'livrees' ? (
        loadingDelivered ? (
          <Spinner />
        ) : allDeliveredGroups.length === 0 ? (
          <Empty text="Aucune commande livrée enregistrée." />
        ) : (
          <div className="flex flex-col gap-4">
            <MonthlyArchiveBar
              title="Commandes livrées par mois"
              buckets={deliveredMonthBuckets}
              selectedMonth={effectiveArchiveMonth}
              onSelectMonth={(m) => setArchiveMonth(m ?? 'all')}
              allowAll
              onDownloadPdf={handleDownloadDeliveredPdf}
              pdfBusy={archivePdfBusy}
            />
            {deliveredGroups.length === 0 ? (
              <Empty text="Aucune commande livrée pour ce mois." />
            ) : (
              <div className="flex flex-col gap-2.5">
            {deliveredGroups.map((ls) => {
              const first = ls[0];
              const totalPcs = ls.reduce((s, r) => s + r.quantite, 0);
              const isOpen = expandAll || expandedIds.has(`del-${first.commande_id}`);
              return (
                <article
                  key={first.commande_id}
                  className="overflow-hidden rounded-xl border border-green-300 bg-white shadow-sm"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleCmd(`del-${first.commande_id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleCmd(`del-${first.commande_id}`);
                      }
                    }}
                    className="flex cursor-pointer flex-wrap items-center justify-between gap-2 bg-green-50/80 px-4 py-3 hover:bg-green-100/60"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {first.commandes?.reference && (
                        <span className="rounded-md bg-ink px-2.5 py-1 font-mono text-xs font-extrabold text-white">
                          {first.commandes.reference}
                        </span>
                      )}
                      <span className="font-serif text-base font-extrabold text-ink">
                        {first.commandes?.clients?.nom || 'Client'}
                      </span>
                      <span className="rounded-full bg-green-600 px-2.5 py-0.5 text-xs font-bold text-white">
                        ✔ {ls.length} ligne(s) · {totalPcs} pcs
                      </span>
                    </div>
                    <span className="rounded-lg border border-green-300 bg-white px-2.5 py-1 text-xs font-bold text-green-900">
                      {isOpen ? '▴ Masquer les détails' : '▾ Afficher les détails'}
                    </span>
                  </div>
                  {isOpen && (
                  <div className="divide-y divide-gray-200 border-t border-green-200">
                    {ls.map((r) => (
                      <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-ink">
                            {r.modeles?.nom || r.modeles?.code || 'Article'}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="rounded bg-surface px-2 py-0.5 font-bold text-ink">T. {r.taille}</span>
                            <span className="rounded bg-surface px-2 py-0.5 font-semibold text-gray-700">{r.couleur || '—'}</span>
                            <span className="rounded bg-brand/10 px-2 py-0.5 font-extrabold text-brand">{r.quantite} pcs</span>
                            {r.expedie_at && (
                              <span className="text-gray-500">· Livrée le {formatDateTime(r.expedie_at)}</span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={undoBusy === r.id}
                          onClick={() => {
                            if (confirm('Annuler le statut « Livrée » et remettre cette pièce dans À expédier ?')) {
                              void undoDelivered(r);
                            }
                          }}
                          className="min-h-[40px] shrink-0 rounded-lg border border-amber-400 bg-amber-50 px-3.5 text-xs font-extrabold text-amber-950 shadow-sm hover:bg-amber-100 disabled:opacity-40"
                        >
                          {undoBusy === r.id ? '…' : '↩ Annuler livrée'}
                        </button>
                      </div>
                    ))}
                  </div>
                  )}
                </article>
              );
            })}
              </div>
            )}
          </div>
        )
      ) : isLoading ? (
        <Spinner />
      ) : groups.length === 0 ? (
        <Empty text="Tout est expédié pour ce filtre." />
      ) : (
        <div className="flex flex-col gap-2.5">
          {groups.map((ls) => {
            const first = ls[0];
            const cmdId = first.commande_id;
            const totalPcs = ls.reduce((s, r) => s + r.quantite, 0);
            const readyCount = ls.filter((r) => r.etat_expedition === 'pret').length;
            const isLate = first.en_retard;
            const isOpen = expandAll || expandedIds.has(cmdId);

            return (
              <article
                key={cmdId}
                className={`overflow-hidden rounded-xl border bg-white shadow-sm ${
                  isLate ? 'border-brand border-l-4' : 'border-gray-200 border-l-4 border-l-ink'
                }`}
              >
                {/* ZONE 1 : EN-TÊTE COMMANDE COMPACT + BOUTON AFFICHER / MASQUER */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleCmd(cmdId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleCmd(cmdId);
                    }
                  }}
                  className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 transition-colors ${
                    isLate ? 'bg-red-50/75 hover:bg-red-50' : 'bg-white hover:bg-gray-50/80'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-ink px-2 py-0.5 font-mono text-xs font-extrabold tracking-wide text-white">
                        {first.reference}
                      </span>
                      <h2 className="font-serif text-base font-extrabold text-ink">
                        {first.client}
                      </h2>
                      {isLate && (
                        <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-extrabold uppercase text-white">
                          🚨 En retard
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs font-semibold text-gray-600">
                      <span>
                        📅 <strong className={isLate ? 'text-brand' : 'text-ink'}>{formatDate(first.date_livraison)}</strong>
                      </span>
                      <span>·</span>
                      <span>
                        📦 <strong className="text-ink">{ls.length}</strong> art. (<strong className="text-brand">{totalPcs} pcs</strong>)
                      </span>
                      <span>·</span>
                      <span className={readyCount === ls.length ? 'font-bold text-blue-800' : ''}>
                        ✔ <strong className="text-ink">{readyCount}/{ls.length}</strong> prête{readyCount > 1 ? 's' : ''}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCmd(cmdId);
                    }}
                    className={`min-h-[34px] shrink-0 rounded-lg border px-3 text-xs font-bold transition-colors ${
                      isOpen
                        ? 'border-gray-300 bg-gray-100 text-ink hover:bg-gray-200'
                        : 'border-gray-300 bg-white text-ink hover:border-brand hover:text-brand'
                    }`}
                  >
                    {isOpen ? '▴ Masquer les détails' : '▾ Afficher les détails'}
                  </button>
                </div>

                {isOpen && (
                  <>
                {/* ZONE 2 : BARRE DOCUMENTS DÉDIÉE À CETTE COMMANDE (segmentée visuellement) */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-y border-gray-200 bg-gray-50 px-4 py-2.5">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-gray-600">
                    📄 Documents — {first.reference}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openColisageModal(cmdId, first.reference, first.client)}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors ${
                        colisageByCmd[cmdId]?.colisage_verifie
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-gray-300 bg-white text-ink hover:border-brand hover:text-brand'
                      }`}
                    >
                      {colisageByCmd[cmdId]?.colisage_verifie
                        ? `✔ Colisage OK${colisageByCmd[cmdId]?.colisage_nb_cartons ? ` (${colisageByCmd[cmdId].colisage_nb_cartons} ctn)` : ''}`
                        : '📦 Colisage'}
                    </button>
                    <button
                      type="button"
                      disabled={pdfBusy === `${cmdId}-commande`}
                      onClick={() => handlePdf(ls, 'commande')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-ink px-3.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-gray-800 disabled:opacity-50"
                    >
                      🖨 {pdfBusy === `${cmdId}-commande` ? 'Génération…' : 'Imprimer Bon de commande'}
                    </button>
                    <button
                      type="button"
                      disabled={pdfBusy === `${cmdId}-livraison`}
                      onClick={() => handlePdf(ls, 'livraison')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border-2 border-gray-300 bg-white px-3.5 text-xs font-bold text-ink transition-colors hover:border-brand hover:text-brand disabled:opacity-50"
                    >
                      📄 {pdfBusy === `${cmdId}-livraison` ? 'Génération…' : 'Bon de livraison (PDF)'}
                    </button>
                  </div>
                </div>

                {/* Résumé colisage si renseigné */}
                {(colisageByCmd[cmdId]?.colisage_transporteur || colisageByCmd[cmdId]?.colisage_tracking || colisageByCmd[cmdId]?.colisage_note) && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-emerald-200 bg-emerald-50/50 px-4 py-2 text-xs text-emerald-950">
                    <span className="font-bold">📦 Colisage :</span>
                    {colisageByCmd[cmdId]?.colisage_nb_cartons && <span>{colisageByCmd[cmdId].colisage_nb_cartons} carton(s)</span>}
                    {colisageByCmd[cmdId]?.colisage_transporteur && <span>· {colisageByCmd[cmdId].colisage_transporteur}</span>}
                    {colisageByCmd[cmdId]?.colisage_tracking && <span className="font-mono font-bold">· #{colisageByCmd[cmdId].colisage_tracking}</span>}
                    {colisageByCmd[cmdId]?.colisage_note && <span className="text-gray-600">· {colisageByCmd[cmdId].colisage_note}</span>}
                  </div>
                )}

                {/* Notes commande si présentes (très visibles) */}
                {first.commande_notes && first.commande_notes.trim() && (
                  <div className="border-b border-amber-200 bg-amber-50/85 px-4 py-2.5 text-xs">
                    <span className="font-extrabold uppercase tracking-wide text-amber-950">📝 Note commande : </span>
                    <span className="font-medium text-ink">{first.commande_notes}</span>
                  </div>
                )}

                {/* ZONE 3 : ARTICLES APPARTENANT SPÉCIFIQUEMENT À CETTE COMMANDE */}
                <div className="divide-y divide-gray-200 bg-white">
                  {ls.map((r, idx) => {
                    const typeMarquage = resolveTypeMarquageLabel(
                      { article: r.modele_nom || r.modele_code, type_ligne: r.type_ligne },
                      r.commande_notes,
                    );
                    const isReady = r.etat_expedition === 'pret';
                    return (
                      <div
                        key={r.id}
                        className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors ${
                          isReady ? 'bg-blue-50/35' : idx % 2 === 1 ? 'bg-surface/35' : 'bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface text-xs font-extrabold text-gray-600">
                              {idx + 1}
                            </span>
                            <span className="text-sm font-extrabold text-ink">
                              {r.modele_nom || r.modele_code}
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-8 text-xs">
                            <span className="rounded-md bg-surface px-2.5 py-0.5 font-bold text-ink">
                              Taille : {r.taille}
                            </span>
                            <span className="rounded-md bg-surface px-2.5 py-0.5 font-semibold text-gray-700">
                              🎨 {r.couleur || 'Standard'}
                            </span>
                            <span className="rounded-md bg-brand/10 px-2.5 py-0.5 font-extrabold text-brand">
                              Qté : {r.quantite} pcs
                            </span>
                            <span className="rounded-md border border-gray-200 bg-white px-2 py-0.5 font-semibold text-gray-700">
                              🧵 {typeMarquage}
                            </span>
                          </div>
                        </div>

                        <div className="shrink-0">
                          <ToggleExpedie
                            ligne={{
                              id: r.id,
                              expedie: false,
                              quantite: r.quantite,
                              etat_expedition: r.etat_expedition,
                              qte_livree: r.qte_livree,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* MODALE COLISAGE / PRÉPARATION DE COMMANDE */}
      {colisageCmd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setColisageCmd(null)}
        >
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 className="font-serif text-base font-bold text-ink">📦 Préparation &amp; Colisage</h2>
                <p className="text-xs text-gray-500">{colisageCmd.ref} · {colisageCmd.client}</p>
              </div>
              <button type="button" onClick={() => setColisageCmd(null)} className="rounded p-1 text-gray-400 hover:text-ink">✕</button>
            </div>
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                saveColisageMut.mutate();
              }}
              className="mt-4 flex flex-col gap-3"
            >
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2.5 text-xs font-semibold text-emerald-950">
                <input
                  type="checkbox"
                  checked={cVerifie}
                  onChange={(e) => setCVerifie(e.target.checked)}
                  className="h-4 w-4 rounded border-emerald-400 accent-emerald-600"
                />
                <span>Contenu vérifié (articles, couleurs, tailles et quantités conformes)</span>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Nombre de cartons</span>
                  <input
                    type="number"
                    min={1}
                    value={cCartons}
                    onChange={(e) => setCCartons(e.target.value)}
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Transporteur</span>
                  <input
                    type="text"
                    list="transporteurs-list"
                    value={cTransporteur}
                    onChange={(e) => setCTransporteur(e.target.value)}
                    placeholder="Ex : Livreur Tenue Pro, Aramex…"
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                  <datalist id="transporteurs-list">
                    <option value="Livreur Tenue Pro" />
                    <option value="Enlèvement sur place" />
                    <option value="Aramex" />
                    <option value="First Delivery" />
                    <option value="Rapid Poste" />
                  </datalist>
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                <span>N° de suivi / Tracking (optionnel)</span>
                <input
                  type="text"
                  value={cTracking}
                  onChange={(e) => setCTracking(e.target.value)}
                  placeholder="Ex : TN-984512"
                  className="rounded-lg border border-gray-300 px-3 py-2 font-mono text-xs text-ink"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                <span>Note colisage (optionnel)</span>
                <input
                  type="text"
                  value={cNote}
                  onChange={(e) => setCNote(e.target.value)}
                  placeholder="Ex : Fragile, appeler avant livraison…"
                  className="rounded-lg border border-gray-300 px-3 py-2 text-xs text-ink"
                />
              </label>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setColisageCmd(null)}
                  className="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={saveColisageMut.isPending}
                  className="rounded-lg bg-brand px-4 py-2 text-xs font-bold text-white hover:bg-brand-dark disabled:opacity-50"
                >
                  {saveColisageMut.isPending ? 'Enregistrement…' : '✔ Enregistrer le colisage'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
