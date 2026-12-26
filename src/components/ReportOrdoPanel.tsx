import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { shiftDate, todayDateStr } from '../lib/planJour';
import { formatDate, formatDateTime } from '../lib/format';
import type { ReportHistorique } from '../lib/types';
import { Btn, Card, Input } from './ui';
import { useToast } from './Toast';

export interface ReportableItem {
  id: string;
  label: string;
  sub?: string;
  date: string;
  statut: string;
}

export function ReportOrdoPanel({
  entite,
  items,
  title,
  invalidateKeys,
}: {
  entite: 'mission_jour' | 'tache_jour';
  items: ReportableItem[];
  title: string;
  invalidateKeys: string[][];
}) {
  const { profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const canReport = hasAnyRole(['ordo', 'responsable', 'admin']);

  const [open, setOpen] = useState(false);
  const [showHisto, setShowHisto] = useState(false);
  const [dateCible, setDateCible] = useState(() => shiftDate(todayDateStr(), 1));
  const [motif, setMotif] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const { data: historique = [] } = useQuery({
    queryKey: ['reports_historique', entite],
    enabled: canReport && (open || showHisto),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reports_historique')
        .select('*')
        .eq('entite', entite)
        .order('created_at', { ascending: false })
        .limit(40);
      if (error) return [] as ReportHistorique[];
      return (data ?? []) as ReportHistorique[];
    },
  });

  const unfinished = useMemo(
    () => items.filter((it) => it.statut !== 'termine' && it.statut !== 'terminee' && it.statut !== 'annulee'),
    [items],
  );

  const reportMut = useMutation({
    mutationFn: async (ids: string[]) => {
      if (!dateCible) throw new Error('Choisissez une date cible');
      if (ids.length === 0) throw new Error('Sélectionnez au moins un élément à reporter');
      const { data, error } = await supabase.rpc('reporter_elements_ordo', {
        p_entite: entite,
        p_ids: ids,
        p_date_cible: dateCible,
        p_motif: motif.trim(),
        p_reported_by_nom: profile?.full_name || 'Ordo',
      });
      if (error) throw new Error(error.message);
      return data as { ok: boolean; count: number; date_cible: string };
    },
    onSuccess: (res) => {
      for (const k of invalidateKeys) qc.invalidateQueries({ queryKey: k });
      qc.invalidateQueries({ queryKey: ['reports_historique', entite] });
      setSelectedIds([]);
      setMotif('');
      toast(
        res.count > 0
          ? `⏭ ${res.count} élément(s) reporté(s) au ${formatDate(res.date_cible)} (sans doublon, avancement conservé) ✔`
          : 'Aucun élément déplacé (déjà sur cette date ou terminé)',
        res.count > 0 ? 'ok' : 'info',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (!canReport) return null;

  const allSelected = unfinished.length > 0 && selectedIds.length === unfinished.length;

  return (
    <Card className="no-print flex flex-col gap-2.5 border-indigo-200 bg-indigo-50/40 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-indigo-950">⏭ {title}</span>
          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-extrabold text-indigo-900">
            {unfinished.length} non terminé{unfinished.length > 1 ? 's' : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="min-h-[32px] rounded-lg border border-indigo-300 bg-white px-3 text-xs font-bold text-indigo-900 hover:bg-indigo-700 hover:text-white"
          >
            {open ? '▴ Fermer report' : '⏭ Reporter aux jours suivants'}
          </button>
          <button
            type="button"
            onClick={() => setShowHisto((v) => !v)}
            className="min-h-[32px] rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:border-ink"
          >
            📜 Historique {historique.length > 0 ? `(${historique.length})` : ''}
          </button>
        </div>
      </div>

      {open && (
        <div className="flex flex-col gap-2.5 rounded-lg border border-indigo-200 bg-white p-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <div>
              <label className="mb-0.5 block text-[11px] font-bold text-gray-600">Date cible du report *</label>
              <Input
                type="date"
                value={dateCible}
                onChange={(e) => setDateCible(e.target.value)}
                className="!min-h-[36px] w-full text-xs font-bold"
              />
            </div>
            <div className="flex flex-col justify-end">
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setDateCible(shiftDate(todayDateStr(), 1))}
                  className="rounded border border-gray-300 bg-surface px-2 py-1.5 text-[11px] font-semibold text-ink hover:border-brand"
                >
                  Demain (+1j)
                </button>
                <button
                  type="button"
                  onClick={() => setDateCible(shiftDate(todayDateStr(), 2))}
                  className="rounded border border-gray-300 bg-surface px-2 py-1.5 text-[11px] font-semibold text-ink hover:border-brand"
                >
                  +2 jours
                </button>
                <button
                  type="button"
                  onClick={() => setDateCible(shiftDate(todayDateStr(), 3))}
                  className="rounded border border-gray-300 bg-surface px-2 py-1.5 text-[11px] font-semibold text-ink hover:border-brand"
                >
                  +3 jours
                </button>
              </div>
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-bold text-gray-600">Motif du report (optionnel)</label>
              <Input
                value={motif}
                onChange={(e) => setMotif(e.target.value)}
                placeholder="Ex: charge atelier, attente tissu…"
                className="!min-h-[36px] w-full text-xs"
              />
            </div>
          </div>

          {unfinished.length === 0 ? (
            <p className="text-gray-500">Aucun élément non terminé à reporter.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-y border-gray-100 py-1.5">
                <label className="flex cursor-pointer items-center gap-2 font-bold text-ink">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() => setSelectedIds(allSelected ? [] : unfinished.map((u) => u.id))}
                    className="h-4 w-4 accent-brand"
                  />
                  <span>Tout sélectionner ({unfinished.length})</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <Btn
                    type="button"
                    variant="orange"
                    disabled={selectedIds.length === 0 || reportMut.isPending}
                    onClick={() => reportMut.mutate(selectedIds)}
                    className="!min-h-[34px] text-xs font-bold"
                  >
                    ⏭ Reporter sélection ({selectedIds.length}) → {formatDate(dateCible)}
                  </Btn>
                  <Btn
                    type="button"
                    variant="ghost"
                    disabled={reportMut.isPending}
                    onClick={() => reportMut.mutate(unfinished.map((u) => u.id))}
                    className="!min-h-[34px] text-xs font-bold text-indigo-900"
                  >
                    ⏭ Tout reporter ({unfinished.length})
                  </Btn>
                </div>
              </div>

              <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
                {unfinished.map((u) => {
                  const checked = selectedIds.includes(u.id);
                  return (
                    <div
                      key={u.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5 ${
                        checked ? 'border-indigo-400 bg-indigo-50/60' : 'border-gray-200 bg-surface/30'
                      }`}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedIds((p) => (checked ? p.filter((x) => x !== u.id) : [...p, u.id]))
                          }
                          className="h-4 w-4 accent-brand"
                        />
                        <span className="truncate font-bold text-ink">{u.label}</span>
                        {u.sub && <span className="truncate text-[11px] text-gray-500">· {u.sub}</span>}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            u.statut === 'en_cours'
                              ? 'bg-orange-100 text-orange-900'
                              : 'bg-gray-100 text-gray-700'
                          }`}
                        >
                          {u.statut === 'en_cours' ? 'En cours (avancement conservé)' : u.statut}
                        </span>
                      </label>
                      <button
                        type="button"
                        disabled={reportMut.isPending}
                        onClick={() => reportMut.mutate([u.id])}
                        className="shrink-0 rounded border border-indigo-300 bg-white px-2 py-0.5 text-[11px] font-bold text-indigo-900 hover:bg-indigo-700 hover:text-white disabled:opacity-50"
                      >
                        ⏭ Reporter
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {showHisto && (
        <div className="flex flex-col gap-1 rounded-lg border border-gray-200 bg-white p-2.5">
          <span className="font-bold text-ink">📜 Historique des reports ({historique.length})</span>
          {historique.length === 0 ? (
            <span className="text-gray-500">Aucun report enregistré pour le moment.</span>
          ) : (
            <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
              {historique.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-1 border-b border-gray-100 pb-1 text-[11px]">
                  <span>
                    <strong>{formatDate(h.date_origine)} → {formatDate(h.date_cible)}</strong> · Statut conservé :{' '}
                    <span className="font-semibold text-indigo-900">{h.statut_conserve}</span>
                    {h.motif && <span className="italic text-gray-600"> — {h.motif}</span>}
                  </span>
                  <span className="text-[10px] text-gray-400">
                    {h.reported_by_nom || 'Ordo'} · {formatDateTime(h.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
