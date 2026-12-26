import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { PRESSE_ROLES, ROLE_LABELS } from '../lib/constants';
import type { PresseRole } from '../lib/types';

export interface PresseLoadInfo {
  role: PresseRole;
  label: string;
  nbTaches: number;
  totalPieces: number;
  isLeastLoaded: boolean;
}

/** Calcule la charge par presse (nombre de tâches actives + pièces) et indique la plus libre. */
export function computePresseLoads(
  rows: Array<{
    role_cible?: string | null;
    presse_assignee?: string | null;
    statut?: string | null;
    tache_details?: { quantite_prevue?: number | null } | null;
  }>,
): PresseLoadInfo[] {
  const counts: Record<PresseRole, { nbTaches: number; totalPieces: number }> = {
    presse_1: { nbTaches: 0, totalPieces: 0 },
    presse_2: { nbTaches: 0, totalPieces: 0 },
    presse_3: { nbTaches: 0, totalPieces: 0 },
  };

  for (const r of rows) {
    if (r.statut === 'termine') continue;
    const p = (
      PRESSE_ROLES.includes(r.presse_assignee as PresseRole)
        ? r.presse_assignee
        : PRESSE_ROLES.includes(r.role_cible as PresseRole)
          ? r.role_cible
          : null
    ) as PresseRole | null;
    if (!p) continue;
    counts[p].nbTaches += 1;
    counts[p].totalPieces += Math.max(0, Number(r.tache_details?.quantite_prevue ?? 0));
  }

  let bestRole: PresseRole = 'presse_1';
  let bestScore = Infinity;
  for (const role of PRESSE_ROLES) {
    const score = counts[role].totalPieces * 1000 + counts[role].nbTaches;
    if (score < bestScore) {
      bestScore = score;
      bestRole = role;
    }
  }

  return PRESSE_ROLES.map((role) => ({
    role,
    label: ROLE_LABELS[role],
    nbTaches: counts[role].nbTaches,
    totalPieces: counts[role].totalPieces,
    isLeastLoaded: role === bestRole,
  }));
}

export function usePresseLoads() {
  return useQuery({
    queryKey: ['taches_jour', 'presse_loads'],
    staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, role_cible, presse_assignee, statut, tache_details(quantite_prevue)')
        .neq('statut', 'termine')
        .or('role_cible.in.(presse_1,presse_2,presse_3),presse_assignee.in.(presse_1,presse_2,presse_3)');
      if (error) return computePresseLoads([]);
      return computePresseLoads(
        (data ?? []) as unknown as Array<{
          role_cible?: string | null;
          presse_assignee?: string | null;
          statut?: string | null;
          tache_details?: { quantite_prevue?: number | null } | null;
        }>,
      );
    },
  });
}

export function PresseLoadPicker({
  value,
  onChange,
  disabled = false,
  compact = false,
  label = 'Choisir la Presse (indicateur de charge en direct)',
}: {
  value: PresseRole | '';
  onChange: (presse: PresseRole) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
}) {
  const { data: loads = computePresseLoads([]) } = usePresseLoads();

  return (
    <div className="flex flex-col gap-1.5">
      {label && <span className="text-[11px] font-bold text-gray-600">{label}</span>}
      <div className={`grid gap-1.5 ${compact ? 'grid-cols-3' : 'grid-cols-1 sm:grid-cols-3'}`}>
        {loads.map((p) => {
          const active = value === p.role;
          return (
            <button
              key={p.role}
              type="button"
              disabled={disabled}
              onClick={() => onChange(p.role)}
              className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                active
                  ? 'border-brand bg-brand text-white shadow-sm'
                  : p.isLeastLoaded
                    ? 'border-emerald-400 bg-emerald-50/70 text-emerald-950 hover:border-brand'
                    : 'border-gray-200 bg-white text-ink hover:border-brand'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span className="text-xs font-extrabold">{p.label}</span>
                {p.isLeastLoaded && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                      active ? 'bg-white/20 text-white' : 'bg-emerald-600 text-white'
                    }`}
                  >
                    ★ Plus libre
                  </span>
                )}
              </div>
              <span className={`mt-0.5 text-[11px] font-semibold ${active ? 'text-white/90' : 'text-gray-600'}`}>
                {p.nbTaches} tâche{p.nbTaches > 1 ? 's' : ''} · {p.totalPieces} pcs
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
