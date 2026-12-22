import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../lib/supabase';
import { Card, Empty, Input, PageTitle, Seg, Spinner, StageTag } from '../components/ui';
import { PRODUCTION_ROLES, ROLE_LABELS, STAGES, STAGE_LABELS } from '../lib/constants';
import {
  computeBilanStats,
  isCommandeEnAttenteOrdo,
  isTaskBlockedWithMotif,
  shiftDate,
  todayDateStr,
  useTachesPeriode,
} from '../lib/planJour';
import type { Etape, Statut } from '../lib/types';
import { formatDate, todayTN } from '../lib/format';

interface OrdreLite {
  id: string;
  numero: string;
  stage: Etape;
  status: Statut;
  due_date: string | null;
  commandes?: { reference: string; clients?: { nom: string } | null } | null;
}

export default function Tableau() {
  const todayIso = todayDateStr();
  const [chartTab, setChartTab] = useState<'charge' | 'debit'>('charge');
  const [dateFrom, setDateFrom] = useState(() => shiftDate(todayIso, -6));
  const [dateTo, setDateTo] = useState(() => todayIso);
  const [showAllLate, setShowAllLate] = useState(false);

  const { data: periodTasks = [], isLoading: loadingTasks } = useTachesPeriode(dateFrom, dateTo);
  const periodStats = useMemo(() => computeBilanStats(periodTasks), [periodTasks]);

  const ordres = useQuery({
    queryKey: ['dashboard', 'ordres'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ordres_production')
        .select('id, numero, stage, status, due_date, commandes(reference, clients(nom))');
      if (error) throw error;
      return data as unknown as OrdreLite[];
    },
  });

  const cmdStats = useQuery({
    queryKey: ['dashboard', 'commandes_summary'],
    queryFn: async () => {
      const [cmdsRes, tasksRes] = await Promise.all([
        supabase
          .from('commandes')
          .select('id, statut, date_livraison, chaine_production')
          .limit(500),
        supabase
          .from('taches_jour')
          .select('commande_id, role_cible, statut, assigne_a, started_at')
          .not('commande_id', 'is', null)
          .limit(2000),
      ]);
      if (cmdsRes.error) return { enProduction: 0, attenteOrdo: 0, enRetard: 0, terminees: 0 };
      const rows = cmdsRes.data ?? [];
      const tasksByCmd = new Map<string, Array<{ role_cible?: string | null; statut: string; assigne_a?: string | null; started_at?: string | null }>>();
      for (const t of tasksRes.data ?? []) {
        if (!t.commande_id) continue;
        const arr = tasksByCmd.get(t.commande_id) ?? [];
        arr.push(t);
        tasksByCmd.set(t.commande_id, arr);
      }
      const today = todayTN();
      let enProduction = 0;
      let attenteOrdo = 0;
      let enRetard = 0;
      let terminees = 0;
      for (const c of rows) {
        if (c.statut === 'termine') {
          terminees++;
          continue;
        }
        const pendingOrdo = isCommandeEnAttenteOrdo(c, tasksByCmd.get(c.id) ?? [], false);
        if (pendingOrdo) attenteOrdo++;
        else enProduction++;
        if (c.date_livraison && c.date_livraison < today) enRetard++;
      }
      return { enProduction, attenteOrdo, enRetard, terminees };
    },
  });

  const debit = useQuery({
    queryKey: ['dashboard', 'debit', dateFrom, dateTo],
    queryFn: async () => {
      const fromIso = `${dateFrom <= dateTo ? dateFrom : dateTo}T00:00:00.000Z`;
      const toIso = `${dateFrom <= dateTo ? dateTo : dateFrom}T23:59:59.999Z`;
      const { data, error } = await supabase
        .from('taches')
        .select('stage')
        .eq('status', 'termine')
        .gte('finished_at', fromIso)
        .lte('finished_at', toIso);
      if (error) throw error;
      return data as { stage: Etape }[];
    },
  });

  const roleRows = useMemo(() => {
    return PRODUCTION_ROLES.map((role) => {
      const list = periodTasks.filter((t) => t.role_cible === role);
      const total = list.length;
      const aFaire = list.filter((t) => t.statut === 'a_faire').length;
      const enCours = list.filter((t) => t.statut === 'en_cours').length;
      const termine = list.filter((t) => t.statut === 'termine').length;
      const bloque = list.filter((t) => isTaskBlockedWithMotif(t)).length;
      const pct = total > 0 ? Math.round((termine / total) * 100) : 0;
      return { role, label: ROLE_LABELS[role], total, aFaire, enCours, termine, bloque, pct };
    }).filter((r) => r.total > 0);
  }, [periodTasks]);

  if (ordres.isLoading || loadingTasks) return <Spinner />;

  const today = todayTN();
  const actifs = (ordres.data ?? []).filter((o) => !(o.stage === 'semi_fini' && o.status === 'termine'));
  const late = actifs.filter((o) => o.due_date && o.due_date < today);
  const blocked = periodTasks.filter((t) => isTaskBlockedWithMotif(t)).length;

  const waiting = STAGES.map((s) => ({
    stage: s,
    name: STAGE_LABELS[s],
    attente: actifs.filter((o) => o.stage === s && o.status === 'a_faire').length,
    encours: actifs.filter((o) => o.stage === s && o.status === 'en_cours').length,
  }));
  const maxWait = Math.max(...waiting.map((w) => w.attente), 0);
  const bottleneck = maxWait > 0 ? waiting.find((w) => w.attente === maxWait) : undefined;
  const through = STAGES.map((s) => ({
    name: STAGE_LABELS[s],
    termines: debit.data?.filter((d) => d.stage === s).length ?? 0,
  }));

  const isTodayPreset = dateFrom === todayIso && dateTo === todayIso;
  const is7dPreset = dateFrom === shiftDate(todayIso, -6) && dateTo === todayIso;
  const is30dPreset = dateFrom === shiftDate(todayIso, -29) && dateTo === todayIso;

  const visibleLate = showAllLate ? late : late.slice(0, 5);

  return (
    <div className="flex flex-col gap-5 pb-8">
      <PageTitle
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-3 py-1 text-xs font-bold text-green-700">
            <span className="h-2 w-2 rounded-full bg-green-600" />
            En direct
          </span>
        }
      >
        Tableau de bord Direction
      </PageTitle>

      {/* Barre de période épurée avec raccourcis rapides */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white p-3 text-xs shadow-sm">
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
                setDateFrom(p.from);
                setDateTo(p.to);
              }}
              className={`min-h-[34px] rounded-lg border px-3 font-bold transition-colors ${
                p.active
                  ? 'border-ink bg-ink text-white'
                  : 'border-gray-200 bg-surface text-ink hover:border-gray-400'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-gray-500">Du</span>
          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              const next = e.target.value;
              setDateFrom(next);
              if (next > dateTo) setDateTo(next);
            }}
            className="!min-h-[34px] text-xs font-semibold"
          />
          <span className="font-semibold text-gray-500">au</span>
          <Input
            type="date"
            value={dateTo}
            min={dateFrom}
            onChange={(e) => setDateTo(e.target.value)}
            className="!min-h-[34px] text-xs font-semibold"
          />
        </div>
      </div>

      {/* 4 KPIs exécutifs unifiés (1 seule ligne claire) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Réalisation</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-3xl font-extrabold text-brand">{periodStats.tauxRealisation}%</span>
            <span className="text-xs font-semibold text-gray-600">
              {periodStats.terminees}/{periodStats.total} tâches
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-brand" style={{ width: `${periodStats.tauxRealisation}%` }} />
          </div>
        </div>

        <Link to="/suivi-commandes" className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-colors hover:border-ink">
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">En production</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-3xl font-extrabold text-ink">{cmdStats.data?.enProduction ?? '—'}</span>
            <span className="text-xs font-semibold text-green-700">{cmdStats.data?.terminees ?? 0} livrées</span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-gray-500">
            {cmdStats.data?.attenteOrdo ?? 0} en attente Ordo (exclues)
          </div>
        </Link>

        <div className={`rounded-xl border p-4 shadow-sm ${(cmdStats.data?.enRetard ?? 0) + late.length > 0 ? 'border-red-300 bg-red-50/50' : 'border-gray-200 bg-white'}`}>
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-600">Retards</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className={`text-3xl font-extrabold ${(cmdStats.data?.enRetard ?? 0) > 0 ? 'text-brand' : 'text-ink'}`}>
              {cmdStats.data?.enRetard ?? 0}
            </span>
            <span className="text-xs font-semibold text-gray-600">cmd · {late.length} OF</span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-gray-500">Livraisons dépassées</div>
        </div>

        <div className={`rounded-xl border p-4 shadow-sm ${blocked > 0 ? 'border-amber-300 bg-amber-50/50' : 'border-gray-200 bg-white'}`}>
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-600">Bloquées &amp; Volume</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className={`text-3xl font-extrabold ${blocked > 0 ? 'text-brand' : 'text-green-700'}`}>{blocked}</span>
            <span className="text-xs font-semibold text-gray-600">
              {periodStats.qteFaite}/{periodStats.qtePrevue} pcs
            </span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-gray-500">
            {periodStats.enCours} tâche(s) en cours
          </div>
        </div>
      </div>

      {/* Avancement par poste atelier (tableau synthétique lisible) */}
      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
          <h2 className="font-serif text-base font-bold text-ink">Avancement par poste atelier</h2>
          <Link to="/bilan" className="text-xs font-semibold text-brand hover:underline">
            Bilan détaillé →
          </Link>
        </div>
        {roleRows.length === 0 ? (
          <div className="p-4">
            <Empty text="Aucune tâche enregistrée sur cette période." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-gray-100 bg-surface text-[11px] font-bold uppercase text-gray-500">
                  <th className="px-4 py-2.5">Poste</th>
                  <th className="px-2 py-2.5 text-center">À faire</th>
                  <th className="px-2 py-2.5 text-center">En cours</th>
                  <th className="px-2 py-2.5 text-center">Terminé</th>
                  <th className="px-2 py-2.5 text-center">Bloqué</th>
                  <th className="px-4 py-2.5 text-right">Avancement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {roleRows.map((r) => (
                  <tr key={r.role} className="hover:bg-gray-50/70">
                    <td className="px-4 py-2.5 font-bold text-ink">{r.label}</td>
                    <td className="px-2 py-2.5 text-center font-semibold text-gray-700">{r.aFaire}</td>
                    <td className="px-2 py-2.5 text-center">
                      <span className={`inline-block rounded px-2 py-0.5 font-bold ${r.enCours > 0 ? 'bg-orange-100 text-orange-800' : 'text-gray-400'}`}>
                        {r.enCours}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-center font-bold text-green-700">{r.termine}</td>
                    <td className="px-2 py-2.5 text-center">
                      <span className={`inline-block rounded px-2 py-0.5 font-bold ${r.bloque > 0 ? 'bg-red-100 text-brand' : 'text-gray-400'}`}>
                        {r.bloque}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-2 w-20 overflow-hidden rounded-full bg-gray-200">
                          <div className="h-full rounded-full bg-green-600" style={{ width: `${r.pct}%` }} />
                        </div>
                        <span className="w-9 text-right font-mono font-bold text-ink">{r.pct}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Ordres en retard (compact, top 5 avec bouton Voir tout) */}
      {late.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-red-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-red-100 bg-red-50/50 px-4 py-3">
            <h2 className="font-serif text-base font-bold text-brand">
              ⚠ Ordres en retard ({late.length})
            </h2>
            {late.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllLate((v) => !v)}
                className="text-xs font-bold text-brand underline"
              >
                {showAllLate ? 'Réduire' : `Voir les ${late.length}`}
              </button>
            )}
          </div>
          <div className="divide-y divide-gray-100">
            {visibleLate.map((o) => (
              <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-ink">{o.numero}</span>
                  <span className="text-gray-500">{o.commandes?.reference}</span>
                  {o.commandes?.clients?.nom && (
                    <span className="font-semibold capitalize text-gray-700">· {o.commandes.clients.nom}</span>
                  )}
                </div>
                <div className="flex items-center gap-2 font-semibold text-brand">
                  <StageTag stage={o.stage} />
                  <span>{formatDate(o.due_date)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Graphique Analyse */}
      <section className="flex flex-col gap-2">
        <Card className="flex flex-col gap-3 rounded-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-serif text-base font-bold text-ink">Analyse charge &amp; débit</h2>
            <Seg
              value={chartTab}
              onChange={setChartTab}
              options={[{ v: 'charge', label: 'Charge & goulot' }, { v: 'debit', label: 'Débit (période)' }]}
            />
          </div>
          {chartTab === 'charge' ? (
            <>
              <p className="text-xs text-gray-700">
                {bottleneck
                  ? <>Goulot actuel : <b className="text-brand">{bottleneck.name}</b> ({bottleneck.attente} en attente).</>
                  : <span className="font-semibold text-green-700">✔ Aucun goulot d&apos;étranglement détecté.</span>}
              </p>
              <div className="h-44">
                <ResponsiveContainer>
                  <BarChart data={waiting} layout="vertical" margin={{ left: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" /><XAxis type="number" allowDecimals={false} /><YAxis type="category" dataKey="name" width={82} fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="attente" name="En attente" radius={[0, 4, 4, 0]}>
                      {waiting.map((w) => <Cell key={w.stage} fill={w.stage === bottleneck?.stage ? '#E02027' : '#9ca3af'} />)}
                    </Bar>
                    <Bar dataKey="encours" name="En cours" fill="#f59e0b" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : (
            <div className="h-44">
              <ResponsiveContainer>
                <BarChart data={through}>
                  <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" fontSize={12} /><YAxis allowDecimals={false} /><Tooltip />
                  <Bar dataKey="termines" name="Terminés (période)" fill="#16a34a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </section>
    </div>
  );
}
