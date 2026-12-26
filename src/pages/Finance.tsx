import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { SERVICE_ACHAT_LABELS, STATUT_ACHAT_LABELS } from '../lib/constants';
import { shiftDate, todayDateStr } from '../lib/planJour';
import { escapeCsvCell, formatDate, formatDateTime } from '../lib/format';
import { formatTnd, generateBonCommandeAchatPdf } from '../lib/bonCommandeAchatPdf';
import type { BudgetService, DemandeAchat, ServiceAchat, StatutPaiementAchat } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

const ALL_SERVICES: ServiceAchat[] = [
  'traceur',
  'matelassage',
  'coupe',
  'broderie',
  'dtf_presses',
  'etiquetage',
  'chaine',
  'finition',
  'autre',
];

const MODES_PAIEMENT = ['Virement', 'Chèque', 'Traite', 'Espèces'] as const;

const PAIEMENT_BADGE: Record<StatutPaiementAchat, string> = {
  non_paye: 'border-red-300 bg-red-50 text-brand',
  partiel: 'border-amber-300 bg-amber-50 text-amber-900',
  paye: 'border-emerald-300 bg-emerald-50 text-emerald-900',
};

const PAIEMENT_LABELS: Record<StatutPaiementAchat, string> = {
  non_paye: 'Non payé',
  partiel: 'Partiel',
  paye: 'Payé ✔',
};

function generateBcRef(): string {
  const d = todayDateStr().replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `BC-${d}-${rand}`;
}

export function getEffectiveMontant(d: Pick<DemandeAchat, 'montant_reel' | 'montant_estime' | 'prix_unitaire' | 'quantite'>): number {
  if (d.montant_reel != null && Number(d.montant_reel) > 0) return Number(d.montant_reel);
  if (d.montant_estime != null && Number(d.montant_estime) > 0) return Number(d.montant_estime);
  if (d.prix_unitaire != null && Number(d.prix_unitaire) > 0) return Number(d.prix_unitaire) * (Number(d.quantite) || 0);
  return 0;
}

