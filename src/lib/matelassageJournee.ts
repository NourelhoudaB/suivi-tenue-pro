import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';
import { TACHE_JOUR_SELECT, todayDateStr } from './planJour';
import type { TacheJour } from './types';

const WORKSHOP_TZ = 'Africa/Tunis';

/** Convertit un timestamp ISO en date locale atelier YYYY-MM-DD (Africa/Tunis). */
export function toWorkshopDateStr(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return todayDateStr(d);
}

/** Date planifiée/envoyée par le responsable (jamais updated_at / last_update_at). */
export function getTaskPlannedDate(task: Pick<TacheJour, 'date' | 'created_at'>): string {
  if (task.date && /^\d{4}-\d{2}-\d{2}$/.test(task.date)) return task.date;
  return toWorkshopDateStr(task.created_at) ?? todayDateStr();
}

/** Bornes UTC ISO pour une journée locale Africa/Tunis (UTC+01:00 sans changement d'heure). */
export function workshopDayUtcBounds(dateStr: string): { startIso: string; endIso: string } {
  const start = new Date(`${dateStr}T00:00:00+01:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

/** Formate une heure locale atelier (HH:mm). */
export function formatWorkshopTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: WORKSHOP_TZ,
  }).format(d);
}

/**
 * Trie "À faire aujourd'hui" :
 * 1. Urgentes (priorite === 'haute') en premier
 * 2. Puis par date/heure d'envoi (created_at), les plus récentes en premier
 */
export function sortMatelassageTodo(list: TacheJour[]): TacheJour[] {
  return [...list].sort((a, b) => {
    const aUrg = a.priorite === 'haute' ? 0 : 1;
    const bUrg = b.priorite === 'haute' ? 0 : 1;
    if (aUrg !== bUrg) return aUrg - bUrg;
    const aDate = getTaskPlannedDate(a);
    const bDate = getTaskPlannedDate(b);
    if (aDate !== bDate) return bDate.localeCompare(aDate);
    return (b.created_at ?? '').localeCompare(a.created_at ?? '');
  });
}

/** Trie "En cours" : urgentes d'abord, puis plus anciennement démarrées en premier. */
export function sortMatelassageEnCours(list: TacheJour[]): TacheJour[] {
  return [...list].sort((a, b) => {
    const aUrg = a.priorite === 'haute' ? 0 : 1;
    const bUrg = b.priorite === 'haute' ? 0 : 1;
    if (aUrg !== bUrg) return aUrg - bUrg;
    return (a.started_at ?? a.created_at ?? '').localeCompare(b.started_at ?? b.created_at ?? '');
  });
}

/** Trie "Terminées" : plus récemment terminées en premier. */
export function sortMatelassageDone(list: TacheJour[]): TacheJour[] {
  return [...list].sort((a, b) =>
    (b.finished_at ?? b.created_at ?? '').localeCompare(a.finished_at ?? a.created_at ?? ''),
  );
}

export interface MatelassageGroupedTasks {
  enCours: TacheJour[];
  aFaireAujourdhui: TacheJour[];
  enRetard: TacheJour[];
  terminees: TacheJour[];
}

/**
 * Regroupe les tâches MATELASSAGE en 4 sections strictement disjointes :
 * 1. En cours (toutes les tâches statut === 'en_cours', quelle que soit leur date)
 * 2. À faire aujourd'hui (ou date/période sélectionnée, non démarrées, urgentes puis plus récentes)
 * 3. En retard (tâches non démarrées et non terminées des jours précédents)
 * 4. Terminées aujourd'hui (ou sur la date/période sélectionnée)
 */
export function groupMatelassageTasks(
  tasks: TacheJour[],
  opts: {
    mode: 'jour' | 'periode';
    date: string;
    dateFrom: string;
    dateTo: string;
    today?: string;
  },
): MatelassageGroupedTasks {
  const today = opts.today ?? todayDateStr();
  const from = opts.dateFrom <= opts.dateTo ? opts.dateFrom : opts.dateTo;
  const to = opts.dateFrom <= opts.dateTo ? opts.dateTo : opts.dateFrom;
  const refDate = opts.mode === 'jour' ? opts.date : today;
  const periodIncludesToday = opts.mode === 'periode' && today >= from && today <= to;

  const enCours: TacheJour[] = [];
  const aFaireAujourdhui: TacheJour[] = [];
  const enRetard: TacheJour[] = [];
  const terminees: TacheJour[] = [];

  for (const t of tasks) {
    // 1. En cours : toujours épinglée en haut, jamais dupliquée dans les autres listes
    if (t.statut === 'en_cours') {
      enCours.push(t);
      continue;
    }

    const plannedDate = getTaskPlannedDate(t);

    // 4. Terminées
    if (t.statut === 'termine') {
      const finishedDate = toWorkshopDateStr(t.finished_at);
      if (opts.mode === 'jour') {
        if (plannedDate === refDate || finishedDate === refDate) {
          terminees.push(t);
        }
      } else {
        const plannedInRange = plannedDate >= from && plannedDate <= to;
        const finishedInRange = finishedDate !== null && finishedDate >= from && finishedDate <= to;
        if (plannedInRange || finishedInRange) {
          terminees.push(t);
        }
      }
      continue;
    }

    // 2 & 3. Non démarrées et non terminées (a_faire, bloque, non_fait)
    if (opts.mode === 'jour') {
      if (plannedDate === refDate) {
        aFaireAujourdhui.push(t);
      } else if (plannedDate < refDate) {
        enRetard.push(t);
      }
      // Les tâches planifiées dans le futur (plannedDate > refDate) ne polluent ni aujourd'hui ni en retard
    } else if (periodIncludesToday) {
      if (plannedDate === today) {
        aFaireAujourdhui.push(t);
      } else if (plannedDate < today && plannedDate >= from) {
        enRetard.push(t);
      } else if (plannedDate > today && plannedDate <= to) {
        aFaireAujourdhui.push(t);
      }
    } else {
      // Période historique ou future ne contenant pas aujourd'hui
      if (plannedDate >= from && plannedDate <= to) {
        aFaireAujourdhui.push(t);
      }
    }
  }

  return {
    enCours: sortMatelassageEnCours(enCours),
    aFaireAujourdhui: sortMatelassageTodo(aFaireAujourdhui),
    enRetard: sortMatelassageTodo(enRetard),
    terminees: sortMatelassageDone(terminees),
  };
}

/**
 * Charge les tâches MATELASSAGE pour "Ma journée" :
 * - En mode Jour : tâches du jour + toutes les tâches non terminées (en cours ou en retard) + tâches terminées ce jour-là
 * - En mode Période : tâches de la période + toutes les tâches actuellement en cours (même d'un jour antérieur)
 */
export function useMatelassageMaJourneeTasks(
  enabled: boolean,
  mode: 'jour' | 'periode',
  date: string,
  dateFrom: string,
  dateTo: string,
  role: 'matelassage' | 'traceur' | 'responsable_impression' = 'matelassage',
) {
  const from = mode === 'jour' ? date : (dateFrom <= dateTo ? dateFrom : dateTo);
  const to = mode === 'jour' ? date : (dateFrom <= dateTo ? dateTo : dateFrom);

  return useQuery({
    queryKey:
      mode === 'jour'
        ? ['taches_jour', `${role}_journee`, 'jour', date]
        : ['taches_jour', `${role}_journee`, 'periode', from, to],
    enabled,
    queryFn: async () => {
      let q = supabase
        .from('taches_jour')
        .select(TACHE_JOUR_SELECT)
        .eq('role_cible', role);

      if (mode === 'jour') {
        const { startIso, endIso } = workshopDayUtcBounds(date);
        q = q.or(
          `date.eq.${date},statut.neq.termine,and(statut.eq.termine,finished_at.gte.${startIso},finished_at.lt.${endIso})`,
        );
      } else {
        const { startIso } = workshopDayUtcBounds(from);
        const { endIso } = workshopDayUtcBounds(to);
        q = q.or(
          `and(date.gte.${from},date.lte.${to}),statut.eq.en_cours,and(statut.eq.termine,finished_at.gte.${startIso},finished_at.lt.${endIso})`,
        );
      }

      const { data, error } = await q
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as unknown as TacheJour[];
    },
  });
}
