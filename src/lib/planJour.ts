import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';
import { hasBroderie, hasDTF, ROLE_LABELS, STATUT_JOUR_LABELS } from './constants';
import { calcDurationMinutes, formatTaskDuration } from './format';
import type {
  AppRole, CatalogueProduit, Priorite, RegleWorkflow,
  StatutTacheJour, TacheDetails, TacheJour, TacheModele, TailleQte,
} from './types';

/** Date du jour au format AAAA-MM-JJ (fuseau Africa/Tunis). */
export function todayDateStr(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Tunis',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '01';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function shiftDate(iso: string, deltaDays: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/** Ordre de priorité pour le tri des tâches. */
export const PRIO_ORDER: Record<Priorite, number> = { haute: 1, normale: 2, basse: 3 };

/** Trie les tâches : auto-créées en haut, puis priorité, puis ordre_affichage. */
export function sortTachesJour(list: TacheJour[]): TacheJour[] {
  return [...list].sort((a, b) => {
    const aAuto = a.origine === 'automatique' && a.statut === 'a_faire' ? 0 : 1;
    const bAuto = b.origine === 'automatique' && b.statut === 'a_faire' ? 0 : 1;
    if (aAuto !== bAuto) return aAuto - bAuto;
    if (a.ordre_affichage !== b.ordre_affichage) return a.ordre_affichage - b.ordre_affichage;
    if (PRIO_ORDER[a.priorite] !== PRIO_ORDER[b.priorite]) return PRIO_ORDER[a.priorite] - PRIO_ORDER[b.priorite];
    return a.created_at.localeCompare(b.created_at);
  });
}

/**
 * Logique pure d'enchaînement automatique (miroir exact du trigger Postgres,
 * utilisée aussi par les tests unitaires et les aperçus UI).
 */
export interface ChainedTaskDraft {
  role_cible: AppRole;
  assigne_a: string | null;
  origine: 'automatique';
  origine_note: string;
  tache_parent_id: string;
  titre: string;
  modele: string;
  instructions: string;
  priorite: Priorite;
  ordre_affichage: number;
  details: Partial<TacheDetails>;
}

export function computeNextChainedTask(
  task: Pick<TacheJour, 'id' | 'role_cible' | 'statut' | 'titre' | 'modele' | 'instructions' | 'priorite' | 'tache_details' | 'commandes'>,
  rules: RegleWorkflow[],
  existingChildIds: string[] = [],
): ChainedTaskDraft | null {
  if (task.statut !== 'termine') return null;
  if (existingChildIds.includes(task.id)) return null;
  const rule = rules.find((r) => r.from_role === task.role_cible && r.actif);
  if (!rule) return null;

  const cmdRef = task.commandes?.reference;
  const origine_note = `Créée après ${ROLE_LABELS[task.role_cible]}${cmdRef ? ` de la commande ${cmdRef}` : ''}`;
  const det = task.tache_details;
  const extras: Record<string, string> = { ...(det?.extras ?? {}) };
  if (task.role_cible === 'modeliste') {
    extras.ref_modeliste_tache_id = task.id;
    extras.ref_modeliste_titre = task.titre;
  } else if (task.role_cible === 'traceur') {
    extras.ref_trace_tache_id = task.id;
    extras.ref_trace_titre = task.titre;
  }

  return {
    role_cible: rule.to_role,
    assigne_a: rule.default_assignee,
    origine: 'automatique',
    origine_note,
    tache_parent_id: task.id,
    titre: task.titre,
    modele: task.modele,
    instructions: task.instructions,
    priorite: task.priorite,
    ordre_affichage: -100,
    details: det ? { ...det, extras } : { extras },
  };
}

/** Vérifie si un compte rendu / motif est obligatoire avant validation. */
export function requiresCompteRendu(
  statut: StatutTacheJour,
  quantitePrevue: number,
  quantiteFaite: number | null,
): { required: boolean; reason: string | null } {
  if (statut === 'bloque' || statut === 'non_fait') {
    return { required: true, reason: 'Motif obligatoire pour une tâche bloquée ou non faite.' };
  }
  if (statut === 'termine' && quantiteFaite !== null && quantitePrevue > 0 && quantiteFaite !== quantitePrevue) {
    return { required: true, reason: 'Commentaire conseillé car la quantité faite diffère du plan.' };
  }
  return { required: false, reason: null };
}

/** Calcule les KPI d'une journée pour le Bilan. */
export interface BilanStats {
  total: number;
  terminees: number;
  enCours: number;
  aFaire: number;
  bloquees: number;
  nonFaites: number;
  autoCreees: number;
  tauxRealisation: number;
  qtePrevue: number;
  qteFaite: number;
}

export function computeBilanStats(tasks: TacheJour[]): BilanStats {
  const total = tasks.length;
  const terminees = tasks.filter((t) => t.statut === 'termine').length;
  const enCours = tasks.filter((t) => t.statut === 'en_cours').length;
  const aFaire = tasks.filter((t) => t.statut === 'a_faire').length;
  const bloquees = tasks.filter((t) => t.statut === 'bloque').length;
  const nonFaites = tasks.filter((t) => t.statut === 'non_fait').length;
  const autoCreees = tasks.filter((t) => t.origine === 'automatique').length;
  const tauxRealisation = total > 0 ? Math.round((terminees / total) * 100) : 0;

  let qtePrevue = 0;
  let qteFaite = 0;
  for (const t of tasks) {
    const prev = t.tache_details?.quantite_prevue ?? 0;
    qtePrevue += prev;
    const latestCr = t.comptes_rendus?.[0];
    if (latestCr && latestCr.quantite_faite !== null) {
      qteFaite += latestCr.quantite_faite;
    } else if (t.statut === 'termine') {
      qteFaite += prev;
    }
  }
  return { total, terminees, enCours, aFaire, bloquees, nonFaites, autoCreees, tauxRealisation, qtePrevue, qteFaite };
}

/** Formate un résumé court pour WhatsApp (wa.me). */
export function buildWhatsAppSummary(date: string, tasks: TacheJour[]): string {
  const s = computeBilanStats(tasks);
  const nonRealisees = tasks.filter((t) => t.statut !== 'termine');
  const lines = [
    `*Bilan Tenue Pro – ${date.split('-').reverse().join('/')}*`,
    `Taux de réalisation : *${s.tauxRealisation}%* (${s.terminees}/${s.total} tâches)`,
    `Quantités : ${s.qteFaite} / ${s.qtePrevue} pcs`,
    `Auto-créées : ${s.autoCreees} · Bloquées/Non faites : ${s.bloquees + s.nonFaites}`,
  ];
  if (nonRealisees.length > 0) {
    lines.push('', '*Non réalisées :*');
    for (const t of nonRealisees.slice(0, 12)) {
      const cr = t.comptes_rendus?.[0];
      const motif = cr?.probleme || cr?.commentaire || STATUT_JOUR_LABELS[t.statut];
      lines.push(`- [${ROLE_LABELS[t.role_cible]}] ${t.titre} (${motif})`);
    }
    if (nonRealisees.length > 12) lines.push(`… et ${nonRealisees.length - 12} autre(s).`);
  }
  return lines.join('\n');
}

/** Formate le CSV du bilan journalier (séparateur « ; » compatible Excel FR). */
export function buildBilanCsv(date: string, tasks: TacheJour[]): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['Date', 'Rôle', 'Assigné', 'Titre', 'Modèle', 'Origine', 'Statut', 'Qté prévue', 'Qté faite', 'Durée', 'Problème', 'Commentaire'];
  const rows = tasks.map((t) => {
    const cr = t.comptes_rendus?.[0];
    return [
      date,
      ROLE_LABELS[t.role_cible],
      t.assigne?.full_name ?? 'Non assigné',
      t.titre,
      t.modele,
      t.origine === 'automatique' ? 'Automatique' : 'Manuelle',
      STATUT_JOUR_LABELS[t.statut],
      t.tache_details?.quantite_prevue ?? 0,
      cr?.quantite_faite ?? (t.statut === 'termine' ? t.tache_details?.quantite_prevue ?? 0 : ''),
      formatTaskDuration(t.started_at, t.finished_at),
      cr?.probleme ?? '',
      cr?.commentaire ?? '',
    ].map(esc).join(';');
  });
  return '\uFEFF' + [header.map(esc).join(';'), ...rows].join('\r\n');
}

