import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { count, useMyTaches } from '../lib/queries';
import { supabase } from '../lib/supabase';
import { Card, PageTitle } from '../components/ui';
import { STAGES, STAGE_LABELS, STATUT_CLASSES, STATUT_ICONS, STATUT_LABELS, T } from '../lib/constants';
import type { Etape, Statut } from '../lib/types';
import { Hero } from './Login';

function Tile({ to, icon, title, sub, badge }: { to: string; icon: string; title: string; sub?: string; badge?: number }) {
  return (
    <Link to={to} className="relative flex min-h-[96px] flex-col justify-center gap-1 rounded border border-gray-200 bg-surface p-4 hover:border-brand active:bg-red-50">
      <span className="text-3xl" aria-hidden>{icon}</span>
      <span className="font-serif text-lg font-bold">{title}</span>
      {sub && <span className="text-sm text-gray-600">{sub}</span>}
      {!!badge && <span className="absolute right-3 top-3 rounded-full bg-brand px-2 py-0.5 text-sm font-bold text-white">{badge}</span>}
    </Link>
  );
}

function Counters() {
  const { data } = useMyTaches();
  return (
    <div className="grid grid-cols-2 gap-3">
      {(['a_faire', 'en_cours', 'termine', 'bloque'] as Statut[]).map((s) => (
        <Link to="/taches" key={s} className={`flex min-h-[80px] flex-col items-center justify-center rounded border ${STATUT_CLASSES[s]}`}>
          <span className="text-3xl font-bold">{count(data, s)}</span>
          <span className="text-sm font-semibold">{STATUT_ICONS[s]} {STATUT_LABELS[s]}</span>
        </Link>
      ))}
    </div>
  );
}

function useToShipCount() {
  return useQuery({
    queryKey: ['a_expedier', 'count'],
    queryFn: async () => {
      const { count: c, error } = await supabase.from('a_expedier').select('id', { count: 'exact', head: true });
      if (error) throw error;
      return c ?? 0;
    },
  });
}

function useStageCounts() {
  return useQuery({
    queryKey: ['ordres', 'counts'],
    queryFn: async () => {
      const { data, error } = await supabase.from('ordres_production').select('stage,status');
      if (error) throw error;
      return data as { stage: Etape; status: Statut }[];
    },
  });
}

export default function Home() {
  const { profile } = useAuth();
  const toShip = useToShipCount();
  const stages = useStageCounts();
  if (!profile) return null;
  const r = profile.role;
  const worker = (STAGES as string[]).includes(r);

  return (
    <div className="flex flex-col gap-4">
      <div className="-mx-4 -mt-4"><Hero /></div>
      <PageTitle>{T.hello} {profile.full_name} 👋</PageTitle>

      {worker && (
        <>
          <Counters />
          <Tile to={`/etape/${r}`} icon="▶️" title={`Ouvrir ${STAGE_LABELS[r as Etape]}`} sub="Mes ordres à traiter" />
          <Tile to="/taches" icon="✅" title={T.myTasks} />
          {r === 'semi_fini' && <Tile to="/scan" icon="📷" title="Scanner un ticket" sub="Changer le sous-statut d'un bundle" />}
        </>
      )}

      {(r === 'admin' || r === 'responsable') && (
        <>
          <Card>
            <h2 className="mb-2 font-serif text-lg font-bold">Ordres par étape</h2>
            <div className="grid grid-cols-4 gap-2 text-center">
              {STAGES.map((s) => {
                const list = stages.data?.filter((o) => o.stage === s && o.status !== 'termine') ?? [];
                return (
                  <div key={s} className="rounded bg-surface p-2">
                    <div className="text-2xl font-bold">{list.length}</div>
                    <div className="text-[11px] font-semibold">{STAGE_LABELS[s]}</div>
                  </div>
                );
              })}
            </div>
          </Card>
          <div className="grid grid-cols-2 gap-3">
            <Tile to="/tableau" icon="📊" title="Tableau de bord" />
            <Tile to="/ordres" icon="🧵" title="Suivi des ordres" />
            <Tile to="/etape/coupe" icon="✂️" title="File de coupe" />
            <Tile to="/commandes" icon="📦" title="Commandes" />
            <Tile to="/a-expedier" icon="🚚" title="À expédier" badge={toShip.data} />
            <Tile to="/besoin" icon="🧮" title="Calcul besoin" />
            <Tile to="/matieres" icon="🗃️" title="Matières & stock" />
            <Tile to="/import" icon="📥" title="Importer CSV/Excel" />
            {r === 'admin' && <Tile to="/equipe" icon="👥" title="Équipe & accès" />}
          </div>
        </>
      )}

      {r === 'commercial' && (
        <div className="grid grid-cols-2 gap-3">
          <Tile to="/commandes" icon="📦" title="Commandes" />
          <Tile to="/import" icon="📥" title="Importer CSV/Excel" />
          <Tile to="/a-expedier" icon="🚚" title="À expédier" badge={toShip.data} />
          <Tile to="/besoin" icon="🧮" title="Calcul besoin" />
        </div>
      )}

      {r === 'magasin_expedition' && (
        <div className="grid grid-cols-1 gap-3">
          <Tile to="/a-expedier" icon="🚚" title="À expédier" sub="Lignes non expédiées en direct" badge={toShip.data} />
          <Tile to="/matieres" icon="🗃️" title="Stock matières" />
          <Tile to="/besoin" icon="🧮" title="Besoin matière" />
        </div>
      )}
    </div>
  );
}
