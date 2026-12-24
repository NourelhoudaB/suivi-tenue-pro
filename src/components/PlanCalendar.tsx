import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { shiftDate, todayDateStr } from '../lib/planJour';
import { formatDate } from '../lib/format';
import type { AppRole, StatutTacheJour } from '../lib/types';
import { Btn, Card } from './ui';

interface CalendarTaskRow {
  id: string;
  date: string;
  statut: StatutTacheJour;
  role_cible: AppRole;
  assigne_a: string | null;
}

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const MONTHS_FR = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIso(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

export function PlanCalendar({
  selectedDate,
  onSelectDate,
  onQuickAddForDate,
  roleFilter = 'all',
  personFilter = 'all',
}: {
  selectedDate: string;
  onSelectDate: (d: string) => void;
  onQuickAddForDate: (d: string) => void;
  roleFilter?: string;
  personFilter?: string;
}) {
  const today = todayDateStr();
  const tomorrow = shiftDate(today, 1);

  const initialYear = parseInt(selectedDate.slice(0, 4), 10) || parseInt(today.slice(0, 4), 10);
  const initialMonth = (parseInt(selectedDate.slice(5, 7), 10) || parseInt(today.slice(5, 7), 10)) - 1;

  const [viewYear, setViewYear] = useState(initialYear);
  const [viewMonth, setViewMonth] = useState(initialMonth);

  useEffect(() => {
    const y = parseInt(selectedDate.slice(0, 4), 10);
    const m = parseInt(selectedDate.slice(5, 7), 10) - 1;
    if (Number.isFinite(y) && Number.isFinite(m) && m >= 0 && m <= 11) {
      setViewYear(y);
      setViewMonth(m);
    }
  }, [selectedDate]);

  const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
  const monthStart = toIso(viewYear, viewMonth, 1);
  const monthEnd = toIso(viewYear, viewMonth, daysInMonth);

  const { data: monthTasks = [] } = useQuery({
    queryKey: ['taches_jour', 'calendar', monthStart, monthEnd],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, date, statut, role_cible, assigne_a')
        .gte('date', monthStart)
        .lte('date', monthEnd)
        .limit(2000);
      if (error) return [] as CalendarTaskRow[];
      return (data ?? []) as CalendarTaskRow[];
    },
  });

  const statsByDay = useMemo(() => {
    const map = new Map<string, { total: number; aFaire: number; enCours: number; termine: number }>();
    for (const t of monthTasks) {
      if (roleFilter !== 'all' && t.role_cible !== roleFilter) continue;
      if (personFilter === 'unassigned' && t.assigne_a) continue;
      if (personFilter !== 'all' && personFilter !== 'unassigned' && t.assigne_a !== personFilter) continue;
      const cur = map.get(t.date) ?? { total: 0, aFaire: 0, enCours: 0, termine: 0 };
      cur.total += 1;
      if (t.statut === 'a_faire') cur.aFaire += 1;
      else if (t.statut === 'en_cours') cur.enCours += 1;
      else if (t.statut === 'termine') cur.termine += 1;
      map.set(t.date, cur);
    }
    return map;
  }, [monthTasks, roleFilter, personFilter]);

  // Offset Monday=0 .. Sunday=6
  const firstDow = (new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [
    ...Array.from({ length: firstDow }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => toIso(viewYear, viewMonth, i + 1)),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  function goMonth(delta: number) {
    const d = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(d.getUTCFullYear());
    setViewMonth(d.getUTCMonth());
  }

  function jumpToDate(iso: string) {
    setViewYear(parseInt(iso.slice(0, 4), 10));
    setViewMonth(parseInt(iso.slice(5, 7), 10) - 1);
    onSelectDate(iso);
  }

  return (
    <Card className="flex flex-col gap-3 border border-gray-200 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => goMonth(-1)}
            className="h-9 w-9 rounded border border-gray-200 bg-white font-bold hover:border-brand"
            aria-label="Mois précédent"
          >
            ◀
          </button>
          <span className="min-w-[140px] text-center font-serif text-base font-bold text-ink">
            {MONTHS_FR[viewMonth]} {viewYear}
          </span>
          <button
            type="button"
            onClick={() => goMonth(1)}
            className="h-9 w-9 rounded border border-gray-200 bg-white font-bold hover:border-brand"
            aria-label="Mois suivant"
          >
            ▶
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => jumpToDate(today)}
            className="min-h-[34px] rounded border border-gray-200 bg-surface px-2.5 font-semibold text-ink hover:border-brand"
          >
            Aujourd&apos;hui
          </button>
          <button
            type="button"
            onClick={() => jumpToDate(tomorrow)}
            className="min-h-[34px] rounded border border-blue-200 bg-blue-50 px-2.5 font-semibold text-blue-900 hover:border-blue-500"
          >
            Demain
          </button>
          <Btn
            type="button"
            onClick={() => onQuickAddForDate(selectedDate)}
            className="!min-h-[34px] px-3 text-xs"
          >
            + Tâche le {formatDate(selectedDate)}
          </Btn>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase text-gray-500">
        {WEEKDAYS.map((w) => (
          <div key={w} className="py-1">{w}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((iso, idx) => {
          if (!iso) return <div key={`empty-${idx}`} className="min-h-[58px] rounded bg-gray-50/50" />;
          const st = statsByDay.get(iso);
          const isSelected = iso === selectedDate;
          const isToday = iso === today;
          const dayNum = parseInt(iso.slice(8, 10), 10);
          return (
            <button
              key={iso}
              type="button"
              onClick={() => onSelectDate(iso)}
              className={`group flex min-h-[60px] flex-col items-start justify-between rounded-lg border p-1.5 text-left transition-colors ${
                isSelected
                  ? 'border-2 border-brand bg-red-50/50 shadow-sm'
                  : isToday
                    ? 'border-blue-400 bg-blue-50/40 hover:border-brand'
                    : 'border-gray-200 bg-white hover:border-gray-400'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span className={`text-xs font-bold ${isSelected ? 'text-brand' : isToday ? 'text-blue-800' : 'text-ink'}`}>
                  {dayNum}
                </span>
                {st && st.total > 0 && (
                  <span className="rounded-full bg-ink px-1.5 text-[10px] font-bold text-white">
                    {st.total}
                  </span>
                )}
              </div>
              {st && st.total > 0 && (
                <div className="mt-1 flex flex-wrap gap-0.5 text-[9px] font-bold">
                  {st.aFaire > 0 && (
                    <span className="rounded bg-gray-200 px-1 text-gray-800" title="À faire">
                      {st.aFaire}
                    </span>
                  )}
                  {st.enCours > 0 && (
                    <span className="rounded bg-orange-200 px-1 text-orange-900" title="En cours">
                      {st.enCours}
                    </span>
                  )}
                  {st.termine > 0 && (
                    <span className="rounded bg-green-200 px-1 text-green-900" title="Terminé">
                      {st.termine}
                    </span>
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-2 text-[11px] text-gray-500">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded bg-gray-300" /> À faire</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded bg-orange-300" /> En cours</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded bg-green-300" /> Terminé</span>
        </div>
        <span>Cliquez sur un jour pour voir ou planifier les tâches</span>
      </div>
    </Card>
  );
}