/** Parse une chaîne "S:10, M:20, L:30" ou "S, M, L" en TailleQte[]. */
export function parseTaillesInput(raw: string): TailleQte[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part) => {
      const [taille, q] = part.split(/[:=]/).map((x) => x.trim());
      const quantite = q ? Math.max(0, Number(q) || 0) : 0;
      return { taille: taille || part, quantite };
    });
}

export function formatTailles(tailles?: TailleQte[]): string {
  if (!tailles?.length) return '';
  return tailles.map((t) => (t.quantite > 0 ? `${t.taille}:${t.quantite}` : t.taille)).join(', ');
}

// ---------- Requêtes Supabase ----------

export const TACHE_JOUR_SELECT = `
  *,
  tache_details(*),
  task_images(*),
  comptes_rendus(*),
  commandes(reference, clients(nom)),
  ordres_production(numero, stage),
  assigne:profiles!taches_jour_assigne_a_fkey(id, full_name, role)
`;

export function useTachesJour(date: string) {
  return useQuery({
    queryKey: ['taches_jour', date],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select(TACHE_JOUR_SELECT)
        .eq('date', date)
        .order('ordre_affichage', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) throw error;
      return sortTachesJour((data ?? []) as unknown as TacheJour[]);
    },
  });
}

/** Tâches d'un rôle pour la date choisie + toutes les tâches non terminées des jours précédents. */
export function useTachesRoleActiveOrDate(role: AppRole, date: string) {
  return useQuery({
    queryKey: ['taches_jour', 'role_active', role, date],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select(TACHE_JOUR_SELECT)
        .eq('role_cible', role)
        .or(`date.eq.${date},statut.neq.termine`)
        .order('ordre_affichage', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) throw error;
      return sortTachesJour((data ?? []) as unknown as TacheJour[]);
    },
  });
}

