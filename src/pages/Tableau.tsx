import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../lib/supabase';
import { Card, Empty, Input, PageTitle, Seg, Spinner, StageTag } from '../components/ui';
import { STAGES, STAGE_LABELS } from '../lib/constants';
import { computeBilanStats, shiftDate, todayDateStr, useTachesPeriode } from '../lib/planJour';
import type { AppRole, Etape, Statut } from '../lib/types';
import { formatDate, todayTN } from '../lib/format';

interface Member { user_id: string; full_name: string; role: AppRole; total: number; a_faire: number; en_cours: number; termine: number; bloque: number }
interface OrdreLite { id: string; numero: string; stage: Etape; status: Statut; due_date: string | null; commandes?: { reference: string } }

export default function Tableau() {
  const [chartTab, setChartTab] = useState<'charge' | 'debit'>('charge');
  const [dateFrom, setDateFrom] = useState(() => shiftDate(todayDateStr(), -6));
  const [dateTo, setDateTo] = useState(() => todayDateStr());
  const { data: periodTasks = [] } = useTachesPeriode(dateFrom, dateTo);
  const periodStats = computeBilanStats(periodTasks);

  const team = useQuery({
    queryKey: ['dashboard', 'team'],
    queryFn: async () => {
      const { data, error } = await supabase.from('tableau_de_bord_equipe').select('*');
      if (error) throw error;
      return data as Member[];
    },
  });
  const ordres = useQuery({
    queryKey: ['dashboard', 'ordres'],
    queryFn: async () => {
      const { data, error } = await supabase.from('ordres_production').select('id, numero, stage, status, due_date, commandes(reference)');
      if (error) throw error;
      return data as unknown as OrdreLite[];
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

  if (team.isLoading || ordres.isLoading) return <Spinner />;
  const today = todayTN();
  const actifs = (ordres.data ?? []).filter((o) => !(o.stage === 'semi_fini' && o.status === 'termine'));
  const late = actifs.filter((o) => o.due_date && o.due_date < today);
  const blocked = actifs.filter((o) => o.status === 'bloque').length;
  const waiting = STAGES.map((s) => ({
    stage: s, name: STAGE_LABELS[s],
    attente: actifs.filter((o) => o.stage === s && o.status === 'a_faire').length,
    encours: actifs.filter((o) => o.stage === s && o.status === 'en_cours').length,
  }));
  const maxWait = Math.max(...waiting.map((w) => w.attente));
  const bottleneck = maxWait > 0 ? waiting.find((w) => w.attente === maxWait) : undefined;
  const through = STAGES.map((s) => ({ name: STAGE_LABELS[s], termines: debit.data?.filter((d) => d.stage === s).length ?? 0 }));

  // Postes de production dans l'ordre exact de la chaîne
  const prodTeam = STAGES.map((s) => team.data?.find((m) => m.role === s)).filter(Boolean) as Member[];

  return (
    <div className="flex flex-col gap-5">
      <PageTitle right={<span className="flex items-center gap-1.5 text-xs font-medium text-green-700"><span className="h-2 w-2 rounded-full bg-green-600" />En direct</span>}>
        Tableau de bord
      </PageTitle>

      {/* Calendrier période "du ... au ..." pour les KPIs */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-white p-2.5 text-xs">
        <span className="font-bold text-ink">📅 Période KPIs :</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-gray-600">Du</span>
          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              const next = e.target.value;
              setDateFrom(next);
              if (next > dateTo) setDateTo(next);
            }}
            className="!min-h-[38px] text-xs font-semibold"
          />
          <span className="font-semibold text-gray-600">au</span>
          <Input type="date" value={dateTo} min={dateFrom} onChange={(e) => setDateTo(e.target.value)} className="!min-h-[38px] text-xs font-semibold" />
        </div>
      </div>

      {/* KPIs période sélectionnée */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded border border-gray-200 bg-white p-3">
          <div className="text-2xl font-bold text-brand">{periodStats.tauxRealisation}%</div>
          <div className="text-[11px] text-gray-500">Réalisation période</div>
        </div>
        <div className="rounded border border-gray-200 bg-white p-3">
          <div className="text-2xl font-bold text-green-700">{periodStats.terminees}/{periodStats.total}</div>
          <div className="text-[11px] text-gray-500">Tâches terminées</div>
        </div>
        <div className="rounded border border-gray-200 bg-white p-3">
          <div className="text-2xl font-bold text-ink">{periodStats.qteFaite}/{periodStats.qtePrevue}</div>
          <div className="text-[11px] text-gray-500">Pièces (période)</div>
        </div>
      </div>

      {/* Synthèse rapide : 3 chiffres clés */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded border border-gray-200 bg-surface p-3">
          <div className="text-2xl font-bold text-ink">{actifs.length}</div>
          <div className="text-xs text-gray-500">Ordres actifs</div>
        </div>
        <div className={`rounded border p-3 ${late.length ? 'border-brand bg-red-50/50 text-brand' : 'border-gray-200 bg-surface text-ink'}`}>
          <div className="text-2xl font-bold">{late.length}</div>
          <div className="text-xs">En retard</div>
        </div>
        <div className={`rounded border p-3 ${blocked ? 'border-brand bg-red-50/50 text-brand' : 'border-gray-200 bg-surface text-ink'}`}>
          <div className="text-2xl font-bold">{blocked}</div>
          <div className="text-xs">Bloqués</div>
        </div>
      </div>

      {/* Suivi par poste de production (ordre de la chaîne) */}
      <section className="flex flex-col gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Postes de production</h2>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {prodTeam.map((m, idx) => (
            <Link key={m.user_id} to={`/etape/${m.role}`}>
              <Card className="transition-colors hover:border-brand">
                <div className="flex items-center justify-between">
                  <span className="font-serif font-bold text-ink">{idx + 1}. {STAGE_LABELS[m.role as Etape]}</span>
                  <span className="text-xs font-medium text-gray-500">{m.total} tâche(s)</span>
                </div>
                <div className="mt-3 grid grid-cols-4 gap-1.5 text-center text-[11px]">
                  <div className="rounded bg-surface py-1.5"><div className="text-base font-bold text-ink">{m.a_faire}</div>À faire</div>
                  <div className="rounded bg-orange-50 py-1.5 text-orange-800"><div className="text-base font-bold">{m.en_cours}</div>En cours</div>
                  <div className="rounded bg-green-50 py-1.5 text-green-800"><div className="text-base font-bold">{m.termine}</div>Terminé</div>
                  <div className={`rounded py-1.5 ${m.bloque ? 'border border-brand bg-red-50 text-brand' : 'bg-surface text-gray-500'}`}><div className="text-base font-bold">{m.bloque}</div>Bloqué</div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      {/* Ordres en retard */}
      <section className="flex flex-col gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Ordres en retard ({late.length})</h2>
        {late.length === 0 ? <Empty text="Aucun ordre en retard" /> : (
          <ul className="flex flex-col gap-2">
            {late.map((o) => (
              <li key={o.id}>
                <Link to="/ordres">
                  <Card className="flex items-center justify-between border-l-4 border-l-brand py-3">
                    <div>
                      <span className="font-semibold text-ink">{o.numero}</span>
                      <span className="ml-2 text-xs text-gray-500">{o.commandes?.reference}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-brand">
                      <StageTag stage={o.stage} />
                      <span>{formatDate(o.due_date)}</span>
                    </div>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Un seul graphique à la fois : Charge / Goulot ou Débit 7j */}
      <section className="flex flex-col gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Analyse</h2>
        <Card className="flex flex-col gap-3">
          <Seg
            value={chartTab}
            onChange={setChartTab}
            options={[{ v: 'charge', label: 'Charge & goulot' }, { v: 'debit', label: 'Débit (période)' }]}
          />
          {chartTab === 'charge' ? (
            <>
              <p className="text-sm text-gray-700">
                {bottleneck
                  ? <>Goulot actuel : <b className="text-brand">{bottleneck.name}</b> ({bottleneck.attente} en attente).</>
                  : <span className="text-green-700">Aucun goulot d'étranglement.</span>}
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
                  <Bar dataKey="termines" name="Terminés (7j)" fill="#16a34a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </section>
    </div>
  );
}
