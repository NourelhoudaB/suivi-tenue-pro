import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useProfiles } from '../lib/queries';
import {
  buildBilanCsv, computeBilanByDepartement, computeBilanStats,
  shiftDate, todayDateStr, useTachesJour,
} from '../lib/planJour';
import { CommandesStatusTable } from './SuiviCommandes';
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
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();

  const date = searchParams.get('date') || todayDateStr();
  const setDate = (d: string) => setSearchParams({ date: d });

  const [tab, setTab] = useState<'todo' | 'all' | 'history'>('todo');
  const [showFilters, setShowFilters] = useState(false);
  const [roleFilter, setRoleFilter] = useState('all');
  const [personFilter, setPersonFilter] = useState('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const { data: tasks = [], isLoading } = useTachesJour(date);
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
  const bilanParDept = useMemo(() => computeBilanByDepartement(filtered), [filtered]);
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
      const doc = new jsPDF();
      let y = 16;
      doc.setFontSize(15);
      doc.text(`Bilan Tenue Pro - ${date.split('-').reverse().join('/')}`, 14, y);
      y += 8;
      doc.setFontSize(10);
      doc.text(`Realisation : ${stats.tauxRealisation}% (${stats.terminees}/${stats.total}) | Qte : ${stats.qteFaite}/${stats.qtePrevue} pcs`, 14, y);
      y += 7;
      if (bilanParDept.length > 0) {
        for (const d of bilanParDept) {
          if (y > 275) { doc.addPage(); y = 16; }
          const durTxt = d.timedCount > 0 ? ` | Duree : ${formatMinutes(d.totalMinutes)}${d.avgMinutes != null ? ` (moy. ${formatMinutes(d.avgMinutes)})` : ''}` : '';
          doc.text(`- ${d.label} : ${d.terminees}/${d.total} (${d.tauxRealisation}%)${durTxt}`.slice(0, 95), 14, y);
          y += 5;
        }
        y += 3;
      }
      for (const t of filtered) {
        if (y > 275) { doc.addPage(); y = 16; }
        const cr = t.comptes_rendus?.[0];
        const qF = cr?.quantite_faite ?? (t.statut === 'termine' ? t.tache_details?.quantite_prevue ?? 0 : 0);
        const dur = formatTaskDuration(t.started_at, t.finished_at);
        doc.text(`[${ROLE_LABELS[t.role_cible]}] ${t.titre} - ${STATUT_JOUR_LABELS[t.statut]} (${qF}/${t.tache_details?.quantite_prevue ?? 0}) ${dur !== '—' ? `[${dur}]` : ''}`.slice(0, 95), 14, y);
        y += 5;
        if (cr?.probleme || cr?.commentaire) {
          doc.setTextColor(180, 30, 30);
          doc.text(`  ${cr.probleme} ${cr.commentaire}`.slice(0, 95), 14, y);
          doc.setTextColor(0, 0, 0);
          y += 5;
        }
      }
      doc.save(`bilan-tenue-pro-${date}.pdf`);
      toast('PDF téléchargé', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur PDF', 'err');
    } finally {
      setExportingPdf(false);
    }
  }

  function exportCsv() {
    const csv = buildBilanCsv(date, filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bilan-tenue-pro-${date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const displayed = tab === 'todo' ? nonRealisees : filtered;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <button type="button" onClick={() => setShowFilters((v) => !v)} className="min-h-[40px] rounded border border-gray-200 px-3 text-xs font-semibold text-ink">
            {showFilters ? 'Fermer filtres' : 'Filtrer'}
          </button>
        }
      >
        Bilan du jour
      </PageTitle>

      {/* Date + Export compact */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-white p-2.5">
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => setDate(shiftDate(date, -1))} className="h-10 w-9 rounded border border-gray-200 font-bold" aria-label="Jour précédent">◀</button>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!min-h-[40px] font-semibold" />
          <button type="button" onClick={() => setDate(shiftDate(date, 1))} className="h-10 w-9 rounded border border-gray-200 font-bold" aria-label="Jour suivant">▶</button>
        </div>
        <div className="flex gap-1.5">
          <button type="button" disabled={exportingPdf} onClick={exportPdf} className="min-h-[40px] rounded border border-gray-200 px-2.5 text-xs font-semibold">PDF</button>
          <button type="button" onClick={exportCsv} className="min-h-[40px] rounded border border-gray-200 px-2.5 text-xs font-semibold">CSV</button>
          <button type="button" disabled={archiverBilan.isPending} onClick={() => archiverBilan.mutate()} className="min-h-[40px] rounded border border-gray-200 px-2.5 text-xs font-semibold">💾</button>
        </div>
      </div>

      {/* Filtres (repliables) */}
      {showFilters && (
        <div className="grid gap-2 rounded border border-gray-200 bg-surface p-3 sm:grid-cols-3">
          <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="!min-h-[42px] text-xs">
            <option value="all">Tous les rôles</option>
            {PRODUCTION_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </Select>
          <Select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} className="!min-h-[42px] text-xs">
            <option value="all">Toute l'équipe</option>
            {profiles.filter((p) => p.actif).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </Select>
          <Input placeholder="Commande ou modèle…" value={orderSearch} onChange={(e) => setOrderSearch(e.target.value)} className="!min-h-[42px] text-xs" />
        </div>
      )}

      {/* 3 chiffres essentiels */}
      <div className="grid grid-cols-3 gap-2">
        <Card className="p-3 text-center">
          <div className="text-2xl font-bold text-brand">{stats.tauxRealisation}%</div>
          <div className="text-[11px] text-gray-500">Réalisation</div>
        </Card>
        <Card className="p-3 text-center">
          <div className="text-2xl font-bold text-green-700">{stats.terminees}/{stats.total}</div>
          <div className="text-[11px] text-gray-500">Terminées</div>
        </Card>
        <Card className="p-3 text-center">
          <div className="text-2xl font-bold text-ink">{stats.bloquees + stats.nonFaites}</div>
          <div className="text-[11px] text-gray-500">Problèmes</div>
        </Card>
      </div>

      {/* Bilan segmenté par département : réalisations & base d'objectifs atteignables */}
      {bilanParDept.length > 0 && (
        <Card className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-sm font-bold text-ink">📊 Bilan par département</h2>
            <span className="text-[11px] text-gray-500">Réalisé par département (aide aux objectifs)</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {bilanParDept.map((dept) => (
              <div key={dept.role} className="flex flex-col gap-1 rounded border border-gray-200 bg-surface p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-ink">{dept.label}</span>
                  <span className="font-bold text-brand">{dept.tauxRealisation}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
                  <div className="h-full rounded-full bg-brand" style={{ width: `${dept.tauxRealisation}%` }} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-gray-600">
                  <span>Tâches : <strong>{dept.terminees}/{dept.total}</strong> terminées</span>
                  {dept.qtePrevue > 0 && (
                    <span>Pièces : <strong>{dept.qteFaite}/{dept.qtePrevue}</strong></span>
                  )}
                  {dept.bloquees > 0 && (
                    <span className="font-semibold text-brand">⚠ {dept.bloquees} blocage(s)</span>
                  )}
                </div>
                {dept.timedCount > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-1 border-t border-gray-200 pt-1 text-[11px] text-gray-700">
                    <span>⏱ Temps total : <strong className="text-brand">{formatMinutes(dept.totalMinutes)}</strong></span>
                    {dept.avgMinutes !== null && (
                      <span>Moy. / tâche : <strong>{formatMinutes(dept.avgMinutes)}</strong></span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Compte rendu : tableau d'état des commandes (aide à la décision + assignation chaîne) */}
      <Card className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h2 className="font-serif text-sm font-bold text-ink">📋 État actuel des commandes (Compte rendu)</h2>
          <span className="text-[11px] text-gray-500">Étape en cours & assignation chaîne</span>
        </div>
        <CommandesStatusTable canAssignChaine compact />
      </Card>

      {/* Durées par travailleur (tous les comptes) */}
      {workerDurations.length > 0 && (
        <Card className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-sm font-bold text-ink">⏱ Durées des tâches par travailleur</h2>
            <span className="text-[11px] text-gray-500">Entre Démarrer et Terminer</span>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {workerDurations.map((w) => (
              <div key={`${w.nom}-${w.role}`} className="flex items-center justify-between rounded bg-surface px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-ink">{w.nom}</div>
                  <div className="text-[11px] text-gray-500">
                    {w.role} · {w.count} terminée(s){w.enCours > 0 ? ` · ${w.enCours} en cours` : ''}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-bold text-brand">{formatMinutes(w.totalMin)}</div>
                  {w.count > 1 && (
                    <div className="text-[10px] text-gray-500">moy. {formatMinutes(Math.round(w.totalMin / w.count))}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Bloc Réclamations sous-traitant */}
      {recStats.total > 0 && (
        <Card className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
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

      {/* 3 onglets propres */}
      <div className="flex gap-1 rounded bg-surface p-1">
        {([
          ['todo', `Non réalisées (${nonRealisees.length})`],
          ['all', `Toutes (${filtered.length})`],
          ['history', `Historique (${history.length})`],
        ] as const).map(([k, lbl]) => (
          <button
            key={k} type="button" onClick={() => setTab(k)}
            className={`min-h-[40px] flex-1 rounded text-xs font-semibold ${tab === k ? 'bg-white text-brand shadow-sm' : 'text-gray-600'}`}
          >{lbl}</button>
        ))}
      </div>

      {/* Bouton Reporter à demain uniquement dans l'onglet Non réalisées */}
      {tab === 'todo' && nonRealisees.length > 0 && (
        <Btn disabled={reporterDemain.isPending} onClick={() => reporterDemain.mutate()} block>
          {reporterDemain.isPending ? 'Report…' : `➡ Reporter les ${nonRealisees.length} tâche(s) à demain`}
        </Btn>
      )}

      {/* Contenu */}
      {tab === 'history' ? (
        !history.length ? (
          <Empty text="Aucun bilan archivé." />
        ) : (
          <div className="flex flex-col gap-2">
            {history.map((h) => (
              <button
                key={h.id} type="button" onClick={() => { setDate(h.date); setTab('all'); }}
                className="flex min-h-[48px] items-center justify-between rounded border border-gray-200 bg-white px-4 text-sm hover:border-brand"
              >
                <span className="font-semibold">{h.date.split('-').reverse().join('/')}</span>
                <span className="text-xs text-gray-600">
                  {h.resume.terminees ?? 0}/{h.resume.total ?? 0} · <strong className="text-brand">{h.taux_realisation}%</strong>
                </span>
              </button>
            ))}
          </div>
        )
      ) : isLoading ? (
        <Spinner />
      ) : !displayed.length ? (
        <Empty text={tab === 'todo' ? 'Toutes les tâches sont terminées ✔' : 'Aucune tâche pour cette date.'} />
      ) : (
        <div className="flex flex-col gap-2">
          {displayed.map((t) => {
            const open = expandedId === t.id;
            const cr = t.comptes_rendus?.[0];
            const qPrevue = t.tache_details?.quantite_prevue ?? 0;
            const qFaite = cr?.quantite_faite ?? (t.statut === 'termine' ? qPrevue : null);
            return (
              <div key={t.id} className="rounded border border-gray-200 bg-white">
                <button
                  type="button"
                  onClick={() => setExpandedId(open ? null : t.id)}
                  className="flex w-full items-center justify-between gap-2 p-3 text-left"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-ink">{t.titre}</div>
                    <div className="truncate text-xs text-gray-500">
                      {ROLE_LABELS[t.role_cible]} · {t.assigne?.full_name ?? 'À prendre'}
                      {qPrevue > 0 ? ` · ${qFaite ?? '—'}/${qPrevue} pcs` : ''}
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
                      {t.origine === 'automatique' ? ' · ⚡ Automatique' : ''}
                    </div>
                    {cr?.probleme && <div className="font-semibold text-brand">⚠ {cr.probleme}</div>}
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

      {zoomPhoto && <ImageLightbox url={zoomPhoto} titre="Photo compte rendu" onClose={() => setZoomPhoto(null)} />}
    </div>
  );
}
