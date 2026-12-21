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
      <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100/80 p-0.5 text-[11px] font-semibold">
        <button
          type="button"
          onClick={() => onModeChange('jour')}
          className={`min-h-[32px] rounded-md px-2.5 transition-all ${mode === 'jour' ? 'bg-white text-ink shadow-sm' : 'text-gray-500 hover:text-ink'}`}
        >
          Jour
        </button>
        <button
          type="button"
          onClick={() => onModeChange('periode')}
          className={`min-h-[32px] rounded-md px-2.5 transition-all ${mode === 'periode' ? 'bg-white text-ink shadow-sm' : 'text-gray-500 hover:text-ink'}`}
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
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-medium text-gray-500">Du</span>
          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => onDateFromChange(e.target.value)}
            className="!min-h-[36px] text-xs font-semibold"
            aria-label="Date début"
          />
          <span className="font-medium text-gray-500">au</span>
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
