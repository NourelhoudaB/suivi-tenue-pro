import { useState } from 'react';
import type { MonthBucket } from '../lib/monthlyArchive';

export interface ArchivePdfRequest {
  mode: 'month' | 'period';
  monthKey?: string | null;
  dateFrom?: string;
  dateTo?: string;
}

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
  /** Callback optionnel pour télécharger un PDF d'archive (par mois ou par période Du → Au) */
  onDownloadPdf?: (req: ArchivePdfRequest) => void | Promise<void>;
  pdfBusy?: boolean;
}

/**
 * Barre de boutons mensuels pour consulter et sauvegarder en PDF (par mois ou par période)
 * les commandes / tâches faites et livrées sans encombrer la page active.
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
  onDownloadPdf,
  pdfBusy = false,
}: MonthlyArchiveBarProps<T>) {
  const [showPeriodPdf, setShowPeriodPdf] = useState(false);
  const [dateFrom, setDateFrom] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [dateTo, setDateTo] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });

  if (buckets.length === 0) return null;

  const totalCount = buckets.reduce((s, b) => s + b.count, 0);
  const selectedBucket = selectedMonth && selectedMonth !== 'all'
    ? buckets.find((b) => b.key === selectedMonth) ?? null
    : null;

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

        <div className="flex flex-wrap items-center gap-1.5">
          {onDownloadPdf && (
            <>
              <button
                type="button"
                disabled={pdfBusy}
                onClick={() =>
                  void onDownloadPdf({
                    mode: 'month',
                    monthKey: selectedMonth && selectedMonth !== 'all' ? selectedMonth : 'all',
                  })
                }
                className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-ink px-2.5 text-[11px] font-bold text-white transition-colors hover:bg-gray-800 disabled:opacity-45"
                title="Télécharger le PDF des commandes livrées"
              >
                {pdfBusy
                  ? 'Génération…'
                  : selectedBucket
                    ? `⬇ PDF ${selectedBucket.label}`
                    : '⬇ PDF (tout)'}
              </button>
              <button
                type="button"
                onClick={() => setShowPeriodPdf((v) => !v)}
                className={`inline-flex min-h-[28px] items-center gap-1 rounded-md border px-2.5 text-[11px] font-bold transition-colors ${
                  showPeriodPdf
                    ? 'border-brand bg-brand text-white'
                    : 'border-emerald-300 bg-white text-emerald-950 hover:border-brand hover:text-brand'
                }`}
              >
                📅 PDF par période
              </button>
            </>
          )}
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
      </div>

      {onDownloadPdf && showPeriodPdf && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-white px-2.5 py-2 text-xs">
          <span className="font-bold text-ink">Sauvegarder en PDF :</span>
          <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-600">
            Du
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="min-h-[30px] rounded border border-gray-300 px-2 text-xs font-semibold text-ink"
            />
          </label>
          <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-600">
            Au
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="min-h-[30px] rounded border border-gray-300 px-2 text-xs font-semibold text-ink"
            />
          </label>
          <button
            type="button"
            disabled={pdfBusy || !dateFrom || !dateTo || dateFrom > dateTo}
            onClick={() =>
              void onDownloadPdf({
                mode: 'period',
                dateFrom,
                dateTo,
              })
            }
            className="min-h-[30px] rounded-md bg-brand px-3 text-[11px] font-bold text-white transition-colors hover:bg-brand-dark disabled:opacity-45"
          >
            {pdfBusy ? 'Génération…' : '⬇ Télécharger PDF'}
          </button>
        </div>
      )}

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