export function useTachesHistorique(role: AppRole) {
  return useQuery({
    queryKey: ['taches_jour', 'historique', role],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select(TACHE_JOUR_SELECT)
        .eq('role_cible', role)
        .eq('statut', 'termine')
        .order('finished_at', { ascending: false, nullsFirst: false })
        .order('date', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as TacheJour[];
    },
  });
}

export function useReglesWorkflow() {
  return useQuery({
    queryKey: ['regles_workflow'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('regles_workflow')
        .select('*')
        .order('ordre_etape', { ascending: true });
      if (error) throw error;
      return (data ?? []) as RegleWorkflow[];
    },
  });
}

export function useTacheModeles() {
  return useQuery({
    queryKey: ['tache_modeles'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tache_modeles')
        .select('*')
        .order('nom', { ascending: true });
      if (error) throw error;
      return (data ?? []) as TacheModele[];
    },
  });
}

export function useCatalogueProduits(search = '') {
  return useQuery({
    queryKey: ['catalogue_produits', search],
    queryFn: async () => {
      let q = supabase.from('catalogue_produits').select('*').order('titre').limit(500);
      if (search.trim()) q = q.ilike('titre', `%${search.trim()}%`);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as CatalogueProduit[];
    },
  });
}

export type BranchStatus = 'absent' | 'a_faire' | 'en_cours' | 'termine' | 'bloque';

export interface CommandeProgress {
  etapeCourante: string;
  broderieStatut: BranchStatus;
  dtfStatut: BranchStatus;
  hasBothBranches: boolean;
  bothBranchesDone: boolean;
  coupeTerminee: boolean;
  livree: boolean;
}

function summarizeTasksStatus(list: Pick<TacheJour, 'statut'>[]): BranchStatus {
  if (!list.length) return 'absent';
  if (list.some((t) => t.statut === 'bloque' || t.statut === 'non_fait')) return 'bloque';
  if (list.every((t) => t.statut === 'termine')) return 'termine';
  if (list.some((t) => t.statut === 'en_cours' || t.statut === 'termine')) return 'en_cours';
  return 'a_faire';
}

const STEP_ORDER: AppRole[] = [
  'modeliste',
  'traceur',
  'matelassage',
  'coupe',
  'etiquetage',
  'responsable_picage',
  'responsable_broderie',
  'responsable_impression',
  'responsable_stock',
];

