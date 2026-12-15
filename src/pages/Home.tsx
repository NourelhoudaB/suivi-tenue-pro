import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { count, useMyTaches } from '../lib/queries';
import { supabase } from '../lib/supabase';
import { ROLE_LABELS, STAGES, STAGE_LABELS, STATUT_CLASSES, STATUT_LABELS } from '../lib/constants';
import type { Etape, Statut } from '../lib/types';
import {
  IconBox, IconCalc, IconChart, IconCheck, IconChevron,
  IconLayers, IconQr, IconStock, IconTruck, IconUpload, IconUsers,
} from '../components/Icons';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">{title}</h2>
      {children}
    </section>
  );
}

function RowLink({ to, icon, title, sub, badge }: {
  to: string; icon: ReactNode; title: string; sub: string; badge?: number;
}) {
  return (
    <Link
      to={to}
      className="flex min-h-[60px] items-center gap-3 rounded border border-gray-200 bg-white px-4 py-3 transition-colors hover:border-brand active:bg-surface"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-surface text-ink">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-ink">{title}</div>
        <div className="truncate text-xs text-gray-500">{sub}</div>
      </div>
      {!!badge && (
        <span className="rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-white">{badge}</span>
      )}
      <IconChevron className="shrink-0 text-gray-400" width={18} height={18} />
    </Link>
  );
}

function Counters() {
  const { data } = useMyTaches();
  return (
    <div className="grid grid-cols-4 gap-2">
      {(['a_faire', 'en_cours', 'termine', 'bloque'] as Statut[]).map((s) => (
        <Link to="/taches" key={s} className={`flex min-h-[72px] flex-col items-center justify-center rounded border p-2 ${STATUT_CLASSES[s]}`}>
          <span className="text-2xl font-bold">{count(data, s)}</span>
          <span className="text-[11px] font-medium">{STATUT_LABELS[s]}</span>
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
    <div className="flex flex-col gap-6">
      <div className="border-l-4 border-brand pl-3">
        <h1 className="font-serif text-2xl font-bold text-ink">{ROLE_LABELS[r]}</h1>
        <p className="text-xs text-gray-500">Suivi de commande et de production · Tenue Pro</p>
      </div>

      {worker && (
        <>
          <Link
            to={`/etape/${r}`}
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Ouvrir mon poste · {STAGE_LABELS[r as Etape]}</div>
              <div className="text-xs text-white/85">Voir et traiter les ordres assignés</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>

          <Section title="Mes tâches">
            <Counters />
            <RowLink to="/taches" icon={<IconCheck />} title="Liste de mes tâches" sub="Historique et ordres en cours" />
            {r === 'semi_fini' && (
              <RowLink to="/scan" icon={<IconQr />} title="Scanner un ticket QR" sub="Mettre à jour le sous-statut d'un bundle" />
            )}
          </Section>
        </>
      )}

      {(r === 'admin' || r === 'responsable') && (
        <>
          <Section title="1 · Chaîne de production">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {STAGES.map((s, idx) => {
                const actifs = stages.data?.filter((o) => o.stage === s && o.status !== 'termine').length ?? 0;
                const bloques = stages.data?.filter((o) => o.stage === s && o.status === 'bloque').length ?? 0;
                return (
                  <Link
                    key={s} to={`/etape/${s}`}
                    className={`flex flex-col justify-between rounded border p-3 transition-colors hover:border-brand ${bloques ? 'border-brand bg-red-50/40' : 'border-gray-200 bg-surface'}`}
                  >
                    <span className="text-[11px] font-semibold text-gray-500">{idx + 1}. {STAGE_LABELS[s]}</span>
                    <div className="mt-2 flex items-baseline justify-between">
                      <span className="text-2xl font-bold text-ink">{actifs}</span>
                      <span className="text-[11px] text-gray-500">{bloques ? `${bloques} bloqué` : 'en cours'}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
            <RowLink to="/ordres" icon={<IconLayers />} title="Suivi des ordres" sub="Assigner, prioriser et consulter l'historique" />
            <RowLink to="/tableau" icon={<IconChart />} title="Tableau de bord" sub="Goulot, retards et débit en direct" />
          </Section>

          <Section title="2 · Commercial & Expédition">
            <RowLink to="/commandes" icon={<IconBox />} title="Commandes" sub="Liste, filtres et suivi par ligne" />
            <RowLink to="/a-expedier" icon={<IconTruck />} title="À expédier" sub="Lignes non expédiées en direct" badge={toShip.data} />
            <RowLink to="/import" icon={<IconUpload />} title="Importer CSV / Excel" sub="Ajouter des commandes depuis le sheet commercial" />
          </Section>

          <Section title="3 · Matières & Stock">
            <RowLink to="/besoin" icon={<IconCalc />} title="Calcul besoin matière" sub="Besoins par commande vs stock disponible" />
            <RowLink to="/matieres" icon={<IconStock />} title="Stock & consommations" sub="Niveaux de stock et consommations par modèle" />
          </Section>

          {r === 'admin' && (
            <Section title="Administration">
              <RowLink to="/equipe" icon={<IconUsers />} title="Équipe & accès" sub="Activer les comptes et attribuer les rôles" />
            </Section>
          )}
        </>
      )}

      {r === 'commercial' && (
        <>
          <Section title="Commandes">
            <RowLink to="/commandes" icon={<IconBox />} title="Suivi des commandes" sub="Rechercher, filtrer et cocher les expéditions" />
            <RowLink to="/import" icon={<IconUpload />} title="Importer CSV / Excel" sub="Importer le sheet commercial" />
          </Section>
          <Section title="Expédition & Besoins">
            <RowLink to="/a-expedier" icon={<IconTruck />} title="À expédier" sub="Lignes restantes en temps réel" badge={toShip.data} />
            <RowLink to="/besoin" icon={<IconCalc />} title="Calcul besoin matière" sub="Consulter les besoins d'une commande" />
          </Section>
        </>
      )}

      {r === 'magasin_expedition' && (
        <Section title="Magasin & Expédition">
          <RowLink to="/a-expedier" icon={<IconTruck />} title="À expédier" sub="Lignes non expédiées en direct" badge={toShip.data} />
          <RowLink to="/matieres" icon={<IconStock />} title="Stock matières" sub="Mettre à jour les quantités disponibles" />
          <RowLink to="/besoin" icon={<IconCalc />} title="Calcul besoin matière" sub="Vérifier les pénuries par commande" />
        </Section>
      )}
    </div>
  );
}
