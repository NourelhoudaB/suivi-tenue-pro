import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { SERVICE_ACHAT_LABELS, STATUT_ACHAT_LABELS } from '../lib/constants';
import { shiftDate, todayDateStr } from '../lib/planJour';
import { escapeCsvCell, formatDate, formatDateTime } from '../lib/format';
import { formatTnd, generateBonCommandeAchatPdf } from '../lib/bonCommandeAchatPdf';
import type {
  BudgetService,
  DemandeAchat,
  DemandeAchatPiece,
  FinanceAuditLog,
  Fournisseur,
  ServiceAchat,
  StatutPaiementAchat,
  TypePieceAchat,
} from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { FinanceBonsAchatTab } from '../components/finance/FinanceBonsAchatTab';
import { FinanceFournisseursTab } from '../components/finance/FinanceFournisseursTab';
import { FinanceAuditAndReportingTab } from '../components/finance/FinanceAuditAndReportingTab';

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

const PIECE_LABELS: Record<TypePieceAchat, string> = {
  devis: 'Devis',
  facture: 'Facture',
  bl: 'BL',
  autre: 'Pièce',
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
  const { session, profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const canManageFinance = hasAnyRole(['finance', 'admin']);

  const today = todayDateStr();
  const nextWeek = shiftDate(today, 7);
  const currentMonth = today.slice(0, 7);
  const [mois, setMois] = useState(currentMonth);
  const [tab, setTab] = useState<'validation' | 'bons' | 'tresorerie' | 'fournisseurs' | 'budgets' | 'reporting'>('validation');
  const [queueFilter, setQueueFilter] = useState<'a_valider' | 'reportee' | 'acceptee' | 'commandee_recue' | 'all'>('a_valider');
  const [search, setSearch] = useState('');
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [selectedForBc, setSelectedForBc] = useState<string[]>([]);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [uploadTypeByRow, setUploadTypeByRow] = useState<Record<string, TypePieceAchat>>({});
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        quantite?: string;
        fournisseur?: string;
        fournisseur_id?: string;
        prix_unitaire?: string;
        montant_reel?: string;
        notes_finance?: string;
        facture_ref?: string;
        statut_paiement?: StatutPaiementAchat;
        mode_paiement?: string;
        date_paiement?: string;
        date_echeance?: string;
      }
    >
  >({});
  const [refusId, setRefusId] = useState<string | null>(null);
  const [refusMotif, setRefusMotif] = useState('');
  const [reportId, setReportId] = useState<string | null>(null);
  const [reportDate, setReportDate] = useState(() => shiftDate(todayDateStr(), 7));
  const [reportMotif, setReportMotif] = useState('');
  const [budgetDrafts, setBudgetDrafts] = useState<Record<string, string>>({});

  // 1. Demandes d'achat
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

  // 2. Budgets mensuels
  const { data: budgets = [] } = useQuery({
    queryKey: ['budgets_services', mois],
    queryFn: async () => {
      const { data, error } = await supabase.from('budgets_services').select('*').eq('mois', mois);
      if (error) return [] as BudgetService[];
      return (data ?? []) as BudgetService[];
    },
  });

  // 3. Répertoire Fournisseurs
  const { data: fournisseurs = [] } = useQuery({
    queryKey: ['fournisseurs'],
    queryFn: async () => {
      const { data, error } = await supabase.from('fournisseurs').select('*').eq('actif', true).order('nom');
      if (error) return [] as Fournisseur[];
      return (data ?? []) as Fournisseur[];
    },
  });

  // 4. Pièces jointes (Devis / Factures / BL)
  const { data: pieces = [] } = useQuery({
    queryKey: ['demande_achat_pieces'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demande_achat_pieces')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) return [] as DemandeAchatPiece[];
      return (data ?? []) as DemandeAchatPiece[];
    },
  });

  // 5. Journal d'audit financier
  const { data: auditLogs = [] } = useQuery({
    queryKey: ['finance_audit_log'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('finance_audit_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return [] as FinanceAuditLog[];
      return (data ?? []) as FinanceAuditLog[];
    },
  });

  const budgetByService = useMemo(() => {
    const m = new Map<ServiceAchat, number>();
    for (const b of budgets) m.set(b.service, Number(b.budget_tnd) || 0);
    return m;
  }, [budgets]);

  // Engagé du mois par service (pour détecter un dépassement de budget avant validation)
  const spentMonthByService = useMemo(() => {
    const m = new Map<ServiceAchat, number>();
    for (const d of demandes) {
      if ((d.created_at || '').slice(0, 7) !== mois) continue;
      if (d.statut !== 'acceptee' && d.statut !== 'commandee' && d.statut !== 'recue') continue;
      m.set(d.service, (m.get(d.service) ?? 0) + getEffectiveMontant(d));
    }
    return m;
  }, [demandes, mois]);

  // Dernier prix unitaire payé par article (hors demande courante) pour détecter une hausse de prix
  const lastPriceByArticle = useMemo(() => {
    const map = new Map<string, { pu: number; fournisseur: string; date: string; id: string }>();
    for (const d of demandes) {
      if (d.prix_unitaire == null || Number(d.prix_unitaire) <= 0) continue;
      if (d.statut !== 'commandee' && d.statut !== 'recue' && d.statut !== 'acceptee') continue;
      const key = d.article.trim().toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          pu: Number(d.prix_unitaire),
          fournisseur: d.fournisseur || '',
          date: (d.created_at || '').slice(0, 10),
          id: d.id,
        });
      }
    }
    return map;
  }, [demandes]);

  const piecesByDemande = useMemo(() => {
    const map = new Map<string, DemandeAchatPiece[]>();
    for (const p of pieces) {
      if (!p.demande_id) continue;
      const list = map.get(p.demande_id) ?? [];
      list.push(p);
      map.set(p.demande_id, list);
    }
    return map;
  }, [pieces]);

  // Demandes reportées dont la date_report est atteinte ou dépassée
  const duePostponed = useMemo(
    () => demandes.filter((d) => d.statut === 'reportee' && d.date_report && d.date_report <= today),
    [demandes, today],
  );

  // Échéances de paiement en retard ou cette semaine
  const echeancesStats = useMemo(() => {
    const unpaid = demandes.filter(
      (d) => (d.statut === 'commandee' || d.statut === 'recue') && (d.statut_paiement ?? 'non_paye') !== 'paye' && d.date_echeance,
    );
    const overdue = unpaid.filter((d) => d.date_echeance! < today);
    const thisWeek = unpaid.filter((d) => d.date_echeance! >= today && d.date_echeance! <= nextWeek);
    return {
      overdue,
      thisWeek,
      overdueTotal: overdue.reduce((s, d) => s + getEffectiveMontant(d), 0),
      thisWeekTotal: thisWeek.reduce((s, d) => s + getEffectiveMontant(d), 0),
    };
  }, [demandes, today, nextWeek]);

  // Nombre de BC uniques
  const bcCount = useMemo(() => {
    const set = new Set<string>();
    for (const d of demandes) {
      if (d.bon_commande_ref) set.add(d.bon_commande_ref);
    }
    return set.size;
  }, [demandes]);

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

  async function logAudit(entry: {
    demandeId?: string | null;
    bcRef?: string;
    action: string;
    details: string;
    ancienne?: string;
    nouvelle?: string;
  }) {
    try {
      await supabase.from('finance_audit_log').insert({
        demande_id: entry.demandeId ?? null,
        bon_commande_ref: entry.bcRef ?? '',
        action: entry.action,
        details: entry.details,
        ancienne_valeur: entry.ancienne ?? '',
        nouvelle_valeur: entry.nouvelle ?? '',
        auteur_id: session?.user.id ?? null,
        auteur_nom: profile?.full_name || 'Finance',
      });
      qc.invalidateQueries({ queryKey: ['finance_audit_log'] });
    } catch {
      // non bloquant
    }
  }

  async function handleUploadPiece(opts: {
    demandeId: string | null;
    bcRef: string;
    typePiece: TypePieceAchat;
    file: File;
  }) {
    const key = opts.bcRef || opts.demandeId || 'doc';
    setUploadingKey(key);
    try {
      const safeName = opts.file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const path = `${todayDateStr()}/${Date.now()}-${safeName}`;
      const { error: upErr } = await supabase.storage.from('finance-docs').upload(path, opts.file, { upsert: false });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('finance-docs').getPublicUrl(path);
      const { error: insErr } = await supabase.from('demande_achat_pieces').insert({
        demande_id: opts.demandeId,
        bon_commande_ref: opts.bcRef,
        type_piece: opts.typePiece,
        nom_fichier: opts.file.name,
        url: pub.publicUrl,
        uploaded_by: session?.user.id ?? null,
        uploaded_by_nom: profile?.full_name || 'Finance',
      });
      if (insErr) throw insErr;
      await logAudit({
        demandeId: opts.demandeId,
        bcRef: opts.bcRef,
        action: 'save',
        details: `Pièce jointe ajoutée (${PIECE_LABELS[opts.typePiece]}) : ${opts.file.name}`,
      });
      qc.invalidateQueries({ queryKey: ['demande_achat_pieces'] });
      toast(`📎 ${PIECE_LABELS[opts.typePiece]} joint avec succès ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur téléversement pièce', 'err');
    } finally {
      setUploadingKey(null);
    }
  }

  function getDraft(d: DemandeAchat) {
    const dr = drafts[d.id] ?? {};
    return {
      quantite: dr.quantite ?? String(d.quantite),
      fournisseur: dr.fournisseur ?? d.fournisseur ?? '',
      fournisseur_id: dr.fournisseur_id ?? d.fournisseur_id ?? '',
      prix_unitaire: dr.prix_unitaire ?? (d.prix_unitaire != null ? String(d.prix_unitaire) : ''),
      montant_reel: dr.montant_reel ?? (d.montant_reel != null ? String(d.montant_reel) : ''),
      notes_finance: dr.notes_finance ?? d.notes_finance ?? '',
      facture_ref: dr.facture_ref ?? d.facture_ref ?? '',
      statut_paiement: dr.statut_paiement ?? d.statut_paiement ?? 'non_paye',
      mode_paiement: dr.mode_paiement ?? d.mode_paiement ?? '',
      date_paiement: dr.date_paiement ?? d.date_paiement ?? '',
      date_echeance: dr.date_echeance ?? d.date_echeance ?? '',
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
      action: 'save' | 'approve' | 'refuse' | 'report' | 'restore_pending' | 'emit_bc' | 'save_payment';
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

      // Alerte dépassement de budget avant approbation (sans bloquer si Finance confirme)
      if (opts.action === 'approve' || opts.action === 'emit_bc') {
        const srvBudget = budgetByService.get(d.service) ?? 0;
        const projectedCost = mReel && mReel > 0 ? mReel : mEstime ?? 0;
        if (srvBudget > 0 && projectedCost > 0) {
          const already = spentMonthByService.get(d.service) ?? 0;
          const nextTotal = already + (d.statut === 'demandee' || d.statut === 'reportee' ? projectedCost : 0);
          if (nextTotal > srvBudget) {
            const ok = window.confirm(
              `⚠ Alerte dépassement de budget (${SERVICE_ACHAT_LABELS[d.service]})\n\n` +
                `Budget mensuel : ${formatTnd(srvBudget)}\n` +
                `Déjà engagé : ${formatTnd(already)}\n` +
                `Nouveau total : ${formatTnd(nextTotal)} (+${formatTnd(nextTotal - srvBudget)} de dépassement)\n\n` +
                `Voulez-vous quand même autoriser cette dépense ?`,
            );
            if (!ok) throw new Error('Validation annulée (dépassement budget)');
          }
        }
      }

      const patch: Record<string, unknown> = {
        quantite: finalQte,
        ...(finalQte !== d.quantite && d.quantite_initiale == null ? { quantite_initiale: d.quantite } : {}),
        fournisseur: dr.fournisseur.trim(),
        fournisseur_id: dr.fournisseur_id || null,
        prix_unitaire: pu != null && Number.isFinite(pu) ? pu : null,
        montant_estime: mEstime,
        montant_reel: mReel != null && Number.isFinite(mReel) ? mReel : null,
        notes_finance: dr.notes_finance.trim(),
        date_echeance: dr.date_echeance || null,
        updated_at: nowIso,
      };

      if (opts.action === 'approve') {
        patch.statut = 'acceptee';
        patch.decide_by = session?.user.id ?? null;
        patch.decide_at = nowIso;
        patch.finance_validated_by = session?.user.id ?? null;
        patch.finance_validated_at = nowIso;
      } else if (opts.action === 'restore_pending') {
        patch.statut = 'demandee';
        patch.date_report = null;
        patch.motif_report = '';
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
        await logAudit({
          demandeId: d.id,
          bcRef,
          action: 'emit_bc',
          details: `${d.article} (${finalQte} ${d.unite}) — ${dr.fournisseur.trim() || 'Fournisseur'}`,
          ancienne: STATUT_ACHAT_LABELS[d.statut],
          nouvelle: `Commandée · ${bcRef} (${formatTnd(mEstime ?? 0)})`,
        });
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

      // Journal d'audit financier
      if (opts.action === 'approve') {
        await logAudit({
          demandeId: d.id,
          action: 'approve',
          details: `${d.article} (${finalQte} ${d.unite})`,
          ancienne: `${STATUT_ACHAT_LABELS[d.statut]} · Qté ${d.quantite}`,
          nouvelle: `Approuvée · Qté ${finalQte} (${formatTnd(mEstime ?? 0)})`,
        });
        return 'Demande approuvée par Finance ✔';
      }
      if (opts.action === 'restore_pending') {
        await logAudit({
          demandeId: d.id,
          action: 'save',
          details: `Demande reportée remise en validation : ${d.article}`,
          ancienne: 'Reportée',
          nouvelle: 'Demandée',
        });
        return 'Demande remise en file de validation ✔';
      }
      if (opts.action === 'refuse') {
        await logAudit({
          demandeId: d.id,
          action: 'refuse',
          details: `${d.article} — Motif : ${opts.motifRefus?.trim()}`,
          ancienne: STATUT_ACHAT_LABELS[d.statut],
          nouvelle: 'Refusée',
        });
        return 'Demande refusée';
      }
      if (opts.action === 'report') {
        await logAudit({
          demandeId: d.id,
          action: 'report',
          details: `${d.article} — ${opts.motifReport?.trim() || 'Report Finance'}`,
          ancienne: STATUT_ACHAT_LABELS[d.statut],
          nouvelle: `Reportée au ${formatDate(opts.dateReport!)}`,
        });
        return `Demande reportée au ${formatDate(opts.dateReport!)} ⏭`;
      }
      if (opts.action === 'save_payment') {
        await logAudit({
          demandeId: d.id,
          bcRef: d.bon_commande_ref || '',
          action: 'save_payment',
          details: `${d.article} · Facture ${dr.facture_ref.trim() || '—'} · ${dr.mode_paiement || '—'}`,
          ancienne: PAIEMENT_LABELS[d.statut_paiement ?? 'non_paye'],
          nouvelle: `${PAIEMENT_LABELS[dr.statut_paiement]}${dr.date_echeance ? ` (éch. ${formatDate(dr.date_echeance)})` : ''}`,
        });
        return 'Suivi paiement & échéance enregistré ✔';
      }
      await logAudit({
        demandeId: d.id,
        bcRef: d.bon_commande_ref || '',
        action: 'save',
        details: `Ajustement ${d.article}`,
        ancienne: `Qté ${d.quantite} · PU ${d.prix_unitaire ?? '—'}`,
        nouvelle: `Qté ${finalQte} · PU ${pu ?? '—'} · ${dr.fournisseur.trim() || '—'}`,
      });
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
          fournisseur_id: dr.fournisseur_id || d.fournisseur_id || null,
          prix_unitaire: pu ?? null,
          montant_estime: mEst ?? null,
          date_echeance: dr.date_echeance || d.date_echeance || null,
          updated_at: nowIso,
        };
        const { error } = await supabase.from('demandes_achat').update(patch).eq('id', d.id);
        if (error) throw error;
        enrichedRows.push({ ...d, ...patch });
      }
      await logAudit({
        bcRef,
        action: 'emit_bc',
        details: `BC groupé (${rows.length} articles) — ${firstFourn}`,
        nouvelle: formatTnd(enrichedRows.reduce((s, r) => s + getEffectiveMontant(r), 0)),
      });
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
      const prev = budgetByService.get(service) ?? 0;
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
      await logAudit({
        action: 'budget',
        details: `Budget ${SERVICE_ACHAT_LABELS[service]} (${mois})`,
        ancienne: formatTnd(prev),
        nouvelle: formatTnd(Math.max(0, amount)),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budgets_services', mois] });
      toast('Budget mensuel mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  function exportCsvComptable(scope: 'month' | 'all' = 'month') {
    const sourceRows =
      scope === 'month' ? demandes.filter((d) => (d.created_at || '').slice(0, 7) === mois) : demandes;
    const headers = [
      'Date',
      'N° BC',
      'N° Facture',
      'Fournisseur',
      'Service',
      'Article',
      'Quantité',
      'Unité',
      'PU HT (TND)',
      'Montant HT (TND)',
      'Statut achat',
      'Statut paiement',
      'Mode paiement',
      'Date échéance',
      'Date paiement',
      'Demandeur',
    ];
    const lines = [headers.map(escapeCsvCell).join(';')];
    for (const d of sourceRows) {
      lines.push(
        [
          (d.created_at || '').slice(0, 10),
          d.bon_commande_ref || '',
          d.facture_ref || '',
          d.fournisseur || '',
          SERVICE_ACHAT_LABELS[d.service] ?? d.service,
          d.article,
          String(d.quantite),
          d.unite,
          d.prix_unitaire != null ? Number(d.prix_unitaire).toFixed(3) : '',
          getEffectiveMontant(d).toFixed(3),
          STATUT_ACHAT_LABELS[d.statut],
          PAIEMENT_LABELS[d.statut_paiement ?? 'non_paye'],
          d.mode_paiement || '',
          d.date_echeance || '',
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
    a.download = `tenue-pro-achats-finance-${scope === 'month' ? mois : 'complet'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Export CSV comptable (${sourceRows.length} lignes) téléchargé ✔`, 'ok');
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
    () =>
      demandes
        .filter((d) => d.statut === 'commandee' || d.statut === 'recue')
        .sort((a, b) => {
          const aPaid = a.statut_paiement === 'paye' ? 1 : 0;
          const bPaid = b.statut_paiement === 'paye' ? 1 : 0;
          if (aPaid !== bPaid) return aPaid - bPaid;
          if (a.date_echeance && b.date_echeance) return a.date_echeance.localeCompare(b.date_echeance);
          if (a.date_echeance) return -1;
          if (b.date_echeance) return 1;
          return (b.created_at || '').localeCompare(a.created_at || '');
        }),
    [demandes],
  );

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>Direction Financière &amp; Achats</PageTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="month"
            value={mois}
            onChange={(e) => setMois(e.target.value)}
            aria-label="Mois d'analyse financière"
            className="!min-h-[36px] text-xs font-bold"
          />
          <Btn type="button" variant="ghost" onClick={() => exportCsvComptable('month')} className="!min-h-[36px] text-xs font-bold">
            📊 Export CSV ({mois})
          </Btn>
        </div>
      </div>

      {/* Bannière Rappel automatique des demandes reportées échues */}
      {duePostponed.length > 0 && canManageFinance && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-purple-300 bg-purple-50 px-3.5 py-2.5 text-xs">
          <div className="font-semibold text-purple-950">
            ⏭ <strong>{duePostponed.length} demande(s) reportée(s)</strong> ont atteint leur date de révision :{' '}
            {duePostponed
              .slice(0, 3)
              .map((d) => `${d.article} (${formatDate(d.date_report!)})`)
              .join(' · ')}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setTab('validation');
                setQueueFilter('reportee');
              }}
              className="rounded-lg border border-purple-300 bg-white px-2.5 py-1 text-[11px] font-bold text-purple-900 hover:bg-purple-100"
            >
              Voir les reportées
            </button>
            <Btn
              type="button"
              variant="orange"
              disabled={saveFinanceRow.isPending}
              onClick={async () => {
                for (const item of duePostponed) {
                  await saveFinanceRow.mutateAsync({ demande: item, action: 'restore_pending' });
                }
              }}
              className="!min-h-[30px] px-2.5 text-[11px] font-bold"
            >
              ↩ Remettre en validation ({duePostponed.length})
            </Btn>
          </div>
        </div>
      )}

      {/* Bannière Alertes d'échéance paiement */}
      {(echeancesStats.overdue.length > 0 || echeancesStats.thisWeek.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {echeancesStats.overdue.length > 0 && (
              <span className="font-bold text-brand">
                🚨 {echeancesStats.overdue.length} échéance(s) en retard ({formatTnd(echeancesStats.overdueTotal)})
              </span>
            )}
            {echeancesStats.thisWeek.length > 0 && (
              <span className="font-semibold text-amber-900">
                ⏰ {echeancesStats.thisWeek.length} à payer cette semaine ({formatTnd(echeancesStats.thisWeekTotal)})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setTab('tresorerie')}
            className="rounded-lg border border-red-300 bg-white px-2.5 py-1 text-[11px] font-bold text-brand hover:bg-brand hover:text-white"
          >
            Ouvrir l&apos;échéancier →
          </button>
        </div>
      )}

      {/* Tableau de bord KPI CFO */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Card className="flex flex-col justify-between border-l-4 border-l-amber-500 p-2.5">
          <span className="text-[10px] font-bold uppercase text-gray-500">À valider</span>
          <span className="mt-0.5 text-xl font-extrabold text-ink">{kpis.pendingCount}</span>
          <span className="text-[11px] font-semibold text-amber-800">
            {kpis.pendingUrgent > 0 ? `🔥 ${kpis.pendingUrgent} urgente(s)` : formatTnd(kpis.pendingMontant)}
          </span>
        </Card>
        <Card className="flex flex-col justify-between border-l-4 border-l-blue-600 p-2.5">
          <span className="text-[10px] font-bold uppercase text-gray-500">Engagé ({mois})</span>
          <span className="mt-0.5 text-lg font-extrabold text-blue-950">{formatTnd(kpis.engagedMonth)}</span>
          <span className="text-[11px] text-gray-500">Approbation : {kpis.tauxApprobation}%</span>
        </Card>
        <Card className={`flex flex-col justify-between border-l-4 p-2.5 ${kpis.budgetPct > 100 ? 'border-l-brand bg-red-50/40' : 'border-l-indigo-600'}`}>
          <span className="text-[10px] font-bold uppercase text-gray-500">Budget mensuel</span>
          <span className="mt-0.5 text-lg font-extrabold text-ink">
            {kpis.totalBudgetMonth > 0 ? `${kpis.budgetPct}%` : 'Non défini'}
          </span>
          <span className="text-[11px] text-gray-600">{formatTnd(kpis.totalBudgetMonth)}</span>
        </Card>
        <Card className="flex flex-col justify-between border-l-4 border-l-brand p-2.5">
          <span className="text-[10px] font-bold uppercase text-gray-500">À décaisser</span>
          <span className="mt-0.5 text-lg font-extrabold text-brand">{formatTnd(kpis.aPayerMontant)}</span>
          <span className="text-[11px] text-gray-500">{kpis.aPayerCount} facture(s) en attente</span>
        </Card>
        <Card className="col-span-2 flex flex-col justify-between border-l-4 border-l-emerald-600 p-2.5 sm:col-span-1">
          <span className="text-[10px] font-bold uppercase text-gray-500">Payé ({mois})</span>
          <span className="mt-0.5 text-lg font-extrabold text-emerald-900">{formatTnd(kpis.payeMonth)}</span>
          <span className="text-[11px] text-emerald-700">Règlements clôturés</span>
        </Card>
      </div>

      {/* Onglets Finance organisés */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-gray-200 bg-gray-100/80 p-1">
        {([
          ['validation', `🧾 Validation (${kpis.pendingCount})`],
          ['bons', `📑 Bons d'achat (${bcCount})`],
          ['tresorerie', `💳 Trésorerie (${kpis.aPayerCount})`],
          ['fournisseurs', `🏢 Fournisseurs (${fournisseurs.length})`],
          ['budgets', '📈 Budgets'],
          ['reporting', '📊 Reporting & Audit'],
        ] as const).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition-all ${
              tab === k ? 'bg-ink text-white shadow-sm' : 'text-gray-700 hover:bg-white hover:text-ink'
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
                ['commandee_recue', 'BA émis / Reçues'],
                ['all', 'Toutes'],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setQueueFilter(k)}
                  className={`min-h-[32px] rounded-full border px-3 text-xs font-semibold ${
                    queueFilter === k ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink hover:border-gray-400'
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
            /* Vue tableau compacte avec tiroir de détail au clic */
            <Card className="overflow-hidden p-0 text-xs">
              <div className="divide-y divide-gray-100">
                {filteredQueue.map((d) => {
                  const dr = getDraft(d);
                  const draftQte = parseFloat(dr.quantite.replace(',', '.'));
                  const effQte = Number.isFinite(draftQte) && draftQte > 0 ? draftQte : d.quantite;
                  const draftPu = dr.prix_unitaire.trim() !== '' ? parseFloat(dr.prix_unitaire.replace(',', '.')) : null;
                  const computedHt =
                    draftPu != null && Number.isFinite(draftPu) ? draftPu * effQte : getEffectiveMontant(d);
                  const checked = selectedForBc.includes(d.id);
                  const isOpen = openRowId === d.id || refusId === d.id || reportId === d.id;

                  // Dernier prix payé pour cet article
                  const lastPrice = lastPriceByArticle.get(d.article.trim().toLowerCase());
                  const hasPriorPrice = lastPrice && lastPrice.id !== d.id;
                  const priceDiffPct =
                    hasPriorPrice && draftPu != null && Number.isFinite(draftPu) && lastPrice.pu > 0
                      ? Math.round(((draftPu - lastPrice.pu) / lastPrice.pu) * 100)
                      : null;

                  // Alerte dépassement budget service
                  const srvBudget = budgetByService.get(d.service) ?? 0;
                  const srvSpent = spentMonthByService.get(d.service) ?? 0;
                  const wouldExceedBudget =
                    srvBudget > 0 &&
                    computedHt > 0 &&
                    (d.statut === 'demandee' || d.statut === 'reportee') &&
                    srvSpent + computedHt > srvBudget;

                  const rowPieces = piecesByDemande.get(d.id) ?? [];

                  return (
                    <div key={d.id} className={isOpen ? 'bg-slate-50/70' : 'hover:bg-gray-50/70'}>
                      {/* Ligne compacte cliquable */}
                      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                        {canManageFinance && (d.statut === 'demandee' || d.statut === 'acceptee' || d.statut === 'reportee') && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedForBc((p) => (checked ? p.filter((x) => x !== d.id) : [...p, d.id]))
                            }
                            className="h-4 w-4 shrink-0 accent-brand"
                            aria-label={`Sélectionner ${d.article} pour BC groupé`}
                          />
                        )}

                        <button
                          type="button"
                          onClick={() => setOpenRowId(isOpen ? null : d.id)}
                          className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 text-left"
                        >
                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold text-gray-400">{isOpen ? '▾' : '▸'}</span>
                            <span className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold text-white">
                              {SERVICE_ACHAT_LABELS[d.service] ?? d.service}
                            </span>
                            <span className="font-serif text-sm font-bold text-ink">{d.article}</span>
                            <span className="font-bold text-brand">
                              {effQte} {d.unite}
                            </span>
                            {d.urgence === 'urgente' && (
                              <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                                🔥 URGENT
                              </span>
                            )}
                            <span className="rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-gray-700">
                              {STATUT_ACHAT_LABELS[d.statut]}
                            </span>
                            {d.bon_commande_ref && (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-950">
                                {d.bon_commande_ref}
                              </span>
                            )}
                            {d.fournisseur && (
                              <span className="text-[11px] text-gray-500">· {d.fournisseur}</span>
                            )}
                            {wouldExceedBudget && (
                              <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-brand">
                                ⚠ Dépassement budget
                              </span>
                            )}
                            {rowPieces.length > 0 && (
                              <span className="text-[10px] font-semibold text-indigo-700">📎 {rowPieces.length}</span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-3">
                            <span className="hidden text-[11px] text-gray-400 sm:inline">
                              {d.demandeur_nom || '—'} · {(d.created_at || '').slice(5, 10)}
                            </span>
                            <span className="font-mono text-xs font-extrabold text-ink">{formatTnd(computedHt)}</span>
                          </div>
                        </button>

                        {/* Raccourci rapide sur la ligne */}
                        {canManageFinance && !isOpen && (d.statut === 'demandee' || d.statut === 'reportee') && (
                          <Btn
                            type="button"
                            variant="green"
                            disabled={saveFinanceRow.isPending}
                            onClick={() => saveFinanceRow.mutate({ demande: d, action: 'approve' })}
                            className="!min-h-[28px] px-2.5 text-[11px] font-bold"
                          >
                            ✔
                          </Btn>
                        )}
                      </div>

                      {/* Tiroir de détail complet */}
                      {isOpen && (
                        <div className="flex flex-col gap-2.5 border-t border-gray-200 bg-white px-3.5 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-600">
                            <div>
                              Demandé par <strong className="text-ink">{d.demandeur_nom || '—'}</strong> le{' '}
                              {formatDateTime(d.created_at)}
                              {d.quantite_initiale != null && d.quantite_initiale !== effQte && (
                                <span className="ml-2 text-gray-500">(Qté initiale : {d.quantite_initiale})</span>
                              )}
                              {d.commentaire && <span className="ml-2 font-medium text-ink">· 💬 {d.commentaire}</span>}
                            </div>
                            {hasPriorPrice && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  priceDiffPct != null && priceDiffPct > 5
                                    ? 'bg-red-100 text-brand'
                                    : 'bg-blue-50 text-blue-900'
                                }`}
                              >
                                💡 Dernier PU : {formatTnd(lastPrice.pu)}
                                {lastPrice.fournisseur ? ` (${lastPrice.fournisseur})` : ''}
                                {priceDiffPct != null && priceDiffPct !== 0
                                  ? ` · ${priceDiffPct > 0 ? `+${priceDiffPct}% ⚠` : `${priceDiffPct}%`}`
                                  : ''}
                              </span>
                            )}
                          </div>

                          {d.statut === 'reportee' && (
                            <div className="rounded bg-purple-50 px-2.5 py-1 text-[11px] font-semibold text-purple-900">
                              ⏭ Reportée{d.date_report ? ` au ${formatDate(d.date_report)}` : ''}
                              {d.motif_report ? ` — ${d.motif_report}` : ''}
                            </div>
                          )}

                          {wouldExceedBudget && (
                            <div className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-bold text-brand">
                              ⚠ Attention : cette demande ({formatTnd(computedHt)}) fera dépasser le budget mensuel{' '}
                              {SERVICE_ACHAT_LABELS[d.service]} ({formatTnd(srvSpent)} / {formatTnd(srvBudget)}).
                            </div>
                          )}

                          {canManageFinance && (
                            <div className="grid gap-2 rounded-lg border border-gray-200 bg-surface/50 p-2.5 sm:grid-cols-6">
                              <div>
                                <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Qté ({d.unite})</label>
                                <Input
                                  type="number"
                                  step="any"
                                  min={0.1}
                                  value={dr.quantite}
                                  onChange={(e) => setDraftField(d.id, 'quantite', e.target.value)}
                                  className="!min-h-[34px] w-full bg-white text-xs font-extrabold text-brand"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Fournisseur</label>
                                <div className="flex gap-1">
                                  {fournisseurs.length > 0 && (
                                    <select
                                      value={dr.fournisseur_id}
                                      onChange={(e) => {
                                        const fid = e.target.value;
                                        const f = fournisseurs.find((x) => x.id === fid);
                                        setDraftField(d.id, 'fournisseur_id', fid);
                                        if (f) setDraftField(d.id, 'fournisseur', f.nom);
                                      }}
                                      aria-label="Choisir fournisseur du répertoire"
                                      className="min-h-[34px] max-w-[120px] rounded border border-gray-300 bg-white px-1.5 text-[11px] font-semibold"
                                    >
                                      <option value="">Répertoire…</option>
                                      {fournisseurs.map((f) => (
                                        <option key={f.id} value={f.id}>
                                          {f.nom}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                  <Input
                                    value={dr.fournisseur}
                                    onChange={(e) => setDraftField(d.id, 'fournisseur', e.target.value)}
                                    placeholder="Nom fournisseur…"
                                    className="!min-h-[34px] flex-1 bg-white text-xs"
                                  />
                                </div>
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
                                <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Échéance paiement</label>
                                <Input
                                  type="date"
                                  value={dr.date_echeance}
                                  onChange={(e) => setDraftField(d.id, 'date_echeance', e.target.value)}
                                  className="!min-h-[34px] w-full bg-white text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Note Finance</label>
                                <Input
                                  value={dr.notes_finance}
                                  onChange={(e) => setDraftField(d.id, 'notes_finance', e.target.value)}
                                  placeholder="Remise, devis…"
                                  className="!min-h-[34px] w-full bg-white text-xs"
                                />
                              </div>
                            </div>
                          )}

                          {/* Pièces jointes (Devis / Facture / BL) */}
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface/60 px-2.5 py-1.5 text-[11px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-gray-600">📎 Pièces :</span>
                              {rowPieces.length === 0 ? (
                                <span className="text-gray-400">Aucun devis / facture joint</span>
                              ) : (
                                rowPieces.map((p) => (
                                  <a
                                    key={p.id}
                                    href={p.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="rounded-full border border-indigo-200 bg-white px-2 py-0.5 font-semibold text-indigo-900 hover:bg-indigo-50"
                                  >
                                    {PIECE_LABELS[p.type_piece]} · {p.nom_fichier}
                                  </a>
                                ))
                              )}
                            </div>
                            {canManageFinance && (
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={uploadTypeByRow[d.id] ?? 'devis'}
                                  onChange={(e) =>
                                    setUploadTypeByRow((prev) => ({ ...prev, [d.id]: e.target.value as TypePieceAchat }))
                                  }
                                  className="min-h-[28px] rounded border border-gray-300 bg-white px-1.5 text-[11px] font-semibold"
                                >
                                  <option value="devis">Devis</option>
                                  <option value="facture">Facture</option>
                                  <option value="bl">BL</option>
                                  <option value="autre">Autre</option>
                                </select>
                                <label className="cursor-pointer rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 font-bold text-indigo-900 hover:bg-indigo-700 hover:text-white">
                                  {uploadingKey === d.id ? 'Envoi…' : '+ Joindre'}
                                  <input
                                    type="file"
                                    accept="image/*,.pdf"
                                    className="hidden"
                                    disabled={uploadingKey === d.id}
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      if (file) {
                                        handleUploadPiece({
                                          demandeId: d.id,
                                          bcRef: d.bon_commande_ref || '',
                                          typePiece: uploadTypeByRow[d.id] ?? 'devis',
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
                                💾 Enregistrer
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
                                  📄 PDF BA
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
                                placeholder="Motif du report…"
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
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      ) : tab === 'bons' ? (
        <FinanceBonsAchatTab
          demandes={demandes}
          pieces={pieces}
          canManage={canManageFinance}
          onUploadPiece={handleUploadPiece}
          uploadingKey={uploadingKey}
        />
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

          {/* Détail factures, échéances & rapprochement 3 voies */}
          {tresorerieRows.length === 0 ? (
            <Empty text="Aucun achat commandé ou reçu à régler." />
          ) : (
            <div className="flex flex-col gap-2.5">
              {tresorerieRows.map((d) => {
                const dr = getDraft(d);
                const bcAmt =
                  d.prix_unitaire != null && Number(d.prix_unitaire) > 0
                    ? Number(d.prix_unitaire) * (Number(d.quantite) || 0)
                    : Number(d.montant_estime ?? 0);
                const factAmt =
                  dr.montant_reel.trim() !== '' && Number.isFinite(parseFloat(dr.montant_reel.replace(',', '.')))
                    ? parseFloat(dr.montant_reel.replace(',', '.'))
                    : d.montant_reel != null
                      ? Number(d.montant_reel)
                      : null;
                const ecartTnd = factAmt != null && bcAmt > 0 ? factAmt - bcAmt : 0;
                const ecartPct = factAmt != null && bcAmt > 0 ? Math.round((ecartTnd / bcAmt) * 100) : 0;
                const isOverdue =
                  d.date_echeance && d.date_echeance < today && (d.statut_paiement ?? 'non_paye') !== 'paye';
                const isThisWeek =
                  d.date_echeance &&
                  d.date_echeance >= today &&
                  d.date_echeance <= nextWeek &&
                  (d.statut_paiement ?? 'non_paye') !== 'paye';

                return (
                  <Card key={d.id} className={`flex flex-col gap-2.5 p-3.5 text-xs ${isOverdue ? 'border-l-4 border-l-brand' : ''}`}>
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
                          {/* Rapprochement 3 voies : Réception */}
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              d.statut === 'recue' ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {d.statut === 'recue' ? '✔ Reçue par atelier' : '⏳ Non encore reçue'}
                          </span>
                          {isOverdue && (
                            <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                              🚨 Échéance dépassée ({formatDate(d.date_echeance!)})
                            </span>
                          )}
                          {isThisWeek && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                              ⏰ Échéance {formatDate(d.date_echeance!)}
                            </span>
                          )}
                          {factAmt != null && Math.abs(ecartTnd) > 0.005 && (
                            <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-brand">
                              ⚠ Écart Facture/BC : {ecartTnd > 0 ? '+' : ''}
                              {formatTnd(ecartTnd)} ({ecartPct > 0 ? '+' : ''}
                              {ecartPct}%)
                            </span>
                          )}
                          <span className="font-bold text-ink">{d.fournisseur || 'Fournisseur non défini'}</span>
                        </div>
                        <div className="mt-1 font-semibold text-gray-800">
                          {d.article} ({d.quantite} {d.unite}) · {SERVICE_ACHAT_LABELS[d.service]}
                        </div>
                      </div>
                      <span className="font-mono text-sm font-extrabold text-ink">{formatTnd(getEffectiveMontant(d))}</span>
                    </div>

                    {canManageFinance && (
                      <div className="grid gap-2 sm:grid-cols-7">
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
                          placeholder="N° Facture"
                          className="!min-h-[34px] text-xs"
                        />
                        <Input
                          type="number"
                          step="0.001"
                          min={0}
                          value={dr.montant_reel}
                          onChange={(e) => setDraftField(d.id, 'montant_reel', e.target.value)}
                          placeholder="Montant facturé"
                          className="!min-h-[34px] font-mono text-xs"
                        />
                        <Select
                          value={dr.mode_paiement}
                          onChange={(e) => setDraftField(d.id, 'mode_paiement', e.target.value)}
                          className="!min-h-[34px] text-xs"
                        >
                          <option value="">Mode…</option>
                          {MODES_PAIEMENT.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </Select>
                        <Input
                          type="date"
                          value={dr.date_echeance}
                          onChange={(e) => setDraftField(d.id, 'date_echeance', e.target.value)}
                          title="Date d'échéance"
                          className="!min-h-[34px] text-xs"
                        />
                        <Input
                          type="date"
                          value={dr.date_paiement}
                          onChange={(e) => setDraftField(d.id, 'date_paiement', e.target.value)}
                          title="Date de paiement effectif"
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
      ) : tab === 'fournisseurs' ? (
        <FinanceFournisseursTab fournisseurs={fournisseurs} demandes={demandes} canManage={canManageFinance} />
      ) : tab === 'budgets' ? (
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
              const spent = spentMonthByService.get(srv) ?? 0;
              const pct = budgetVal > 0 ? Math.round((spent / budgetVal) * 100) : 0;
              const barCls = pct > 95 ? 'bg-brand' : pct > 75 ? 'bg-amber-500' : 'bg-emerald-600';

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
                            className="!min-h-[32px] w-28 bg-white font-mono text-xs"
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
      ) : (
        <FinanceAuditAndReportingTab
          demandes={demandes}
          auditLogs={auditLogs}
          mois={mois}
          onExportCsv={exportCsvComptable}
        />
      )}
    </div>
  );
}