export default function Finance() {
  const { session, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const canManageFinance = hasAnyRole(['finance', 'admin']);

  const currentMonth = todayDateStr().slice(0, 7);
  const [mois, setMois] = useState(currentMonth);
  const [tab, setTab] = useState<'validation' | 'tresorerie' | 'budgets'>('validation');
  const [queueFilter, setQueueFilter] = useState<'a_valider' | 'reportee' | 'acceptee' | 'commandee_recue' | 'all'>('a_valider');
  const [search, setSearch] = useState('');
  const [selectedForBc, setSelectedForBc] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        quantite?: string;
        fournisseur?: string;
        prix_unitaire?: string;
        montant_reel?: string;
        notes_finance?: string;
        facture_ref?: string;
        statut_paiement?: StatutPaiementAchat;
        mode_paiement?: string;
        date_paiement?: string;
      }
    >
  >({});
  const [refusId, setRefusId] = useState<string | null>(null);
  const [refusMotif, setRefusMotif] = useState('');
  const [reportId, setReportId] = useState<string | null>(null);
  const [reportDate, setReportDate] = useState(() => shiftDate(todayDateStr(), 7));
  const [reportMotif, setReportMotif] = useState('');
  const [budgetDrafts, setBudgetDrafts] = useState<Record<string, string>>({});

  const { data: demandes = [], isLoading } = useQuery({
    queryKey: ['demandes_achat'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demandes_achat')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as DemandeAchat[];
    },
  });

  const { data: budgets = [] } = useQuery({
    queryKey: ['budgets_services', mois],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('budgets_services')
        .select('*')
        .eq('mois', mois);
      if (error) return [] as BudgetService[];
      return (data ?? []) as BudgetService[];
    },
  });

  const budgetByService = useMemo(() => {
    const m = new Map<ServiceAchat, number>();
    for (const b of budgets) m.set(b.service, Number(b.budget_tnd) || 0);
    return m;
  }, [budgets]);

  // KPI Financiers
  const kpis = useMemo(() => {
    const monthDemandes = demandes.filter((d) => (d.created_at || '').slice(0, 7) === mois);
    const pending = demandes.filter((d) => d.statut === 'demandee');
    const pendingUrgent = pending.filter((d) => d.urgence === 'urgente').length;
    const pendingMontant = pending.reduce((s, d) => s + getEffectiveMontant(d), 0);

    const engagedMonth = monthDemandes
      .filter((d) => d.statut === 'acceptee' || d.statut === 'commandee' || d.statut === 'recue')
      .reduce((s, d) => s + getEffectiveMontant(d), 0);

    const totalBudgetMonth = ALL_SERVICES.reduce((s, srv) => s + (budgetByService.get(srv) ?? 0), 0);

    const aPayerRows = demandes.filter(
      (d) => (d.statut === 'commandee' || d.statut === 'recue') && (d.statut_paiement ?? 'non_paye') !== 'paye',
    );
    const aPayerMontant = aPayerRows.reduce((s, d) => s + getEffectiveMontant(d), 0);

    const payeMonth = monthDemandes
      .filter((d) => d.statut_paiement === 'paye')
      .reduce((s, d) => s + getEffectiveMontant(d), 0);

    const decided = demandes.filter((d) => d.statut !== 'demandee').length;
    const approved = demandes.filter((d) => d.statut === 'acceptee' || d.statut === 'commandee' || d.statut === 'recue').length;
    const tauxApprobation = decided > 0 ? Math.round((approved / decided) * 100) : 100;

    return {
      pendingCount: pending.length,
      pendingUrgent,
      pendingMontant,
      engagedMonth,
      totalBudgetMonth,
      budgetPct: totalBudgetMonth > 0 ? Math.round((engagedMonth / totalBudgetMonth) * 100) : 0,
      aPayerCount: aPayerRows.length,
      aPayerMontant,
      payeMonth,
      tauxApprobation,
    };
  }, [demandes, mois, budgetByService]);

  // Encours par fournisseur
  const fournisseursSummary = useMemo(() => {
    const map = new Map<string, { fournisseur: string; nb: number; total: number; paye: number; reste: number }>();
    for (const d of demandes) {
      if (d.statut !== 'commandee' && d.statut !== 'recue') continue;
      const key = (d.fournisseur || 'Non renseigné').trim();
      const amt = getEffectiveMontant(d);
      const isPaye = d.statut_paiement === 'paye';
      const cur = map.get(key) ?? { fournisseur: key, nb: 0, total: 0, paye: 0, reste: 0 };
      cur.nb += 1;
      cur.total += amt;
      if (isPaye) cur.paye += amt;
      else cur.reste += amt;
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.reste - a.reste || b.total - a.total);
  }, [demandes]);

  function getDraft(d: DemandeAchat) {
    const dr = drafts[d.id] ?? {};
    return {
      quantite: dr.quantite ?? String(d.quantite),
      fournisseur: dr.fournisseur ?? d.fournisseur ?? '',
      prix_unitaire: dr.prix_unitaire ?? (d.prix_unitaire != null ? String(d.prix_unitaire) : ''),
      montant_reel: dr.montant_reel ?? (d.montant_reel != null ? String(d.montant_reel) : ''),
      notes_finance: dr.notes_finance ?? d.notes_finance ?? '',
      facture_ref: dr.facture_ref ?? d.facture_ref ?? '',
      statut_paiement: dr.statut_paiement ?? d.statut_paiement ?? 'non_paye',
      mode_paiement: dr.mode_paiement ?? d.mode_paiement ?? '',
      date_paiement: dr.date_paiement ?? d.date_paiement ?? '',
    };
  }

  function setDraftField(id: string, key: string, val: string) {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), [key]: val },
    }));
  }

  const saveFinanceRow = useMutation({
    mutationFn: async (opts: {
      demande: DemandeAchat;
      action: 'save' | 'approve' | 'refuse' | 'report' | 'emit_bc' | 'save_payment';
      motifRefus?: string;
      dateReport?: string;
      motifReport?: string;
    }) => {
      const d = opts.demande;
      const dr = getDraft(d);
      const nowIso = new Date().toISOString();
      const qteParsed = parseFloat(dr.quantite.replace(',', '.'));
      const finalQte = Number.isFinite(qteParsed) && qteParsed > 0 ? qteParsed : d.quantite;
      const pu = dr.prix_unitaire.trim() !== '' ? parseFloat(dr.prix_unitaire.replace(',', '.')) : null;
      const mReel = dr.montant_reel.trim() !== '' ? parseFloat(dr.montant_reel.replace(',', '.')) : null;
      const mEstime = pu != null && Number.isFinite(pu) ? Number((pu * finalQte).toFixed(3)) : d.montant_estime;

      const patch: Record<string, unknown> = {
        quantite: finalQte,
        ...(finalQte !== d.quantite && d.quantite_initiale == null ? { quantite_initiale: d.quantite } : {}),
        fournisseur: dr.fournisseur.trim(),
        prix_unitaire: pu != null && Number.isFinite(pu) ? pu : null,
        montant_estime: mEstime,
        montant_reel: mReel != null && Number.isFinite(mReel) ? mReel : null,
        notes_finance: dr.notes_finance.trim(),
        updated_at: nowIso,
      };

      if (opts.action === 'approve') {
        patch.statut = 'acceptee';
        patch.decide_by = session?.user.id ?? null;
        patch.decide_at = nowIso;
        patch.finance_validated_by = session?.user.id ?? null;
        patch.finance_validated_at = nowIso;
      } else if (opts.action === 'refuse') {
        if (!opts.motifRefus?.trim()) throw new Error('Le motif de refus est obligatoire');
        patch.statut = 'refusee';
        patch.motif_refus = opts.motifRefus.trim();
        patch.decide_by = session?.user.id ?? null;
        patch.decide_at = nowIso;
      } else if (opts.action === 'report') {
        if (!opts.dateReport) throw new Error('Choisissez une date de report');
        patch.statut = 'reportee';
        patch.date_report = opts.dateReport;
        patch.motif_report = (opts.motifReport ?? '').trim();
        patch.decide_by = session?.user.id ?? null;
        patch.decide_at = nowIso;
      } else if (opts.action === 'emit_bc') {
        const bcRef = d.bon_commande_ref || generateBcRef();
        patch.statut = 'commandee';
        patch.bon_commande_ref = bcRef;
        patch.bon_commande_at = nowIso;
        patch.commandee_by = session?.user.id ?? null;
        patch.commandee_at = nowIso;
        if (!d.finance_validated_at) {
          patch.finance_validated_by = session?.user.id ?? null;
          patch.finance_validated_at = nowIso;
        }
        const { error } = await supabase.from('demandes_achat').update(patch).eq('id', d.id);
        if (error) throw error;
        await generateBonCommandeAchatPdf({
          bcRef,
          fournisseur: dr.fournisseur.trim() || 'Fournisseur',
          dateIso: todayDateStr(),
          demandes: [{ ...d, ...patch } as DemandeAchat],
          notes: dr.notes_finance.trim(),
        });
        return `Bon d'achat ${bcRef} émis et téléchargé ✔`;
      } else if (opts.action === 'save_payment') {
        patch.facture_ref = dr.facture_ref.trim();
        patch.statut_paiement = dr.statut_paiement;
        patch.mode_paiement = dr.mode_paiement;
        patch.date_paiement = dr.date_paiement || (dr.statut_paiement === 'paye' ? todayDateStr() : null);
      }

      const { error } = await supabase.from('demandes_achat').update(patch).eq('id', d.id);
      if (error) throw error;

      if (opts.action === 'approve') return 'Demande approuvée par Finance ✔';
      if (opts.action === 'refuse') return 'Demande refusée';
      if (opts.action === 'report') return `Demande reportée au ${formatDate(opts.dateReport!)} ⏭`;
      if (opts.action === 'save_payment') return 'Suivi paiement enregistré ✔';
      return 'Quantité et données financières enregistrées ✔';
    },
    onSuccess: (msg) => {
      qc.invalidateQueries({ queryKey: ['demandes_achat'] });
      setRefusId(null);
      setRefusMotif('');
      setReportId(null);
      setReportMotif('');
      toast(msg, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  async function emitGroupedBc() {
    const rows = demandes.filter((d) => selectedForBc.includes(d.id));
    if (rows.length === 0) return;
    const bcRef = generateBcRef();
    const nowIso = new Date().toISOString();
    const firstFourn = getDraft(rows[0]).fournisseur.trim() || rows[0].fournisseur || 'Fournisseur';
    try {
      const enrichedRows: DemandeAchat[] = [];
      for (const d of rows) {
        const dr = getDraft(d);
        const qteParsed = parseFloat(dr.quantite.replace(',', '.'));
        const finalQte = Number.isFinite(qteParsed) && qteParsed > 0 ? qteParsed : d.quantite;
        const pu = dr.prix_unitaire.trim() !== '' ? parseFloat(dr.prix_unitaire.replace(',', '.')) : d.prix_unitaire;
        const mEst = pu != null && Number.isFinite(pu) ? Number((pu * finalQte).toFixed(3)) : d.montant_estime;
        const patch = {
          quantite: finalQte,
          ...(finalQte !== d.quantite && d.quantite_initiale == null ? { quantite_initiale: d.quantite } : {}),
          statut: 'commandee' as const,
          bon_commande_ref: bcRef,
          bon_commande_at: nowIso,
          commandee_by: session?.user.id ?? null,
          commandee_at: nowIso,
          fournisseur: dr.fournisseur.trim() || firstFourn,
          prix_unitaire: pu ?? null,
          montant_estime: mEst ?? null,
          updated_at: nowIso,
        };
        const { error } = await supabase.from('demandes_achat').update(patch).eq('id', d.id);
        if (error) throw error;
        enrichedRows.push({ ...d, ...patch });
      }
      await generateBonCommandeAchatPdf({
        bcRef,
        fournisseur: firstFourn,
        dateIso: todayDateStr(),
        demandes: enrichedRows,
      });
      setSelectedForBc([]);
      qc.invalidateQueries({ queryKey: ['demandes_achat'] });
      toast(`Bon de commande groupé ${bcRef} (${rows.length} articles) téléchargé ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur génération BC groupé', 'err');
    }
  }

  const saveBudget = useMutation({
    mutationFn: async ({ service, amount }: { service: ServiceAchat; amount: number }) => {
      const { error } = await supabase.from('budgets_services').upsert(
        {
          mois,
          service,
          budget_tnd: Math.max(0, amount),
          updated_by: session?.user.id ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'mois,service' },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budgets_services', mois] });
      toast('Budget mensuel mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  function exportCsvComptable() {
    const headers = [
      'Date',
      'N° BC',
      'Service',
      'Article',
      'Quantité',
      'Unité',
      'Fournisseur',
      'PU HT (TND)',
      'Montant HT (TND)',
      'Statut achat',
      'N° Facture',
      'Statut paiement',
      'Mode paiement',
      'Date paiement',
      'Demandeur',
    ];
    const lines = [headers.map(escapeCsvCell).join(';')];
    for (const d of demandes) {
      lines.push(
        [
          (d.created_at || '').slice(0, 10),
          d.bon_commande_ref || '',
          SERVICE_ACHAT_LABELS[d.service] ?? d.service,
          d.article,
          String(d.quantite),
          d.unite,
          d.fournisseur || '',
          d.prix_unitaire != null ? Number(d.prix_unitaire).toFixed(3) : '',
          getEffectiveMontant(d).toFixed(3),
          STATUT_ACHAT_LABELS[d.statut],
          d.facture_ref || '',
          PAIEMENT_LABELS[d.statut_paiement ?? 'non_paye'],
          d.mode_paiement || '',
          d.date_paiement || '',
          d.demandeur_nom || '',
        ]
          .map(escapeCsvCell)
          .join(';'),
      );
    }
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tenue-pro-achats-finance-${mois}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Export CSV comptable téléchargé ✔', 'ok');
  }

  const filteredQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return demandes.filter((d) => {
      if (queueFilter === 'a_valider' && d.statut !== 'demandee') return false;
      if (queueFilter === 'reportee' && d.statut !== 'reportee') return false;
      if (queueFilter === 'acceptee' && d.statut !== 'acceptee') return false;
      if (queueFilter === 'commandee_recue' && d.statut !== 'commandee' && d.statut !== 'recue') return false;
      if (!q) return true;
      return (
        d.article.toLowerCase().includes(q) ||
        (d.fournisseur || '').toLowerCase().includes(q) ||
        (d.bon_commande_ref || '').toLowerCase().includes(q) ||
        (d.demandeur_nom || '').toLowerCase().includes(q) ||
        (SERVICE_ACHAT_LABELS[d.service] || '').toLowerCase().includes(q)
      );
    });
  }, [demandes, queueFilter, search]);

  const tresorerieRows = useMemo(
    () => demandes.filter((d) => d.statut === 'commandee' || d.statut === 'recue'),
    [demandes],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>Direction Financière &amp; Achats</PageTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="month"
            value={mois}
            onChange={(e) => setMois(e.target.value)}
            aria-label="Mois d'analyse financière"
            className="!min-h-[38px] text-xs font-bold"
          />
          <Btn type="button" variant="ghost" onClick={exportCsvComptable} className="!min-h-[38px] text-xs font-bold">
            📊 Export CSV Comptable
          </Btn>
        </div>
      </div>

      {/* Tableau de bord KPI CFO */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Card className="flex flex-col justify-between border-l-4 border-l-amber-500 p-3">
          <span className="text-[11px] font-bold uppercase text-gray-500">À valider</span>
          <span className="mt-1 text-xl font-extrabold text-ink">{kpis.pendingCount}</span>
          <span className="text-[11px] font-semibold text-amber-800">
            {kpis.pendingUrgent > 0 ? `🔥 ${kpis.pendingUrgent} urgente(s)` : formatTnd(kpis.pendingMontant)}
          </span>
        </Card>
        <Card className="flex flex-col justify-between border-l-4 border-l-blue-600 p-3">
          <span className="text-[11px] font-bold uppercase text-gray-500">Engagé ({mois})</span>
          <span className="mt-1 text-lg font-extrabold text-blue-950">{formatTnd(kpis.engagedMonth)}</span>
          <span className="text-[11px] text-gray-500">Taux approb. : {kpis.tauxApprobation}%</span>
        </Card>
        <Card className={`flex flex-col justify-between border-l-4 p-3 ${kpis.budgetPct > 100 ? 'border-l-brand bg-red-50/40' : 'border-l-indigo-600'}`}>
          <span className="text-[11px] font-bold uppercase text-gray-500">Budget mensuel</span>
          <span className="mt-1 text-lg font-extrabold text-ink">
            {kpis.totalBudgetMonth > 0 ? `${kpis.budgetPct}%` : 'Non défini'}
          </span>
          <span className="text-[11px] text-gray-600">{formatTnd(kpis.totalBudgetMonth)}</span>
        </Card>
        <Card className="flex flex-col justify-between border-l-4 border-l-brand p-3">
          <span className="text-[11px] font-bold uppercase text-gray-500">À décaisser</span>
          <span className="mt-1 text-lg font-extrabold text-brand">{formatTnd(kpis.aPayerMontant)}</span>
          <span className="text-[11px] text-gray-500">{kpis.aPayerCount} facture(s) en attente</span>
        </Card>
        <Card className="col-span-2 flex flex-col justify-between border-l-4 border-l-emerald-600 p-3 sm:col-span-1">
          <span className="text-[11px] font-bold uppercase text-gray-500">Payé ({mois})</span>
          <span className="mt-1 text-lg font-extrabold text-emerald-900">{formatTnd(kpis.payeMonth)}</span>
          <span className="text-[11px] text-emerald-700">Règlements clôturés</span>
        </Card>
      </div>

      {/* Onglets Finance */}
      <div className="flex flex-wrap gap-1.5">
        {([
          ['validation', `🧾 Validation & Bons de Commande (${kpis.pendingCount})`],
          ['tresorerie', `💳 Trésorerie & Paiements (${kpis.aPayerCount})`],
          ['budgets', '📈 Budgets par Service'],
        ] as const).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`min-h-[38px] rounded-lg border px-3.5 text-xs font-bold ${
              tab === k ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink hover:border-gray-400'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Spinner />
      ) : tab === 'validation' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {([
                ['a_valider', 'À approuver'],
                ['reportee', 'Reportées'],
                ['acceptee', 'Approuvées (à sortir BA)'],
                ['commandee_recue', 'Bons d’achat émis / Reçues'],
                ['all', 'Toutes'],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setQueueFilter(k)}
                  className={`min-h-[32px] rounded-full border px-3 text-xs font-semibold ${
                    queueFilter === k ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher article, fournisseur, BC…"
              className="!min-h-[36px] w-60 text-xs"
            />
          </div>

          {canManageFinance && selectedForBc.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-400 bg-emerald-50 px-3 py-2 text-xs">
              <span className="font-bold text-emerald-950">
                {selectedForBc.length} ligne(s) sélectionnée(s) pour un Bon de Commande groupé
              </span>
              <div className="flex gap-2">
                <Btn type="button" variant="green" onClick={emitGroupedBc} className="!min-h-[34px] text-xs font-bold">
                  🧾 Générer BC Groupé PDF
                </Btn>
                <button type="button" onClick={() => setSelectedForBc([])} className="text-xs text-gray-600 underline">
                  Effacer
                </button>
              </div>
            </div>
          )}

          {filteredQueue.length === 0 ? (
            <Empty text="Aucune demande d'achat dans cette vue." />
          ) : (
            <div className="flex flex-col gap-2.5">
              {filteredQueue.map((d) => {
                const dr = getDraft(d);
                const draftQte = parseFloat(dr.quantite.replace(',', '.'));
                const effQte = Number.isFinite(draftQte) && draftQte > 0 ? draftQte : d.quantite;
                const computedHt =
                  dr.prix_unitaire.trim() !== '' && Number.isFinite(parseFloat(dr.prix_unitaire.replace(',', '.')))
                    ? parseFloat(dr.prix_unitaire.replace(',', '.')) * effQte
                    : getEffectiveMontant(d);
                const checked = selectedForBc.includes(d.id);

                return (
                  <Card key={d.id} className="flex flex-col gap-2.5 p-3.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        {canManageFinance && (d.statut === 'demandee' || d.statut === 'acceptee' || d.statut === 'reportee') && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedForBc((p) => (checked ? p.filter((x) => x !== d.id) : [...p, d.id]))
                            }
                            className="mt-1 h-4 w-4 accent-brand"
                            aria-label={`Sélectionner ${d.article} pour BC groupé`}
                          />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                              {SERVICE_ACHAT_LABELS[d.service] ?? d.service}
                            </span>
                            <span className="rounded border border-gray-300 bg-surface px-2 py-0.5 text-[11px] font-bold text-ink">
                              {STATUT_ACHAT_LABELS[d.statut]}
                            </span>
                            {d.urgence === 'urgente' && (
                              <span className="rounded bg-brand px-2 py-0.5 text-[10px] font-extrabold text-white">
                                🔥 URGENT
                              </span>
                            )}
                            {d.bon_commande_ref && (
                              <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-950">
                                🧾 {d.bon_commande_ref}
                              </span>
                            )}
                          </div>
                          <h3 className="mt-1 font-serif text-sm font-bold text-ink">
                            {d.article} — <span className="text-brand">{effQte} {d.unite}</span>
                            {d.quantite_initiale != null && d.quantite_initiale !== effQte && (
                              <span className="ml-1.5 font-sans text-[11px] font-semibold text-gray-500">
                                (demandée : {d.quantite_initiale})
                              </span>
                            )}
                          </h3>
                          <div className="text-[11px] text-gray-500">
                            Demandé par <strong className="text-ink">{d.demandeur_nom || '—'}</strong> le {formatDateTime(d.created_at)}
                            {d.commentaire && ` · 💬 ${d.commentaire}`}
                          </div>
                          {d.statut === 'reportee' && (
                            <div className="mt-1 rounded bg-purple-50 px-2 py-0.5 text-[11px] font-semibold text-purple-900">
                              ⏭ Reportée{d.date_report ? ` au ${formatDate(d.date_report)}` : ''}
                              {d.motif_report ? ` — ${d.motif_report}` : ''}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] uppercase text-gray-400">Montant HT</div>
                        <div className="font-mono text-sm font-extrabold text-ink">{formatTnd(computedHt)}</div>
                      </div>
                    </div>

                    {/* Champs financiers éditables (dont ajustement de quantité avant Bon d'achat) */}
                    {canManageFinance && (
                      <div className="grid gap-2 rounded-lg border border-gray-200 bg-surface/50 p-2.5 sm:grid-cols-5">
                        <div>
                          <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Qté validée ({d.unite})</label>
                          <Input
                            type="number"
                            step="any"
                            min={0.1}
                            value={dr.quantite}
                            onChange={(e) => setDraftField(d.id, 'quantite', e.target.value)}
                            className="!min-h-[34px] w-full bg-white text-xs font-extrabold text-brand"
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Fournisseur</label>
                          <Input
                            value={dr.fournisseur}
                            onChange={(e) => setDraftField(d.id, 'fournisseur', e.target.value)}
                            placeholder="Nom fournisseur…"
                            className="!min-h-[34px] w-full bg-white text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[10px] font-bold text-gray-500">PU HT (TND)</label>
                          <Input
                            type="number"
                            step="0.001"
                            min={0}
                            value={dr.prix_unitaire}
                            onChange={(e) => setDraftField(d.id, 'prix_unitaire', e.target.value)}
                            placeholder="0.000"
                            className="!min-h-[34px] w-full bg-white text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Montant réel HT (TND)</label>
                          <Input
                            type="number"
                            step="0.001"
                            min={0}
                            value={dr.montant_reel}
                            onChange={(e) => setDraftField(d.id, 'montant_reel', e.target.value)}
                            placeholder={computedHt > 0 ? computedHt.toFixed(3) : '0.000'}
                            className="!min-h-[34px] w-full bg-white text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Note Finance</label>
                          <Input
                            value={dr.notes_finance}
                            onChange={(e) => setDraftField(d.id, 'notes_finance', e.target.value)}
                            placeholder="Remise, délai, devis…"
                            className="!min-h-[34px] w-full bg-white text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {/* Actions Finance */}
                    {canManageFinance && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Btn
                          type="button"
                          variant="ghost"
                          disabled={saveFinanceRow.isPending}
                          onClick={() => saveFinanceRow.mutate({ demande: d, action: 'save' })}
                          className="!min-h-[34px] text-xs"
                        >
                          💾 Enregistrer qté &amp; prix
                        </Btn>
                        {(d.statut === 'demandee' || d.statut === 'reportee') && (
                          <>
                            <Btn
                              type="button"
                              variant="green"
                              disabled={saveFinanceRow.isPending}
                              onClick={() => saveFinanceRow.mutate({ demande: d, action: 'approve' })}
                              className="!min-h-[34px] text-xs font-bold"
                            >
                              ✔ Approuver
                            </Btn>
                            <Btn
                              type="button"
                              variant="ghost"
                              disabled={saveFinanceRow.isPending}
                              onClick={() => {
                                setReportId(reportId === d.id ? null : d.id);
                                setReportDate(d.date_report || shiftDate(todayDateStr(), 7));
                                setReportMotif(d.motif_report || '');
                                setRefusId(null);
                              }}
                              className="!min-h-[34px] border-purple-300 text-xs font-bold text-purple-900"
                            >
                              ⏭ Reporter
                            </Btn>
                            <Btn
                              type="button"
                              variant="ghost"
                              disabled={saveFinanceRow.isPending}
                              onClick={() => {
                                setRefusId(refusId === d.id ? null : d.id);
                                setRefusMotif('');
                                setReportId(null);
                              }}
                              className="!min-h-[34px] border-red-300 text-xs text-brand"
                            >
                              ✕ Refuser
                            </Btn>
                          </>
                        )}
                        {(d.statut === 'demandee' || d.statut === 'acceptee' || d.statut === 'reportee') && (
                          <Btn
                            type="button"
                            variant="orange"
                            disabled={saveFinanceRow.isPending}
                            onClick={() => saveFinanceRow.mutate({ demande: d, action: 'emit_bc' })}
                            className="!min-h-[34px] text-xs font-bold"
                          >
                            🧾 Sortir Bon d&apos;achat PDF
                          </Btn>
                        )}
                        {d.bon_commande_ref && (
                          <Btn
                            type="button"
                            variant="ghost"
                            onClick={() =>
                              generateBonCommandeAchatPdf({
                                bcRef: d.bon_commande_ref!,
                                fournisseur: dr.fournisseur || d.fournisseur || 'Fournisseur',
                                dateIso: (d.bon_commande_at || todayDateStr()).slice(0, 10),
                                demandes: [d],
                                notes: dr.notes_finance || d.notes_finance,
                              })
                            }
                            className="!min-h-[34px] border-emerald-300 text-xs font-bold text-emerald-900"
                          >
                            📄 Télécharger Bon d&apos;achat PDF
                          </Btn>
                        )}
                      </div>
                    )}

                    {reportId === d.id && (
                      <div className="flex flex-wrap items-center gap-2 rounded border border-purple-200 bg-purple-50/60 p-2">
                        <Input
                          type="date"
                          value={reportDate}
                          onChange={(e) => setReportDate(e.target.value)}
                          className="!min-h-[34px] w-40 bg-white text-xs font-bold"
                        />
                        <Input
                          value={reportMotif}
                          onChange={(e) => setReportMotif(e.target.value)}
                          placeholder="Motif du report (ex: budget mois prochain, stock encore suffisant…)"
                          className="!min-h-[34px] flex-1 bg-white text-xs"
                        />
                        <Btn
                          type="button"
                          disabled={!reportDate || saveFinanceRow.isPending}
                          onClick={() =>
                            saveFinanceRow.mutate({
                              demande: d,
                              action: 'report',
                              dateReport: reportDate,
                              motifReport: reportMotif,
                            })
                          }
                          className="!min-h-[34px] text-xs"
                        >
                          Confirmer report
                        </Btn>
                      </div>
                    )}

                    {refusId === d.id && (
                      <div className="flex flex-wrap items-center gap-2 rounded border border-red-200 bg-red-50/60 p-2">
                        <Input
                          value={refusMotif}
                          onChange={(e) => setRefusMotif(e.target.value)}
                          placeholder="Motif du refus Finance (obligatoire)…"
                          className="!min-h-[34px] flex-1 bg-white text-xs"
                        />
                        <Btn
                          type="button"
                          disabled={!refusMotif.trim() || saveFinanceRow.isPending}
                          onClick={() => saveFinanceRow.mutate({ demande: d, action: 'refuse', motifRefus: refusMotif })}
                          className="!min-h-[34px] text-xs"
                        >
                          Confirmer refus
                        </Btn>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : tab === 'tresorerie' ? (
        <div className="flex flex-col gap-4">
          {/* Synthèse encours par fournisseur */}
          <Card className="p-3.5">
            <h2 className="mb-2 font-serif text-sm font-bold text-ink">🏦 Encours par fournisseur</h2>
            {fournisseursSummary.length === 0 ? (
              <p className="text-xs text-gray-500">Aucun bon de commande émis pour le moment.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-gray-200 text-[11px] uppercase text-gray-500">
                      <th className="py-1.5 pr-2">Fournisseur</th>
                      <th className="py-1.5 px-2 text-right">Achats</th>
                      <th className="py-1.5 px-2 text-right">Total HT</th>
                      <th className="py-1.5 px-2 text-right">Payé</th>
                      <th className="py-1.5 pl-2 text-right">Reste à payer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {fournisseursSummary.map((f) => (
                      <tr key={f.fournisseur}>
                        <td className="py-2 pr-2 font-bold text-ink">{f.fournisseur}</td>
                        <td className="py-2 px-2 text-right">{f.nb}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatTnd(f.total)}</td>
                        <td className="py-2 px-2 text-right font-mono text-emerald-800">{formatTnd(f.paye)}</td>
                        <td className="py-2 pl-2 text-right font-mono font-bold text-brand">{formatTnd(f.reste)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Détail factures & règlements */}
          {tresorerieRows.length === 0 ? (
            <Empty text="Aucun achat commandé ou reçu à régler." />
          ) : (
            <div className="flex flex-col gap-2.5">
              {tresorerieRows.map((d) => {
                const dr = getDraft(d);
                return (
                  <Card key={d.id} className="flex flex-col gap-2.5 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {d.bon_commande_ref && (
                            <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                              {d.bon_commande_ref}
                            </span>
                          )}
                          <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${PAIEMENT_BADGE[d.statut_paiement ?? 'non_paye']}`}>
                            {PAIEMENT_LABELS[d.statut_paiement ?? 'non_paye']}
                          </span>
                          <span className="font-bold text-ink">{d.fournisseur || 'Fournisseur non défini'}</span>
                        </div>
                        <div className="mt-1 font-semibold text-gray-800">
                          {d.article} ({d.quantite} {d.unite}) · {SERVICE_ACHAT_LABELS[d.service]}
                        </div>
                      </div>
                      <span className="font-mono text-sm font-extrabold text-ink">{formatTnd(getEffectiveMontant(d))}</span>
                    </div>

                    {canManageFinance && (
                      <div className="grid gap-2 sm:grid-cols-5">
                        <Select
                          value={dr.statut_paiement}
                          onChange={(e) => setDraftField(d.id, 'statut_paiement', e.target.value)}
                          className="!min-h-[34px] text-xs"
                        >
                          <option value="non_paye">Non payé</option>
                          <option value="partiel">Paiement partiel</option>
                          <option value="paye">Payé ✔</option>
                        </Select>
                        <Input
                          value={dr.facture_ref}
                          onChange={(e) => setDraftField(d.id, 'facture_ref', e.target.value)}
                          placeholder="N° Facture fournisseur"
                          className="!min-h-[34px] text-xs"
                        />
                        <Select
                          value={dr.mode_paiement}
                          onChange={(e) => setDraftField(d.id, 'mode_paiement', e.target.value)}
                          className="!min-h-[34px] text-xs"
                        >
                          <option value="">Mode règlement…</option>
                          {MODES_PAIEMENT.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </Select>
                        <Input
                          type="date"
                          value={dr.date_paiement}
                          onChange={(e) => setDraftField(d.id, 'date_paiement', e.target.value)}
                          className="!min-h-[34px] text-xs"
                        />
                        <Btn
                          type="button"
                          variant="green"
                          disabled={saveFinanceRow.isPending}
                          onClick={() => saveFinanceRow.mutate({ demande: d, action: 'save_payment' })}
                          className="!min-h-[34px] text-xs font-bold"
                        >
                          💾 Enregistrer
                        </Btn>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* ONGLET 3 : BUDGETS PAR SERVICE */
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-sm font-bold text-ink">📈 Budgets mensuels par service ({mois})</h2>
              <p className="text-[11px] text-gray-500">
                Définissez une enveloppe mensuelle (HT en TND) par atelier pour piloter les dépenses et détecter les dépassements.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            {ALL_SERVICES.map((srv) => {
              const budgetVal = budgetByService.get(srv) ?? 0;
              const draftStr = budgetDrafts[srv] ?? (budgetVal > 0 ? String(budgetVal) : '');
              const spent = demandes
                .filter(
                  (d) =>
                    d.service === srv &&
                    (d.created_at || '').slice(0, 7) === mois &&
                    (d.statut === 'acceptee' || d.statut === 'commandee' || d.statut === 'recue'),
                )
                .reduce((s, d) => s + getEffectiveMontant(d), 0);
              const pct = budgetVal > 0 ? Math.round((spent / budgetVal) * 100) : 0;
              const barCls =
                pct > 95 ? 'bg-brand' : pct > 75 ? 'bg-amber-500' : 'bg-emerald-600';

              return (
                <div key={srv} className="flex flex-col gap-1.5 rounded-lg border border-gray-200 bg-surface/40 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-ink">{SERVICE_ACHAT_LABELS[srv]}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-gray-700">
                        Engagé : <strong className="text-ink">{formatTnd(spent)}</strong>
                      </span>
                      {budgetVal > 0 && (
                        <span className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${pct > 100 ? 'bg-red-100 text-brand' : 'bg-emerald-100 text-emerald-900'}`}>
                          {pct}% ({spent > budgetVal ? `Dépassement ${formatTnd(spent - budgetVal)}` : `Reste ${formatTnd(budgetVal - spent)}`})
                        </span>
                      )}
                      {canManageFinance && (
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            min={0}
                            step="10"
                            value={draftStr}
                            onChange={(e) => setBudgetDrafts((p) => ({ ...p, [srv]: e.target.value }))}
                            placeholder="Budget TND"
                            className="!min-h-[32px] w-28 bg-white text-xs font-mono"
                          />
                          <Btn
                            type="button"
                            variant="ghost"
                            disabled={saveBudget.isPending}
                            onClick={() =>
                              saveBudget.mutate({
                                service: srv,
                                amount: parseFloat((draftStr || '0').replace(',', '.')) || 0,
                              })
                            }
                            className="!min-h-[32px] px-2.5 text-xs"
                          >
                            ✔
                          </Btn>
                        </div>
                      )}
                    </div>
                  </div>
                  {budgetVal > 0 && (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
                      <div className={`h-full rounded-full transition-all ${barCls}`} style={{ width: `${Math.min(100, pct)}%` }} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
