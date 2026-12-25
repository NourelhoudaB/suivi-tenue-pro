import type { MonthBucket } from '../lib/monthlyArchive';

interface MonthlyArchiveBarProps<T> {
  /** Libellé d'en-tête (ex: "Archives livrées par mois") */
  title?: string;
  buckets: MonthBucket<T>[];
  selectedMonth: string | null;
  onSelectMonth: (monthKey: string | null) => void;
  /** Afficher un bouton "Tous les mois" pour voir toutes les archives à la fois */
  allowAll?: boolean;
  /** Si true, un clic sur le mois déjà actif referme l'archive (repasse à null) */
  toggleable?: boolean;
  /** Libellé du bouton de retour vers les actives quand un mois est sélectionné */
  backLabel?: string;
  compact?: boolean;
}

/**
 * Barre de boutons mensuels pour consulter les commandes / tâches faites et livrées
 * sans encombrer la page active et sans aucune perte d'historique.
 */
export function MonthlyArchiveBar<T>({
  title = 'Archives livrées par mois',
  buckets,
  selectedMonth,
  onSelectMonth,
  allowAll = false,
  toggleable = false,
  backLabel,
  compact = false,
}: MonthlyArchiveBarProps<T>) {
  if (buckets.length === 0) return null;

  const totalCount = buckets.reduce((s, b) => s + b.count, 0);

  return (
    <div
      className={`rounded-xl border border-emerald-200 bg-emerald-50/60 ${
        compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-950">
          <span>📁</span>
          <span>{title}</span>
          <span className="rounded-full bg-emerald-700 px-2 py-0.5 text-[10px] font-bold text-white">
            {totalCount}
          </span>
        </div>
        {backLabel && selectedMonth !== null && (
          <button
            type="button"
            onClick={() => onSelectMonth(null)}
            className="min-h-[28px] rounded-md border border-emerald-300 bg-white px-2.5 text-[11px] font-bold text-emerald-900 transition-colors hover:border-ink hover:text-ink"
          >
            {backLabel}
          </button>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {allowAll && (
          <button
            type="button"
            onClick={() => onSelectMonth('all')}
            className={`min-h-[32px] rounded-lg border px-2.5 text-xs font-bold transition-colors ${
              selectedMonth === 'all'
                ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm'
                : 'border-emerald-200 bg-white text-emerald-950 hover:border-emerald-500'
            }`}
          >
            Tous les mois ({totalCount})
          </button>
        )}
        {buckets.map((b) => {
          const active = selectedMonth === b.key;
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => onSelectMonth(toggleable && active ? null : b.key)}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors ${
                active
                  ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm'
                  : 'border-emerald-200 bg-white text-emerald-950 hover:border-emerald-500'
              }`}
            >
              <span>📅 {b.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-extrabold ${
                  active ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {b.count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
