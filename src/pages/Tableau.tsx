import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../lib/supabase';
import { Card, Empty, PageTitle, Spinner, StageTag } from '../components/ui';
import { ROLE_LABELS, STAGES, STAGE_LABELS } from '../lib/constants';
import type { AppRole, Etape, Statut } from '../lib/types';
import { formatDate, todayTN } from '../lib/format';

interface Member { user_id: string; full_name: string; role: AppRole; total: number; a_faire: number; en_cours: number; termine: number; bloque: number }
interface OrdreLite { id: string; numero: string; stage: Etape; status: Statut; due_date: string | null; commandes?: { reference: string } }

export default function Tableau() {
  const team = useQuery({
    queryKey: ['dashboard', 'team'],
    queryFn: async () => {
      const { data, error } = await supabase.from('tableau_de_bord_equipe').select('*').order('full_name');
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
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const debit = useQuery({
    queryKey: ['dashboard', 'debit'],
    queryFn: async () => {
      const { data, error } = await supabase.from('taches').select('stage').eq('status', 'termine').gte('finished_at', since);
      if (error) throw error;
      return data as { stage: Etape }[];
    },
  });

  if (team.isLoading || ordres.isLoading) return <Spinner />;
  const today = todayTN();
  const actifs = (ordres.data ?? []).filter((o) => !(o.stage === 'semi_fini' && o.status === 'termine'));
  const late = actifs.filter((o) => o.due_date && o.due_date < today);
  const waiting = STAGES.map((s) => ({
    stage: s, name: STAGE_LABELS[s],
    attente: actifs.filter((o) => o.stage === s && o.status === 'a_faire').length,
    encours: actifs.filter((o) => o.stage === s && o.status === 'en_cours').length,
  }));
  const maxWait = Math.max(...waiting.map((w) => w.attente));
  const bottleneck = maxWait > 0 ? waiting.find((w) => w.attente === maxWait) : undefined;
  const through = STAGES.map((s) => ({ name: STAGE_LABELS[s], termines: debit.data?.filter((d) => d.stage === s).length ?? 0 }));

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Tableau de bord</PageTitle>
      <p className="-mt-2 text-xs text-gray-500">🟢 Mise à jour en direct</p>

      <Card className={bottleneck ? 'border-2 border-brand' : ''}>
        <h2 className="font-serif text-lg font-bold">🚧 Goulot d'étranglement</h2>
        {bottleneck
          ? <p className="mt-1">Étape <b className="text-brand">{bottleneck.name}</b> : {bottleneck.attente} ordre(s) en attente.</p>
          : <p className="mt-1 text-green-700">✔ Aucun ordre en attente.</p>}
        <div className="mt-2 h-44">
          <ResponsiveContainer>
            <BarChart data={waiting} layout="vertical" margin={{ left: 10 }}>
              <CartesianGrid strokeDasharray="3 3" /><XAxis type="number" allowDecimals={false} /><YAxis type="category" dataKey="name" width={80} />
              <Tooltip />
              <Bar dataKey="attente" name="En attente" radius={[0, 4, 4, 0]}>
                {waiting.map((w) => <Cell key={w.stage} fill={w.stage === bottleneck?.stage ? '#E02027' : '#9ca3af'} />)}
              </Bar>
              <Bar dataKey="encours" name="En cours" fill="#f59e0b" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card>
        <h2 className="font-serif text-lg font-bold">Débit par étape (7 derniers jours)</h2>
        <div className="mt-2 h-44">
          <ResponsiveContainer>
            <BarChart data={through}>
              <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" fontSize={12} /><YAxis allowDecimals={false} /><Tooltip />
              <Bar dataKey="termines" name="Terminés" fill="#16a34a" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <section>
        <h2 className="mb-2 font-serif text-lg font-bold">⏰ Ordres en retard ({late.length})</h2>
        {late.length === 0 ? <Empty text="Aucun retard 🎉" /> : (
          <ul className="flex flex-col gap-2">
            {late.map((o) => (
              <li key={o.id}><Link to="/ordres"><Card className="flex items-center justify-between border-2 border-brand">
                <span className="font-semibold">{o.numero} <span className="text-sm font-normal text-gray-600">{o.commandes?.reference}</span></span>
                <span className="flex items-center gap-2 text-sm text-brand"><StageTag stage={o.stage} />{formatDate(o.due_date)}</span>
              </Card></Link></li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 font-serif text-lg font-bold">Équipe</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {team.data?.map((m) => (
            <Card key={m.user_id}>
              <div className="flex items-center justify-between">
                <span className="font-serif font-bold">{ROLE_LABELS[m.role]}</span>
                {m.full_name && m.full_name !== ROLE_LABELS[m.role] && (
                  <span className="text-xs text-gray-600">{m.full_name}</span>
                )}
              </div>
              <div className="mt-2 grid grid-cols-4 gap-1 text-center text-xs">
                <div className="rounded bg-surface p-1"><div className="text-lg font-bold">{m.total}</div>Total</div>
                <div className="rounded bg-orange-100 p-1 text-orange-800"><div className="text-lg font-bold">{m.en_cours}</div>En cours</div>
                <div className="rounded bg-green-100 p-1 text-green-800"><div className="text-lg font-bold">{m.termine}</div>Terminé</div>
                <div className={`rounded p-1 ${m.bloque ? 'border-2 border-brand text-brand' : 'bg-surface'}`}><div className="text-lg font-bold">{m.bloque}</div>Bloqué</div>
              </div>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