/** Calcule l'état courant d'une commande et le statut indépendant de ses branches Broderie / DTF. */
export function computeCommandeProgress(
  tasks: Pick<TacheJour, 'role_cible' | 'statut' | 'tache_details'>[],
  lignes?: { expedie?: boolean }[],
): CommandeProgress {
  const livree = Boolean(lignes && lignes.length > 0 && lignes.every((l) => l.expedie));

  const picageTasks = tasks.filter((t) => t.role_cible === 'responsable_picage');
  const broderieTasks = tasks.filter((t) => t.role_cible === 'responsable_broderie');
  const dtfTasks = tasks.filter((t) => t.role_cible === 'responsable_impression');
  const coupeTasks = tasks.filter((t) => t.role_cible === 'coupe');

  const marquages = tasks.map((t) => t.tache_details?.extras?.type_marquage ?? '');
  const needsBroderie = picageTasks.length > 0 || broderieTasks.length > 0 || marquages.some((m) => hasBroderie(m));
  const needsDTF = dtfTasks.length > 0 || marquages.some((m) => hasDTF(m));

  let broderieStatut: BranchStatus = 'absent';
  if (needsBroderie) {
    if (broderieTasks.length > 0) {
      broderieStatut = summarizeTasksStatus([...picageTasks, ...broderieTasks]);
    } else if (picageTasks.length > 0) {
      const ps = summarizeTasksStatus(picageTasks);
      broderieStatut = ps === 'termine' ? 'en_cours' : ps;
    } else {
      broderieStatut = 'a_faire';
    }
  }

  let dtfStatut: BranchStatus = 'absent';
  if (needsDTF) {
    dtfStatut = dtfTasks.length > 0 ? summarizeTasksStatus(dtfTasks) : 'a_faire';
  }

  const hasBothBranches = needsBroderie && needsDTF;
  const bothBranchesDone = hasBothBranches && broderieStatut === 'termine' && dtfStatut === 'termine';
  const coupeTerminee = coupeTasks.length > 0 && coupeTasks.every((t) => t.statut === 'termine');

  let etapeCourante = 'En attente';
  if (livree) {
    etapeCourante = 'Livrée';
  } else if (tasks.length > 0) {
    const active = tasks.filter((t) => t.statut !== 'termine');
    if (active.length > 0) {
      const activeRoles = [...new Set(active.map((t) => t.role_cible))].sort(
        (a, b) => STEP_ORDER.indexOf(a) - STEP_ORDER.indexOf(b),
      );
      etapeCourante = activeRoles.map((r) => ROLE_LABELS[r]).join(' + ');
    } else if (hasBothBranches && !bothBranchesDone) {
      etapeCourante = 'Personnalisation (en cours)';
    } else {
      const doneRoles = [...new Set(tasks.map((t) => t.role_cible))].sort(
        (a, b) => STEP_ORDER.indexOf(b) - STEP_ORDER.indexOf(a),
      );
      etapeCourante = doneRoles[0] === 'responsable_stock' ? 'Prête / Livraison' : `${ROLE_LABELS[doneRoles[0]]} terminé`;
    }
  }

  return {
    etapeCourante,
    broderieStatut,
    dtfStatut,
    hasBothBranches,
    bothBranchesDone,
    coupeTerminee,
    livree,
  };
}

export interface DepartementBilan {
  role: AppRole;
  label: string;
  total: number;
  terminees: number;
  enCours: number;
  bloquees: number;
  qtePrevue: number;
  qteFaite: number;
  tauxRealisation: number;
  totalMinutes: number;
  avgMinutes: number | null;
  timedCount: number;
}

/** Segmente le bilan par département pour mesurer le réalisé, les durées et fixer des objectifs atteignables. */
export function computeBilanByDepartement(tasks: TacheJour[]): DepartementBilan[] {
  const byRole = new Map<AppRole, TacheJour[]>();
  for (const t of tasks) {
    const arr = byRole.get(t.role_cible) ?? [];
    arr.push(t);
    byRole.set(t.role_cible, arr);
  }
  return [...byRole.entries()]
    .sort(([a], [b]) => STEP_ORDER.indexOf(a) - STEP_ORDER.indexOf(b))
    .map(([role, list]) => {
      const s = computeBilanStats(list);
      let totalMinutes = 0;
      let timedCount = 0;
      for (const t of list) {
        const mins = calcDurationMinutes(t.started_at, t.finished_at);
        if (mins !== null) {
          totalMinutes += mins;
          timedCount += 1;
        }
      }
      return {
        role,
        label: ROLE_LABELS[role],
        total: s.total,
        terminees: s.terminees,
        enCours: s.enCours + s.aFaire,
        bloquees: s.bloquees + s.nonFaites,
        qtePrevue: s.qtePrevue,
        qteFaite: s.qteFaite,
        tauxRealisation: s.tauxRealisation,
        totalMinutes,
        avgMinutes: timedCount > 0 ? Math.round(totalMinutes / timedCount) : null,
        timedCount,
      };
    });
}
