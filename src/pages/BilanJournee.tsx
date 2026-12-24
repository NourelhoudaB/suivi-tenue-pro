import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useProfiles } from '../lib/queries';
import {
  buildBilanCsv, computeBilanByDepartement, computeBilanStats,
  isTaskBlockedWithMotif, shiftDate, todayDateStr, useTachesPeriode,
} from '../lib/planJour';
import { computeReclamationStats, useReclamations } from '../lib/reclamations';
import { PRODUCTION_ROLES, ROLE_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { calcDurationMinutes, formatMinutes, formatTaskDuration } from '../lib/format';
import type { RapportJournalier } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { ImageLightbox } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—';

export default function BilanJournee() {
  const { hasAnyRole } = useAuth();
  const canOperate = hasAnyRole(['ordo', 'responsable']);
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();

  const date = searchParams.get('date') || todayDateStr();
  const [dateTo, setDateTo] = useState<string>(date);
  useEffect(() => {
    setDateTo((prev) => (prev < date ? date : prev));
  }, [date]);
  const setDate = (d: string) => {
    setSearchParams({ date: d });
    setDateTo(d);
  };
  const isRange = dateTo !== date;
  const periodSlug = isRange ? `${date}_au_${dateTo}` : date;

  const [tab, setTab] = useState<'depts' | 'todo' | 'equipe' | 'history'>('depts');
  const [showFilters, setShowFilters] = useState(false);
  const [showEmptyDepts, setShowEmptyDepts] = useState(false);
  const [openDeptRole, setOpenDeptRole] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState('all');
  const [personFilter, setPersonFilter] = useState('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const { data: tasks = [], isLoading } = useTachesPeriode(date, dateTo);
  const { data: profiles = [] } = useProfiles();
  const { data: reclamations = [] } = useReclamations();
  const recStats = useMemo(() => computeReclamationStats(reclamations), [reclamations]);

  const { data: history = [] } = useQuery({
    queryKey: ['rapports_journaliers'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('rapports_journaliers')
        .select('*')
        .order('date', { ascending: false })
        .limit(30);
      if (error) throw error;
      return (data ?? []) as RapportJournalier[];
    },
  });

  const filtered = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return tasks.filter((t) => {
      if (roleFilter !== 'all' && t.role_cible !== roleFilter) return false;
      if (personFilter !== 'all' && t.assigne_a !== personFilter) return false;
      if (q) {
        const hay = `${t.titre} ${t.modele} ${t.commandes?.reference ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, roleFilter, personFilter, orderSearch]);

  const stats = useMemo(() => computeBilanStats(filtered), [filtered]);
  const bilanParDept = useMemo(() => computeBilanByDepartement(filtered, true), [filtered]);
  const nonRealisees = useMemo(() => filtered.filter((t) => t.statut !== 'termine'), [filtered]);

  const workerDurations = useMemo(() => {
    const map = new Map<string, { nom: string; role: string; count: number; totalMin: number; enCours: number }>();
    for (const t of filtered) {
      if (!t.started_at) continue;
      const mins = calcDurationMinutes(t.started_at, t.finished_at);
      if (mins === null) continue;
      const key = t.assigne_a || `role:${t.role_cible}`;
      const nom = t.assigne?.full_name || `${ROLE_LABELS[t.role_cible]} (pool)`;
      const role = ROLE_LABELS[t.role_cible];
      const entry = map.get(key) ?? { nom, role, count: 0, totalMin: 0, enCours: 0 };
      entry.totalMin += mins;
      if (t.finished_at) entry.count += 1;
      else entry.enCours += 1;
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.totalMin - a.totalMin);
  }, [filtered]);

  const reporterDemain = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('reporter_taches_demain', { p_source_date: date });
      if (error) throw error;
      return data as number;
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(n > 0 ? `${n} tâche(s) reportée(s) à demain` : 'Rien à reporter', n > 0 ? 'ok' : 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const archiverBilan = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('generer_rapport_jour', { p_date: date });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rapports_journaliers'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast('Bilan archivé', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  async function exportPdf() {
    setExportingPdf(true);
    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = 210;
      const pageH = 297;
      const margin = 14;
      const contentW = pageW - margin * 2;
      const dateFr = isRange
        ? `${date.split('-').reverse().join('/')} au ${dateTo.split('-').reverse().join('/')}`
        : date.split('-').reverse().join('/');
      const generatedAt = new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

      const clean = (s: string) =>
        s
          .replace(/[–—]/g, '-')
          .replace(/[’‘]/g, "'")
          .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
          .trim();

      const truncate = (s: string, maxW: number) => {
        const txt = clean(s);
        if (doc.getTextWidth(txt) <= maxW) return txt;
        let out = txt;
        while (out.length > 1 && doc.getTextWidth(`${out}...`) > maxW) out = out.slice(0, -1);
        return `${out}...`;
      };

      // --- En-tête de marque Tenue Pro ---
      doc.setFillColor(224, 32, 39); // #E02027 brand
      doc.rect(0, 0, pageW, 4, 'F');
      doc.setFillColor(24, 24, 27); // #18181B dark header
      doc.rect(0, 4, pageW, 24, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.text('TENUE PRO', margin, 15);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(212, 212, 216);
      doc.text('Bilan Journalier de Production', margin, 22);

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(dateFr, pageW - margin, 15, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(180, 180, 185);
      doc.text(clean(`Édité le ${generatedAt}`), pageW - margin, 22, { align: 'right' });

      let y = 35;

      // --- 4 cartes KPI ---
      const kpis = [
        { label: 'Réalisation', value: `${stats.tauxRealisation}%`, color: [224, 32, 39] as [number, number, number] },
        { label: 'Tâches terminées', value: `${stats.terminees} / ${stats.total}`, color: [21, 128, 61] as [number, number, number] },
        { label: 'Pièces réalisées', value: `${stats.qteFaite} / ${stats.qtePrevue}`, color: [24, 24, 27] as [number, number, number] },
        { label: 'Blocages / Non faites', value: String(stats.bloquees + stats.nonFaites), color: stats.bloquees + stats.nonFaites > 0 ? [224, 32, 39] as [number, number, number] : [100, 116, 139] as [number, number, number] },
      ];
      const gap = 3;
      const cardW = (contentW - gap * 3) / 4;
      const cardH = 18;
      kpis.forEach((k, i) => {
        const x = margin + i * (cardW + gap);
        doc.setFillColor(247, 247, 245);
        doc.setDrawColor(228, 228, 231);
        doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.setTextColor(...k.color);
        doc.text(k.value, x + cardW / 2, y + 8.5, { align: 'center' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(clean(k.label), x + cardW / 2, y + 14.5, { align: 'center' });
      });
      y += cardH + 8;

      const ensureSpace = (needed: number, onNewPage?: () => void) => {
        if (y + needed > pageH - 18) {
          doc.addPage();
          y = 16;
          onNewPage?.();
        }
      };

      const drawSectionTitle = (title: string) => {
        ensureSpace(16);
        doc.setFillColor(224, 32, 39);
        doc.rect(margin, y, 2.5, 5.5, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(24, 24, 27);
        doc.text(clean(title), margin + 5, y + 4.3);
        y += 8.5;
      };

      // --- Section 1 : Bilan par département ---
      if (bilanParDept.length > 0) {
        drawSectionTitle('Bilan par département');
        const cols = [
          { label: 'Département', x: margin + 2, w: 54, align: 'left' as const },
          { label: 'Tâches', x: margin + 62, w: 22, align: 'center' as const },
          { label: 'Taux', x: margin + 86, w: 22, align: 'center' as const },
          { label: 'Pièces', x: margin + 112, w: 24, align: 'center' as const },
          { label: 'Temps total', x: margin + 142, w: 22, align: 'right' as const },
          { label: 'Moy. / tâche', x: margin + contentW - 2, w: 24, align: 'right' as const },
        ];

        const drawDeptHeader = () => {
          doc.setFillColor(31, 41, 55);
          doc.rect(margin, y, contentW, 7, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8);
          doc.setTextColor(255, 255, 255);
          cols.forEach((c) => doc.text(clean(c.label), c.x, y + 4.8, { align: c.align }));
          y += 7;
        };

        drawDeptHeader();
        bilanParDept.forEach((d, idx) => {
          ensureSpace(7, drawDeptHeader);
          if (idx % 2 === 1) {
            doc.setFillColor(249, 250, 251);
            doc.rect(margin, y, contentW, 7, 'F');
          }
          doc.setDrawColor(235, 235, 238);
          doc.line(margin, y + 7, margin + contentW, y + 7);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.5);
          doc.setTextColor(24, 24, 27);
          doc.text(truncate(d.label, 52), cols[0].x, y + 4.8);

          doc.setFont('helvetica', 'normal');
          doc.text(`${d.terminees}/${d.total}`, cols[1].x, y + 4.8, { align: 'center' });

          doc.setFont('helvetica', 'bold');
          if (d.tauxRealisation >= 80) doc.setTextColor(21, 128, 61);
          else if (d.tauxRealisation >= 50) doc.setTextColor(194, 65, 12);
          else doc.setTextColor(224, 32, 39);
          doc.text(`${d.tauxRealisation}%`, cols[2].x, y + 4.8, { align: 'center' });

          doc.setFont('helvetica', 'normal');
          doc.setTextColor(55, 65, 81);
          doc.text(d.qtePrevue > 0 ? `${d.qteFaite}/${d.qtePrevue}` : '-', cols[3].x, y + 4.8, { align: 'center' });
          doc.text(d.timedCount > 0 ? clean(formatMinutes(d.totalMinutes)) : '-', cols[4].x, y + 4.8, { align: 'right' });
          doc.text(d.avgMinutes !== null ? clean(formatMinutes(d.avgMinutes)) : '-', cols[5].x, y + 4.8, { align: 'right' });
          y += 7;
        });
        y += 7;
      }

      // --- Section 2 : Détail des tâches ---
      drawSectionTitle(`Détail des tâches (${filtered.length})`);
      const tCols = {
        dept: margin + 2,
        titre: margin + 40,
        statut: margin + 126,
        qte: margin + 154,
        duree: margin + contentW - 2,
      };

      const drawTaskHeader = () => {
        doc.setFillColor(31, 41, 55);
        doc.rect(margin, y, contentW, 7, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(255, 255, 255);
        doc.text('Département', tCols.dept, y + 4.8);
        doc.text('Tâche / Modèle', tCols.titre, y + 4.8);
        doc.text('Statut', tCols.statut, y + 4.8, { align: 'center' });
        doc.text('Qté', tCols.qte, y + 4.8, { align: 'center' });
        doc.text('Durée', tCols.duree, y + 4.8, { align: 'right' });
        y += 7;
      };

      drawTaskHeader();

      const statutStyle = (st: string): { bg: [number, number, number]; fg: [number, number, number] } => {
        if (st === 'termine') return { bg: [220, 252, 231], fg: [21, 128, 61] };
        if (st === 'en_cours') return { bg: [255, 237, 213], fg: [194, 65, 12] };
        if (st === 'bloque' || st === 'non_fait') return { bg: [254, 226, 226], fg: [224, 32, 39] };
        return { bg: [243, 244, 246], fg: [75, 85, 99] };
      };

      filtered.forEach((t, idx) => {
        const cr = t.comptes_rendus?.[0];
        const hasNote = Boolean(cr?.probleme || cr?.commentaire);
        const rowH = hasNote ? 12 : 7.5;
        ensureSpace(rowH, drawTaskHeader);

        if (idx % 2 === 1) {
          doc.setFillColor(249, 250, 251);
          doc.rect(margin, y, contentW, rowH, 'F');
        }
        doc.setDrawColor(235, 235, 238);
        doc.line(margin, y + rowH, margin + contentW, y + rowH);

        const qF = cr?.quantite_faite ?? (t.statut === 'termine' ? t.tache_details?.quantite_prevue ?? 0 : 0);
        const qP = t.tache_details?.quantite_prevue ?? 0;
        const dur = formatTaskDuration(t.started_at, t.finished_at);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(55, 65, 81);
        doc.text(truncate(ROLE_LABELS[t.role_cible], 36), tCols.dept, y + 4.8);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(24, 24, 27);
        doc.text(truncate(t.titre, 72), tCols.titre, y + 4.8);

        // Badge statut coloré
        const stStyle = statutStyle(t.statut);
        doc.setFillColor(...stStyle.bg);
        doc.roundedRect(tCols.statut - 11, y + 1.4, 22, 4.6, 1.2, 1.2, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(...stStyle.fg);
        doc.text(clean(STATUT_JOUR_LABELS[t.statut]), tCols.statut, y + 4.6, { align: 'center' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(55, 65, 81);
        doc.text(`${qF}/${qP}`, tCols.qte, y + 4.8, { align: 'center' });
        doc.text(dur !== '—' ? clean(dur) : '-', tCols.duree, y + 4.8, { align: 'right' });

        if (hasNote) {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(7.5);
          doc.setTextColor(185, 28, 28);
          doc.text(truncate(`Note : ${[cr?.probleme, cr?.commentaire].filter(Boolean).join(' - ')}`, contentW - 6), tCols.dept + 2, y + 9.8);
        }

        y += rowH;
      });

      // --- Pied de page sur chaque page ---
      const totalPages = doc.getNumberOfPages();
      for (let p = 1; p <= totalPages; p++) {
        doc.setPage(p);
        doc.setDrawColor(228, 228, 231);
        doc.line(margin, pageH - 12, pageW - margin, pageH - 12);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('Tenue Pro - Suivi de commande et de production', margin, pageH - 7.5);
        doc.text(`Page ${p} / ${totalPages}`, pageW - margin, pageH - 7.5, { align: 'right' });
      }

      doc.save(`bilan-tenue-pro-${periodSlug}.pdf`);
      toast('PDF téléchargé ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur PDF', 'err');
    } finally {
      setExportingPdf(false);
    }
  }

  function exportCsv() {
    const csv = buildBilanCsv(isRange ? `${date}..${dateTo}` : date, filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bilan-tenue-pro-${periodSlug}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const blockedCount = useMemo(
    () => filtered.filter((t) => isTaskBlockedWithMotif(t)).length,
    [filtered],
  );
  const totalTrackedMin = useMemo(
    () => workerDurations.reduce((s, w) => s + w.totalMin, 0),
    [workerDurations],
  );
  const activeDepts = useMemo(() => bilanParDept.filter((d) => d.total > 0), [bilanParDept]);
  const emptyDepts = useMemo(() => bilanParDept.filter((d) => d.total === 0), [bilanParDept]);
  const visibleDepts = showEmptyDepts ? bilanParDept : activeDepts;

  const todayIso = todayDateStr();
  const isTodayPreset = date === todayIso && dateTo === todayIso;
  const is7dPreset = date === shiftDate(todayIso, -6) && dateTo === todayIso;
  const is30dPreset = date === shiftDate(todayIso, -29) && dateTo === todayIso;

  return (
    <div className="flex flex-col gap-4 pb-8">
      <PageTitle
        right={
          <div className="flex items-center gap-2">
            <Link
              to="/suivi-commandes"
              className="flex min-h-[38px] items-center rounded-md border border-gray-200 bg-white px-3 text-xs font-semibold text-ink hover:border-ink"
            >
              Suivi commandes →
            </Link>
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`min-h-[38px] rounded-md border px-3 text-xs font-semibold ${
                showFilters ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink hover:border-ink'
              }`}
            >
              {showFilters ? 'Fermer filtres' : 'Filtrer'}
            </button>
          </div>
        }
      >
        Bilan de production
      </PageTitle>

      {/* Barre de période (raccourcis + dates + exports) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { label: "Aujourd'hui", active: isTodayPreset, from: todayIso, to: todayIso },
            { label: '7 jours', active: is7dPreset, from: shiftDate(todayIso, -6), to: todayIso },
            { label: '30 jours', active: is30dPreset, from: shiftDate(todayIso, -29), to: todayIso },
          ].map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setSearchParams({ date: p.from });
                setDateTo(p.to);
              }}
              className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-bold transition-colors ${
                p.active ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-surface text-ink hover:border-gray-400'
              }`}
            >
              {p.label}
            </button>
          ))}
          <span className="mx-1 hidden h-5 w-px bg-gray-200 sm:inline-block" />
          <button type="button" onClick={() => setDate(shiftDate(date, -1))} className="h-9 w-8 rounded border border-gray-200 font-bold hover:border-ink" aria-label="Jour précédent">◀</button>
          <div className="flex items-center gap-1 text-xs font-semibold text-gray-600">
            <span>Du</span>
            <Input
              type="date"
              value={date}
              onChange={(e) => {
                const next = e.target.value;
                setSearchParams({ date: next });
                if (next > dateTo) setDateTo(next);
              }}
              className="!min-h-[36px] text-xs font-semibold"
            />
            <span>au</span>
            <Input type="date" value={dateTo} min={date} onChange={(e) => setDateTo(e.target.value)} className="!min-h-[36px] text-xs font-semibold" />
          </div>
          <button type="button" onClick={() => setDate(shiftDate(date, 1))} className="h-9 w-8 rounded border border-gray-200 font-bold hover:border-ink" aria-label="Jour suivant">▶</button>
        </div>

        <div className="flex gap-1.5">
          <button type="button" disabled={exportingPdf} onClick={exportPdf} className="min-h-[36px] rounded-md border border-gray-200 bg-surface px-3 text-xs font-semibold text-ink hover:border-ink">
            {exportingPdf ? 'PDF…' : 'PDF'}
          </button>
          <button type="button" onClick={exportCsv} className="min-h-[36px] rounded-md border border-gray-200 bg-surface px-3 text-xs font-semibold text-ink hover:border-ink">
            CSV
          </button>
          {canOperate && !isRange && (
            <button type="button" disabled={archiverBilan.isPending} onClick={() => archiverBilan.mutate()} className="min-h-[36px] rounded-md border border-gray-200 bg-surface px-3 text-xs font-semibold text-ink hover:border-ink" title="Archiver le bilan du jour">
              💾 Archiver
            </button>
          )}
        </div>
      </div>

      {/* Filtres repliables */}
      {showFilters && (
        <div className="grid gap-2 rounded-xl border border-gray-200 bg-surface p-3 sm:grid-cols-3">
          <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="!min-h-[40px] bg-white text-xs">
            <option value="all">Tous les départements</option>
            {PRODUCTION_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </Select>
          <Select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} className="!min-h-[40px] bg-white text-xs">
            <option value="all">Toute l&apos;équipe</option>
            {profiles.filter((p) => p.actif).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </Select>
          <Input placeholder="Commande ou modèle…" value={orderSearch} onChange={(e) => setOrderSearch(e.target.value)} className="!min-h-[40px] bg-white text-xs" />
        </div>
      )}

      {/* 4 KPI exécutifs (1 seule ligne claire, sans doublon) */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Réalisation</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-brand">{stats.tauxRealisation}%</span>
            <span className="text-xs font-semibold text-gray-600">{stats.terminees}/{stats.total} tâches</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${stats.tauxRealisation}%` }} />
          </div>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Volume pièces</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-ink">{stats.qteFaite}</span>
            <span className="text-xs font-semibold text-gray-500">/ {stats.qtePrevue} prévues</span>
          </div>
          <div className="mt-1.5 text-[11px] text-gray-500">
            {activeDepts.length} département(s) actif(s)
          </div>
        </div>

        <div className={`rounded-xl border p-3.5 shadow-sm ${blockedCount > 0 ? 'border-red-300 bg-red-50/50' : 'border-gray-200 bg-white'}`}>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Bloquées (motif)</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className={`text-2xl font-extrabold ${blockedCount > 0 ? 'text-brand' : 'text-green-700'}`}>{blockedCount}</span>
            <span className="text-xs font-semibold text-gray-500">{nonRealisees.length} restantes</span>
          </div>
          <div className="mt-1.5 text-[11px] text-gray-500">
            {blockedCount > 0 ? 'Motif de blocage saisi' : 'Aucun blocage actif'}
          </div>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Temps suivi</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-ink">{totalTrackedMin > 0 ? formatMinutes(totalTrackedMin) : '—'}</span>
            <span className="text-xs font-semibold text-gray-500">{workerDurations.length} opérateur(s)</span>
          </div>
          <div className="mt-1.5 text-[11px] text-gray-500">Entre Démarrer et Terminer</div>
        </div>
      </div>

      {/* Navigation par onglets (aucune répétition entre sections) */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-gray-200 bg-surface p-1 sm:grid-cols-4">
        {([
          ['depts', `📊 Départements (${activeDepts.length})`],
          ['todo', `⏳ Non réalisées (${nonRealisees.length})`],
          ['equipe', `⏱ Équipe (${workerDurations.length})`],
          ['history', `🗂 Historique (${history.length})`],
        ] as const).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`min-h-[40px] rounded-lg px-2 text-xs font-bold transition-colors ${
              tab === k ? 'bg-white text-brand shadow-sm' : 'text-gray-600 hover:text-ink'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* ONGLET 1 : Synthèse par département (tableau propre, détail dépliable au clic) */}
      {tab === 'depts' && (
        isLoading ? (
          <Spinner />
        ) : visibleDepts.length === 0 ? (
          <Empty text="Aucune tâche planifiée sur cette période." />
        ) : (
          <div className="flex flex-col gap-2">
            <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-gray-100 bg-surface text-[11px] font-bold uppercase text-gray-500">
                      <th className="px-4 py-2.5">Département</th>
                      <th className="px-2 py-2.5 text-center">Tâches</th>
                      <th className="px-2 py-2.5 text-center">Pièces</th>
                      <th className="px-2 py-2.5 text-center">Bloquées</th>
                      <th className="px-2 py-2.5 text-center">Temps</th>
                      <th className="px-4 py-2.5 text-right">Avancement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {visibleDepts.map((dept) => {
                      const isOpen = openDeptRole === dept.role;
                      const deptBlocked = filtered.filter((t) => t.role_cible === dept.role && isTaskBlockedWithMotif(t)).length;
                      return (
                        <FragmentRow
                          key={dept.role}
                          dept={dept}
                          deptBlocked={deptBlocked}
                          isOpen={isOpen}
                          onToggle={() => setOpenDeptRole(isOpen ? null : dept.role)}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {emptyDepts.length > 0 && (
              <button
                type="button"
                onClick={() => setShowEmptyDepts((v) => !v)}
                className="self-start text-xs font-semibold text-gray-500 hover:text-ink"
              >
                {showEmptyDepts
                  ? '▴ Masquer les départements sans tâche'
                  : `▸ Afficher ${emptyDepts.length} département(s) sans tâche sur cette période`}
              </button>
            )}
          </div>
        )
      )}

      {/* ONGLET 2 : Non réalisées (+ Reporter à demain) */}
      {tab === 'todo' && (
        <div className="flex flex-col gap-2.5">
          {canOperate && !isRange && nonRealisees.length > 0 && (
            <Btn disabled={reporterDemain.isPending} onClick={() => reporterDemain.mutate()} block>
              {reporterDemain.isPending ? 'Report…' : `➡ Reporter les ${nonRealisees.length} tâche(s) à demain`}
            </Btn>
          )}
          {isLoading ? (
            <Spinner />
          ) : !nonRealisees.length ? (
            <Empty text="Toutes les tâches sont terminées ✔" />
          ) : (
            <div className="flex flex-col gap-2">
              {nonRealisees.map((t) => {
                const open = expandedId === t.id;
                const cr = t.comptes_rendus?.[0];
                const qPrevue = t.tache_details?.quantite_prevue ?? 0;
                const qFaite = cr?.quantite_faite ?? null;
                return (
                  <div key={t.id} className="rounded-xl border border-gray-200 bg-white shadow-sm">
                    <button
                      type="button"
                      onClick={() => setExpandedId(open ? null : t.id)}
                      className="flex w-full items-center justify-between gap-2 p-3 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-ink">
                          {t.commandes?.reference ? `[${t.commandes.reference}] ` : ''}{t.titre}
                        </div>
                        <div className="truncate text-xs text-gray-500">
                          {ROLE_LABELS[t.role_cible]} · {t.assigne?.full_name ?? 'À prendre'}
                          {qPrevue > 0 ? ` · ${qFaite ?? '0'}/${qPrevue} pcs` : ''}
                          {t.started_at ? ` · ⏱ ${formatTaskDuration(t.started_at, t.finished_at)}` : ''}
                        </div>
                      </div>
                      <span className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_JOUR_CLASSES[t.statut]}`}>
                        {STATUT_JOUR_LABELS[t.statut]}
                      </span>
                    </button>

                    {open && (
                      <div className="flex flex-col gap-1.5 border-t border-gray-100 bg-surface/60 px-3 py-2.5 text-xs">
                        <div className="text-gray-500">
                          Début : {fmtTime(t.started_at)} · Fin : {fmtTime(t.finished_at)} · Durée :{' '}
                          <strong className="text-brand">{formatTaskDuration(t.started_at, t.finished_at)}</strong>
                        </div>
                        {cr?.probleme && <div className="font-semibold text-brand">⚠ Motif : {cr.probleme}</div>}
                        {cr?.commentaire && <div className="text-gray-700">{cr.commentaire}</div>}
                        {cr?.photo_url && (
                          <button type="button" onClick={() => setZoomPhoto(cr.photo_url!)} className="w-fit pt-1">
                            <img src={cr.photo_url} alt="Photo" className="h-14 w-14 rounded border object-cover" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ONGLET 3 : Durées par travailleur + Réclamations sous-traitant */}
      {tab === 'equipe' && (
        <div className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
              <h2 className="font-serif text-sm font-bold text-ink">⏱ Durées des tâches par opérateur</h2>
              <span className="text-[11px] text-gray-500">Entre Démarrer et Terminer</span>
            </div>
            {!workerDurations.length ? (
              <div className="p-4">
                <Empty text="Aucune durée enregistrée sur cette période." />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-gray-100 bg-surface text-[11px] font-bold uppercase text-gray-500">
                      <th className="px-4 py-2">Opérateur</th>
                      <th className="px-2 py-2">Département</th>
                      <th className="px-2 py-2 text-center">Terminées</th>
                      <th className="px-2 py-2 text-center">En cours</th>
                      <th className="px-2 py-2 text-right">Moyenne</th>
                      <th className="px-4 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {workerDurations.map((w) => (
                      <tr key={`${w.nom}-${w.role}`} className="hover:bg-surface/40">
                        <td className="px-4 py-2.5 font-semibold text-ink">{w.nom}</td>
                        <td className="px-2 py-2.5 text-gray-600">{w.role}</td>
                        <td className="px-2 py-2.5 text-center font-semibold text-green-700">{w.count}</td>
                        <td className="px-2 py-2.5 text-center font-semibold text-orange-700">{w.enCours || '—'}</td>
                        <td className="px-2 py-2.5 text-right text-gray-600">
                          {w.count > 0 ? formatMinutes(Math.round(w.totalMin / w.count)) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold text-brand">{formatMinutes(w.totalMin)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {recStats.total > 0 && (
            <Card className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-sm font-bold text-ink">Réclamations sous-traitant</h2>
                <span className="text-xs text-gray-500">
                  Ouvertes : <strong>{recStats.ouvertes}</strong> · Validées : <strong>{recStats.validees}</strong> · Envoyées : <strong>{recStats.envoyees}</strong> · En cours : <strong>{recStats.enCours}</strong>
                </span>
              </div>
              {recStats.parSousTraitant.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {recStats.parSousTraitant.map((st) => (
                    <span key={st.nom} className="rounded bg-surface px-2.5 py-1 text-xs text-ink">
                      <strong>{st.nom}</strong> : {st.ouvertes} ouverte(s) / {st.total} ({st.pieces} pcs)
                    </span>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* ONGLET 4 : Historique des bilans archivés */}
      {tab === 'history' && (
        !history.length ? (
          <Empty text="Aucun bilan archivé." />
        ) : (
          <div className="flex flex-col gap-2">
            {history.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  setDate(h.date);
                  setTab('depts');
                }}
                className="flex min-h-[48px] items-center justify-between rounded-xl border border-gray-200 bg-white px-4 text-sm shadow-sm hover:border-brand"
              >
                <span className="font-semibold text-ink">{h.date.split('-').reverse().join('/')}</span>
                <span className="text-xs text-gray-600">
                  {h.resume.terminees ?? 0}/{h.resume.total ?? 0} tâches · <strong className="text-brand">{h.taux_realisation}%</strong>
                </span>
              </button>
            ))}
          </div>
        )
      )}

      {zoomPhoto && <ImageLightbox url={zoomPhoto} titre="Photo compte rendu" onClose={() => setZoomPhoto(null)} />}
    </div>
  );
}

function FragmentRow({
  dept,
  deptBlocked,
  isOpen,
  onToggle,
}: {
  dept: ReturnType<typeof computeBilanByDepartement>[number];
  deptBlocked: number;
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr
        onClick={() => dept.total > 0 && onToggle()}
        className={`${dept.total > 0 ? 'cursor-pointer hover:bg-surface/60' : 'opacity-60'}`}
      >
        <td className="px-4 py-2.5 font-semibold text-ink">
          <span className="mr-1.5 inline-block w-3 text-gray-400">
            {dept.total > 0 ? (isOpen ? '▾' : '▸') : '·'}
          </span>
          {dept.label}
        </td>
        <td className="px-2 py-2.5 text-center font-semibold text-ink">
          <span className="text-green-700">{dept.terminees}</span>
          <span className="text-gray-400">/{dept.total}</span>
        </td>
        <td className="px-2 py-2.5 text-center text-gray-700">
          {dept.qtePrevue > 0 ? `${dept.qteFaite}/${dept.qtePrevue}` : '—'}
        </td>
        <td className={`px-2 py-2.5 text-center font-bold ${deptBlocked > 0 ? 'text-brand' : 'text-gray-300'}`}>
          {deptBlocked > 0 ? deptBlocked : '—'}
        </td>
        <td className="px-2 py-2.5 text-center text-gray-600">
          {dept.timedCount > 0 ? formatMinutes(dept.totalMinutes) : '—'}
        </td>
        <td className="px-4 py-2.5 text-right">
          {dept.total === 0 ? (
            <span className="text-gray-400">—</span>
          ) : (
            <div className="inline-flex items-center gap-2">
              <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-gray-200 sm:block">
                <div className="h-full rounded-full bg-brand" style={{ width: `${dept.tauxRealisation}%` }} />
              </div>
              <span className="w-9 text-right font-bold text-ink">{dept.tauxRealisation}%</span>
            </div>
          )}
        </td>
      </tr>
      {isOpen && dept.total > 0 && (
        <tr className="bg-surface/40">
          <td colSpan={6} className="px-4 py-3">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {dept.nonFaitesItems.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-[11px]">
                  <div className="mb-1 font-bold text-amber-950">⏳ Reste à faire ({dept.nonFaitesItems.length})</div>
                  <ul className="space-y-1 text-ink">
                    {dept.nonFaitesItems.map((it) => (
                      <li key={it.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {it.commandeRef ? `[${it.commandeRef}] ` : ''}{it.titre}
                          {it.quantitePrevue > 0 ? ` — ${it.quantiteFaite}/${it.quantitePrevue} pcs` : ''}
                        </span>
                        <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-brand">
                          {STATUT_JOUR_LABELS[it.statut]}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {dept.faitesItems.length > 0 && (
                <div className="rounded-lg border border-green-200 bg-green-50/70 p-2.5 text-[11px]">
                  <div className="mb-1 font-bold text-green-900">✔ Fait ({dept.faitesItems.length})</div>
                  <ul className="space-y-1 text-green-950">
                    {dept.faitesItems.map((it) => (
                      <li key={it.id} className="truncate">
                        • {it.commandeRef ? `[${it.commandeRef}] ` : ''}{it.titre}
                        {it.quantiteFaite > 0 || it.quantitePrevue > 0 ? ` — ${it.quantiteFaite || it.quantitePrevue} pcs` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
