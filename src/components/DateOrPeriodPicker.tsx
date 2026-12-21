import { useState } from 'react';
import { shiftDate, todayDateStr } from '../lib/planJour';
import { Input } from './ui';

export type DateFilterMode = 'jour' | 'periode';

export function useDateOrPeriodState(initialDate?: string) {
  const init = initialDate || todayDateStr();
  const [mode, setMode] = useState<DateFilterMode>('jour');
  const [date, setDate] = useState(init);
  const [dateFrom, setDateFrom] = useState(() => shiftDate(init, -6));
  const [dateTo, setDateTo] = useState(init);

  return {
    mode,
    setMode,
    date,
    setDate,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
  };
}

export function DateOrPeriodPicker({
  mode,
  onModeChange,
  date,
  onDateChange,
  dateFrom,
  onDateFromChange,
  dateTo,
  onDateToChange,
}: {
  mode: DateFilterMode;
  onModeChange: (m: DateFilterMode) => void;
  date: string;
  onDateChange: (d: string) => void;
  dateFrom: string;
  onDateFromChange: (d: string) => void;
  dateTo: string;
  onDateToChange: (d: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex overflow-hidden rounded border border-gray-300 bg-white text-[11px] font-semibold">
        <button
          type="button"
          onClick={() => onModeChange('jour')}
          className={`min-h-[36px] px-2.5 transition-colors ${mode === 'jour' ? 'bg-brand text-white' : 'text-ink hover:bg-surface'}`}
        >
          Jour
        </button>
        <button
          type="button"
          onClick={() => onModeChange('periode')}
          className={`min-h-[36px] px-2.5 transition-colors ${mode === 'periode' ? 'bg-brand text-white' : 'text-ink hover:bg-surface'}`}
        >
          Période
        </button>
      </div>
      {mode === 'jour' ? (
        <Input
          type="date"
          value={date}
          onChange={(e) => onDateChange(e.target.value)}
          className="!min-h-[36px] text-xs font-semibold"
          aria-label="Date"
        />
      ) : (
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span className="font-semibold text-gray-500">Du</span>
          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => onDateFromChange(e.target.value)}
            className="!min-h-[36px] text-xs font-semibold"
            aria-label="Date début"
          />
          <span className="font-semibold text-gray-500">au</span>
          <Input
            type="date"
            value={dateTo}
            onChange={(e) => onDateToChange(e.target.value)}
            className="!min-h-[36px] text-xs font-semibold"
            aria-label="Date fin"
          />
        </div>
      )}
    </div>
  );
}
