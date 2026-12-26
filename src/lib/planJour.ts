import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';
import { DESTINATION_LABELS, hasBroderie, hasDTF, ROLE_LABELS, STATUT_JOUR_LABELS, STATUT_LIGNE_LABELS } from './constants';
import { calcDurationMinutes, escapeCsvCell, formatTaskDuration } from './format';
import type {
  AppRole, CatalogueProduit, NatureProduction, Priorite, RegleWorkflow,
  StatutLigne, StatutTacheJour, TacheDetails, TacheJour, TacheModele, TailleQte, TaskImage, TypeLigne,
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

/** Ordre de statut : À faire en haut, En cours au milieu, Bloqué/Non fait ensuite, Terminé en bas. */
export const STATUT_JOUR_SORT_ORDER: Record<StatutTacheJour, number> = {
  a_faire: 0,
  en_cours: 1,
  bloque: 2,
  non_fait: 2,
  termine: 3,
};

/** Trie les tâches : À faire en haut (auto en premier), En cours au milieu, Terminé en bas. */
export function sortTachesJour(list: TacheJour[]): TacheJour[] {
  return [...list].sort((a, b) => {
    const aStat = STATUT_JOUR_SORT_ORDER[a.statut] ?? 2;
    const bStat = STATUT_JOUR_SORT_ORDER[b.statut] ?? 2;
    if (aStat !== bStat) return aStat - bStat;
    const aAuto = a.origine === 'automatique' && a.statut === 'a_faire' ? 0 : 1;
    const bAuto = b.origine === 'automatique' && b.statut === 'a_faire' ? 0 : 1;
    if (aAuto !== bAuto) return aAuto - bAuto;
    if (a.ordre_affichage !== b.ordre_affichage) return a.ordre_affichage - b.ordre_affichage;
    if (PRIO_ORDER[a.priorite] !== PRIO_ORDER[b.priorite]) return PRIO_ORDER[a.priorite] - PRIO_ORDER[b.priorite];
    return a.created_at.localeCompare(b.created_at);
  });
}

export interface PltFileItem {
  url: string;
  nom: string;
}

/** Lit la liste de fichiers .plt / .hpgl depuis tache_details.extras (rétrocompatible avec fichier_plt_url unique). */
export function parsePltFiles(extras?: Record<string, string> | null): PltFileItem[] {
  if (!extras) return [];
  const out: PltFileItem[] = [];
  const seen = new Set<string>();
  const add = (url?: string, nom?: string) => {
    const cleanUrl = (url ?? '').trim();
    if (!cleanUrl || seen.has(cleanUrl)) return;
    seen.add(cleanUrl);
    out.push({ url: cleanUrl, nom: (nom ?? '').trim() || 'fichier.plt' });
  };
  if (extras.fichiers_plt) {
    try {
      const parsed = JSON.parse(extras.fichiers_plt);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object' && typeof item.url === 'string') {
            add(item.url, typeof item.nom === 'string' ? item.nom : undefined);
          }
        }
      }
    } catch {
      // ignore invalid JSON and fallback below
    }
  }
  if (extras.fichier_plt_url) {
    add(extras.fichier_plt_url, extras.fichier_plt_nom);
  }
  return out;
}

/** Sérialise la liste de fichiers .plt / .hpgl pour tache_details.extras (maintient aussi fichier_plt_url/nom). */
export function serializePltFiles(files: PltFileItem[]): {
  fichiers_plt: string;
  fichier_plt_url: string;
  fichier_plt_nom: string;
} {
  const clean: PltFileItem[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    const url = (f.url ?? '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    clean.push({ url, nom: (f.nom ?? '').trim() || 'fichier.plt' });
  }
  return {
    fichiers_plt: clean.length > 0 ? JSON.stringify(clean) : '',
    fichier_plt_url: clean[0]?.url ?? '',
    fichier_plt_nom: clean[0]?.nom ?? '',
  };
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

function getLatestCompteRendu(t: TacheJour) {
  const list = t.comptes_rendus ?? [];
  if (list.length <= 1) return list[0];
  let latest = list[0];
  for (let i = 1; i < list.length; i++) {
    if ((list[i].created_at ?? '') > (latest.created_at ?? '')) latest = list[i];
  }
  return latest;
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
    const latestCr = getLatestCompteRendu(t);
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
      const cr = getLatestCompteRendu(t);
      const motif = cr?.probleme || cr?.commentaire || STATUT_JOUR_LABELS[t.statut];
      lines.push(`- [${ROLE_LABELS[t.role_cible]}] ${t.titre} (${motif})`);
    }
    if (nonRealisees.length > 12) lines.push(`… et ${nonRealisees.length - 12} autre(s).`);
  }
  return lines.join('\n');
}

/** Formate le CSV du bilan journalier (séparateur « ; » compatible Excel FR). */
export function buildBilanCsv(date: string, tasks: TacheJour[]): string {
  const header = ['Date', 'Rôle', 'Assigné', 'Titre', 'Modèle', 'Origine', 'Statut', 'Qté prévue', 'Qté faite', 'Durée', 'Problème', 'Commentaire'];
  const rows = tasks.map((t) => {
    const cr = getLatestCompteRendu(t);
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
    ].map(escapeCsvCell).join(';');
  });
  return '\uFEFF' + [header.map(escapeCsvCell).join(';'), ...rows].join('\r\n');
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
  commandes(reference, date_livraison, clients(nom)),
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

/** Tâches sur une période ("du ... au ..."), inclusif. */
export function useTachesPeriode(dateFrom: string, dateTo: string) {
  const from = dateFrom <= dateTo ? dateFrom : dateTo;
  const to = dateFrom <= dateTo ? dateTo : dateFrom;
  return useQuery({
    queryKey: ['taches_jour', 'periode', from, to],
    queryFn: async () => {
      let q = supabase
        .from('taches_jour')
        .select(TACHE_JOUR_SELECT)
        .gte('date', from)
        .lte('date', to)
        .order('date', { ascending: false })
        .order('ordre_affichage', { ascending: true })
        .order('created_at', { ascending: true })
        .limit(1000);
      const { data, error } = await q;
      if (error) throw error;
      return sortTachesJour((data ?? []) as unknown as TacheJour[]);
    },
  });
}

/** Tâches d'un jour OU d'une période ("du ... au ..."), selon le mode choisi. */
export function useTachesJourOuPeriode(
  mode: 'jour' | 'periode',
  date: string,
  dateFrom: string,
  dateTo: string,
) {
  const from = mode === 'jour' ? date : (dateFrom <= dateTo ? dateFrom : dateTo);
  const to = mode === 'jour' ? date : (dateFrom <= dateTo ? dateTo : dateFrom);
  return useQuery({
    queryKey: mode === 'jour' ? ['taches_jour', date] : ['taches_jour', 'periode', from, to],
    queryFn: async () => {
      let q = supabase
        .from('taches_jour')
        .select(TACHE_JOUR_SELECT);
      if (mode === 'jour') {
        q = q.eq('date', date);
      } else {
        q = q.gte('date', from).lte('date', to).order('date', { ascending: false });
      }
      const { data, error } = await q
        .order('ordre_affichage', { ascending: true })
        .order('created_at', { ascending: true })
        .limit(1000);
      if (error) throw error;
      return sortTachesJour((data ?? []) as unknown as TacheJour[]);
    },
  });
}

/** Tâches d'un rôle pour la date choisie (+ non terminées) OU sur une période ("du ... au ..."). */
export function useTachesRoleJourOuPeriode(
  role: AppRole,
  mode: 'jour' | 'periode',
  date: string,
  dateFrom: string,
  dateTo: string,
) {
  const from = mode === 'jour' ? date : (dateFrom <= dateTo ? dateFrom : dateTo);
  const to = mode === 'jour' ? date : (dateFrom <= dateTo ? dateTo : dateFrom);
  return useQuery({
    queryKey: mode === 'jour' ? ['taches_jour', 'role_active', role, date] : ['taches_jour', 'role_periode', role, from, to],
    queryFn: async () => {
      let q = supabase
        .from('taches_jour')
        .select(TACHE_JOUR_SELECT)
        .eq('role_cible', role);
      if (mode === 'jour') {
        q = q.or(`date.eq.${date},statut.neq.termine`);
      } else {
        q = q.gte('date', from).lte('date', to).order('date', { ascending: false });
      }
      const { data, error } = await q
        .order('ordre_affichage', { ascending: true })
        .order('created_at', { ascending: true })
        .limit(1000);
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

export function useCatalogueProduits(search = '', enabled = true) {
  return useQuery({
    queryKey: ['catalogue_produits', search],
    enabled,
    queryFn: async () => {
      let q = supabase.from('catalogue_produits').select('*').order('titre').limit(500);
      if (search.trim()) q = q.ilike('titre', `%${search.trim()}%`);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as CatalogueProduit[];
    },
  });
}

/** Charge toutes les images associées à une liste de commande_id (dédupliquées par URL, JSON-sérialisable pour le cache localStorage). */
export function useCommandeImages(commandeIds: string[]) {
  const key = [...new Set(commandeIds.filter(Boolean))].sort().join(',');
  return useQuery({
    queryKey: ['task_images', 'by_commandes', key],
    enabled: key.length > 0,
    queryFn: async () => {
      const ids = key.split(',');
      const { data, error } = await supabase
        .from('task_images')
        .select('*')
        .in('commande_id', ids)
        .order('created_at', { ascending: true });
      if (error) throw error;
      const map: Record<string, TaskImage[]> = {};
      for (const row of (data ?? []) as TaskImage[]) {
        if (!row.commande_id) continue;
        const arr = map[row.commande_id] ?? [];
        if (!arr.some((x) => x.url === row.url)) arr.push(row);
        map[row.commande_id] = arr;
      }
      return map;
    },
  });
}

/** Fusionne les images de la tâche et celles de la commande (sans doublons d'URL). */
export function mergeTaskAndCommandeImages(taskImages?: TaskImage[], cmdImages?: TaskImage[]): TaskImage[] {
  const out: TaskImage[] = [];
  const seen = new Set<string>();
  for (const im of [...(taskImages ?? []), ...(cmdImages ?? [])]) {
    if (!im?.url || seen.has(im.url)) continue;
    seen.add(im.url);
    out.push(im);
  }
  return out;
}

export type BranchStatus = 'absent' | 'a_faire' | 'en_cours' | 'termine' | 'bloque';

export interface CommandeProgress {
  etapeCourante: string;
  broderieStatut: BranchStatus;
  dtfStatut: BranchStatus;
  hasBothBranches: boolean;
  bothBranchesDone: boolean;
  personnalisationTerminee: boolean;
  coupeTerminee: boolean;
  livree: boolean;
}

const DTF_PERSO_ROLES = new Set<string>([
  'responsable_impression',
  'agent_impression',
  'presse_1',
  'presse_2',
  'presse_3',
]);

/** Déduit la nature de production (réassort stock / personnalisée / mixte) depuis les lignes d'une commande. */
export function inferNatureProductionFromCommande(
  lignes?: Array<{ type_ligne?: TypeLigne | string | null }> | null,
  extras?: Record<string, string> | null,
): NatureProduction | null {
  if (extras?.reassort_stock === '1') return 'reassort_stock';
  if (!lignes || lignes.length === 0) return null;
  let stdCount = 0;
  let persoCount = 0;
  for (const l of lignes) {
    if (l.type_ligne === 'standard') stdCount += 1;
    else persoCount += 1;
  }
  if (stdCount > 0 && persoCount > 0) return 'mixte';
  if (stdCount > 0) return 'reassort_stock';
  if (persoCount > 0) return 'personnalisee';
  return null;
}

/** Résout la nature de production effective d'une tâche (valeur enregistrée > déduction depuis commande/extras). */
export function resolveTaskNatureProduction(
  task: Pick<TacheJour, 'nature_production' | 'tache_details'>,
  cmdLignes?: Array<{ type_ligne?: TypeLigne | string | null }> | null,
): NatureProduction | null {
  if (
    task.nature_production === 'reassort_stock' ||
    task.nature_production === 'personnalisee' ||
    task.nature_production === 'mixte'
  ) {
    return task.nature_production;
  }
  return inferNatureProductionFromCommande(cmdLignes, task.tache_details?.extras);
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
  'presse_1',
  'presse_2',
  'presse_3',
  'agent_impression',
  'finition',
  'responsable_stock',
];

/** Calcule l'état courant d'une commande et le statut indépendant de ses branches Broderie / DTF. */
const SEQUENTIAL_PROD_ROLES: AppRole[] = [
  'modeliste',
  'traceur',
  'matelassage',
  'coupe',
  'etiquetage',
  'chef_chaine_1',
  'chef_chaine_2',
  'responsable_rd_express',
];

/**
 * Formate les étapes actives en ne gardant qu'UNE seule étape séquentielle
 * (la plus avancée : jamais "Modéliste + Traceur"), complétée le cas échéant
 * par les branches parallèles de personnalisation (DTF / Picage / Broderie).
 */
function formatActiveStageRoles(roles: AppRole[]): string {
  const unique = [...new Set(roles)];
  const seqRoles = unique
    .filter((r) => SEQUENTIAL_PROD_ROLES.includes(r))
    .sort((a, b) => SEQUENTIAL_PROD_ROLES.indexOf(a) - SEQUENTIAL_PROD_ROLES.indexOf(b));
  const parallelRoles = unique
    .filter((r) => !SEQUENTIAL_PROD_ROLES.includes(r))
    .sort((a, b) => STEP_ORDER.indexOf(a) - STEP_ORDER.indexOf(b));

  const picked: AppRole[] = [];
  if (seqRoles.length > 0) {
    picked.push(seqRoles[seqRoles.length - 1]);
  }
  picked.push(...parallelRoles);
  return picked.map((r) => ROLE_LABELS[r]).join(' + ');
}

export function computeCommandeProgress(
  tasks: Pick<TacheJour, 'role_cible' | 'statut' | 'tache_details' | 'etat_perso'>[],
  lignes?: { expedie?: boolean }[],
): CommandeProgress {
  const livree = Boolean(lignes && lignes.length > 0 && lignes.every((l) => l.expedie));

  const picageTasks = tasks.filter((t) => t.role_cible === 'responsable_picage');
  const broderieTasks = tasks.filter((t) => t.role_cible === 'responsable_broderie');
  const dtfTasks = tasks.filter((t) => DTF_PERSO_ROLES.has(t.role_cible));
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
  const hasAnyPersoTask = broderieTasks.length > 0 || dtfTasks.length > 0;
  const allBranchesDone =
    (needsBroderie || needsDTF) &&
    (!needsBroderie || broderieStatut === 'termine') &&
    (!needsDTF || dtfStatut === 'termine');
  const personnalisationTerminee =
    (hasAnyPersoTask && allBranchesDone) ||
    tasks.some((t) => (t.role_cible === 'responsable_broderie' || DTF_PERSO_ROLES.has(t.role_cible)) && t.etat_perso === 'termine' && allBranchesDone);
  const coupeTerminee = coupeTasks.length > 0 && coupeTasks.every((t) => t.statut === 'termine');

  let etapeCourante = 'En attente';
  if (livree) {
    etapeCourante = 'Livrée';
  } else if (tasks.length > 0) {
    const active = tasks.filter((t) => t.statut !== 'termine');
    if (active.length > 0) {
      etapeCourante = formatActiveStageRoles(active.map((t) => t.role_cible));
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
    personnalisationTerminee,
    coupeTerminee,
    livree,
  };
}

export type TypeCommande = 'standard' | 'personnalise' | 'mixte';

export interface LigneSuiviInput {
  id: string;
  taille: string;
  couleur: string;
  quantite: number;
  expedie?: boolean;
  type_ligne?: TypeLigne;
  statut_ligne?: StatutLigne;
  qte_reservee?: number;
  qte_manquante?: number;
  modele_base_type?: string | null;
  modeles?: { nom: string } | null;
}

export interface LigneProgress {
  id: string;
  article: string;
  taille: string;
  couleur: string;
  quantite: number;
  typeLigne: TypeLigne;
  etape: string;
  pret: boolean;
  livree: boolean;
  bloquee: boolean;
  enRupture?: boolean;
  qteReservee?: number;
  qteManquante?: number;
  motifBlocage?: string;
}

/** Rôles de personnalisation / préparation qui ne signifient PAS à eux seuls que la commande est en production. */
const NON_PRODUCTION_DISPATCH_ROLES = new Set<string>([
  'responsable_impression',
  'agent_impression',
  'presse_1',
  'presse_2',
  'presse_3',
  'responsable_picage',
  'responsable_broderie',
  'graphiste',
  'responsable_stock',
]);

/**
 * Une commande est en attente chez Ordo tant qu'elle n'est ni livrée/terminée,
 * ni affectée à une chaîne, et qu'elle n'a encore été envoyée vers aucun poste
 * de production atelier (Traceur, Matelassage, Coupe, Étiquetage, Chaînes, R&D Express)
 * ni attribuée/démarrée chez un Modéliste.
 * Les tâches de personnalisation seules (DTF, Picage, Broderie) ou un Modéliste
 * non attribué/non démarré ne la font PAS passer en production.
 */
export function isCommandeEnAttenteOrdo(
  cmd: { statut: string; chaine_production?: string | null },
  tasks: Array<{ role_cible?: string | null; statut: string; assigne_a?: string | null; started_at?: string | null }>,
  livree = false,
): boolean {
  if (livree || cmd.statut === 'termine') return false;
  if (cmd.chaine_production) return false;
  // Ne pas se fier à cmd.statut === 'en_cours' car un démarrage DTF/Picage/Broderie
  // peut passer commandes.statut à 'en_cours' avant tout dispatch production par Ordo.
  return !tasks.some((t) => {
    const role = t.role_cible ?? '';
    if (role && NON_PRODUCTION_DISPATCH_ROLES.has(role)) return false;
    // Pour Modéliste : n'est en production que si attribué à un modéliste ou démarré/avancé
    if (role === 'modeliste') {
      return t.assigne_a != null || t.statut !== 'a_faire' || t.started_at != null;
    }
    // Pour tout autre poste de production (Traceur, Matelassage, Coupe, Étiquetage, Chaîne 1/2, R&D Express) :
    // dès que la tâche existe (envoyée par Ordo ou étape amont), la commande est en production
    return true;
  });
}

/** Extrait le motif de blocage réel d'une tâche bloquée (depuis comptes_rendus). */
export function getTaskBlockingMotif(
  t: { statut: string; comptes_rendus?: Array<{ probleme?: string | null; commentaire?: string | null }> | null },
): string {
  if (t.statut !== 'bloque' && t.statut !== 'non_fait') return '';
  const crs = t.comptes_rendus ?? [];
  for (let i = crs.length - 1; i >= 0; i--) {
    const p = (crs[i]?.probleme ?? '').trim();
    if (p) return p;
    const c = (crs[i]?.commentaire ?? '').trim();
    if (c) return c;
  }
  return '';
}

/** Une tâche n'est considérée bloquée que si un motif de blocage est renseigné. */
export function isTaskBlockedWithMotif(
  t: { statut: string; comptes_rendus?: Array<{ probleme?: string | null; commentaire?: string | null }> | null },
): boolean {
  return Boolean(getTaskBlockingMotif(t));
}

export interface CommandeDetailedProgress {
  typeCommande: TypeCommande;
  lignes: LigneProgress[];
  totalLignes: number;
  pretesCount: number;
  livreesCount: number;
  rupturesCount: number;
  enModelisationCount: number;
  bloqueesCount: number;
  resume: string;
}

function inferLineType(l: LigneSuiviInput): TypeLigne {
  if (l.type_ligne === 'standard' || l.type_ligne === 'personnalise') return l.type_ligne;
  const nom = (l.modeles?.nom ?? '').toLowerCase();
  if (nom.includes('personnalis')) return 'personnalise';
  return 'personnalise';
}

function matchTasksForLine<T extends Pick<TacheJour, 'role_cible' | 'statut' | 'modele' | 'tache_details'>>(
  tasks: T[],
  l: LigneSuiviInput,
): T[] {
  const byId = tasks.filter((t) => t.tache_details?.extras?.commande_ligne_id === l.id);
  if (byId.length > 0) return byId;
  const art = (l.modeles?.nom ?? '').trim().toLowerCase();
  if (!art) return tasks;
  const byArt = tasks.filter((t) => {
    const m = (t.modele ?? '').trim().toLowerCase();
    return m === art || m.includes(art) || art.includes(m);
  });
  return byArt.length > 0 ? byArt : tasks;
}

/** Calcule l'état détaillé par ligne (standard vs personnalisé) puis l'état global d'une commande. */
export function computeCommandeDetailedProgress(
  tasks: Array<Pick<TacheJour, 'role_cible' | 'statut' | 'modele' | 'tache_details'> & { comptes_rendus?: Array<{ probleme?: string | null; commentaire?: string | null }> | null }>,
  lignes: LigneSuiviInput[] = [],
  chaineProduction?: string | null,
): CommandeDetailedProgress {
  const stdCount = lignes.filter((l) => inferLineType(l) === 'standard').length;
  const persoCount = lignes.length - stdCount;
  const typeCommande: TypeCommande =
    stdCount > 0 && persoCount > 0 ? 'mixte' : stdCount > 0 ? 'standard' : 'personnalise';

  const detailed: LigneProgress[] = lignes.map((l) => {
    const typeLigne = inferLineType(l);
    const article = l.modeles?.nom ?? 'Article';
    const lineTasks = matchTasksForLine(tasks, l);
    const blockedTask = lineTasks.find((t) => isTaskBlockedWithMotif(t));

    if (l.expedie || l.statut_ligne === 'livre') {
      return {
        id: l.id,
        article,
        taille: l.taille,
        couleur: l.couleur,
        quantite: l.quantite,
        typeLigne,
        etape: 'Livré',
        pret: true,
        livree: true,
        bloquee: false,
        enRupture: false,
        qteReservee: l.quantite,
        qteManquante: 0,
      };
    }

    if (typeLigne === 'standard') {
      const st = l.statut_ligne ?? 'a_reserver';
      const reassortTasks = lineTasks.filter((t) => t.tache_details?.extras?.reassort_stock === '1' || t.role_cible === 'traceur');
      if (st === 'reserve' || st === 'disponible') {
        const resQte = (l.qte_reservee ?? 0) > 0 ? l.qte_reservee! : l.quantite;
        return {
          id: l.id,
          article,
          taille: l.taille,
          couleur: l.couleur,
          quantite: l.quantite,
          typeLigne,
          etape: STATUT_LIGNE_LABELS[st] ?? 'Réservé',
          pret: true,
          livree: false,
          bloquee: Boolean(blockedTask),
          enRupture: false,
          qteReservee: resQte,
          qteManquante: 0,
          motifBlocage: blockedTask ? getTaskBlockingMotif(blockedTask) : undefined,
        };
      }
      if (st === 'en_rupture' || st === 'reassort_en_cours') {
        const activeReassort = reassortTasks.find((t) => t.statut !== 'termine');
        const allReassortDone = reassortTasks.length > 0 && reassortTasks.every((t) => t.statut === 'termine');
        if (allReassortDone) {
          return {
            id: l.id,
            article,
            taille: l.taille,
            couleur: l.couleur,
            quantite: l.quantite,
            typeLigne,
            etape: 'Disponible',
            pret: true,
            livree: false,
            bloquee: Boolean(blockedTask),
            enRupture: false,
            qteReservee: l.quantite,
            qteManquante: 0,
            motifBlocage: blockedTask ? getTaskBlockingMotif(blockedTask) : undefined,
          };
        }
        const qteRes = Math.max(0, l.qte_reservee ?? 0);
        const qteManq = (l.qte_manquante ?? 0) > 0 ? l.qte_manquante! : Math.max(0, l.quantite - qteRes);
        const partialLabel =
          qteRes > 0 && qteManq > 0
            ? `Partiel (${qteRes} rés., manque ${qteManq})`
            : null;
        const etape = activeReassort
          ? `Réassort (${ROLE_LABELS[activeReassort.role_cible]})${partialLabel ? ` · ${partialLabel}` : ''}`
          : partialLabel
            ? partialLabel
            : st === 'reassort_en_cours'
              ? 'Réassort en cours'
              : 'En rupture';
        // Une rupture de stock ne bloque PAS la commande : le blocage dépend uniquement du motif de blocage.
        return {
          id: l.id,
          article,
          taille: l.taille,
          couleur: l.couleur,
          quantite: l.quantite,
          typeLigne,
          etape,
          pret: false,
          livree: false,
          bloquee: Boolean(blockedTask),
          enRupture: true,
          qteReservee: qteRes,
          qteManquante: qteManq,
          motifBlocage: blockedTask ? getTaskBlockingMotif(blockedTask) : undefined,
        };
      }
      return {
        id: l.id,
        article,
        taille: l.taille,
        couleur: l.couleur,
        quantite: l.quantite,
        typeLigne,
        etape: STATUT_LIGNE_LABELS[st] ?? 'À réserver',
        pret: false,
        livree: false,
        bloquee: Boolean(blockedTask),
        enRupture: false,
        qteReservee: l.qte_reservee ?? 0,
        qteManquante: l.qte_manquante ?? 0,
        motifBlocage: blockedTask ? getTaskBlockingMotif(blockedTask) : undefined,
      };
    }

    // Ligne personnalisée : suit les étapes existantes (Modéliste -> Traceur -> Matelassage -> Coupe -> Étiquetage -> Broderie/DTF -> Chaîne -> Livré)
    const active = lineTasks.filter((t) => t.statut !== 'termine');
    let etape = 'Modéliste';
    let pret = false;

    if (active.length > 0) {
      etape = formatActiveStageRoles(active.map((t) => t.role_cible));
    } else if (lineTasks.length > 0) {
      const doneRoles = [...new Set(lineTasks.map((t) => t.role_cible))].sort(
        (a, b) => STEP_ORDER.indexOf(b) - STEP_ORDER.indexOf(a),
      );
      if (doneRoles[0] === 'responsable_stock') {
        etape = 'Prête / Livraison';
        pret = true;
      } else if (doneRoles[0] === 'etiquetage' && chaineProduction) {
        etape = DESTINATION_LABELS[chaineProduction] ?? chaineProduction;
        pret = true;
      } else {
        etape = `${ROLE_LABELS[doneRoles[0]]} terminé`;
      }
    }

    return {
      id: l.id,
      article,
      taille: l.taille,
      couleur: l.couleur,
      quantite: l.quantite,
      typeLigne,
      etape,
      pret,
      livree: false,
      bloquee: Boolean(blockedTask),
      enRupture: false,
      motifBlocage: blockedTask ? getTaskBlockingMotif(blockedTask) : undefined,
    };
  });

  const totalLignes = detailed.length;
  const pretesCount = detailed.filter((l) => l.pret || l.livree).length;
  const livreesCount = detailed.filter((l) => l.livree).length;
  const rupturesCount = detailed.filter((l) => l.enRupture).length;
  const enModelisationCount = detailed.filter((l) => l.typeLigne === 'personnalise' && l.etape.toLowerCase().includes('modéliste')).length;
  const bloqueesCount = detailed.filter((l) => l.bloquee).length;

  const parts: string[] = [];
  if (totalLignes > 0) {
    if (livreesCount === totalLignes) {
      parts.push(`${livreesCount}/${totalLignes} livrée(s)`);
    } else {
      parts.push(`${pretesCount}/${totalLignes} ligne(s) prête(s)`);
      if (rupturesCount > 0) parts.push(`${rupturesCount} en rupture`);
      if (enModelisationCount > 0) parts.push(`${enModelisationCount} en modélisation`);
      if (bloqueesCount > 0) parts.push(`${bloqueesCount} bloquée(s)`);
    }
  } else {
    parts.push('Aucune ligne');
  }

  return {
    typeCommande,
    lignes: detailed,
    totalLignes,
    pretesCount,
    livreesCount,
    rupturesCount,
    enModelisationCount,
    bloqueesCount,
    resume: parts.join(', '),
  };
}

export interface DepartementTaskItem {
  id: string;
  commandeRef: string;
  titre: string;
  quantitePrevue: number;
  quantiteFaite: number;
  statut: StatutTacheJour;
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
  faitesItems: DepartementTaskItem[];
  nonFaitesItems: DepartementTaskItem[];
}

export const ALL_BILAN_DEPARTEMENTS: AppRole[] = [
  'modeliste',
  'traceur',
  'matelassage',
  'coupe',
  'etiquetage',
  'responsable_picage',
  'responsable_broderie',
  'responsable_impression',
  'responsable_rd_express',
  'responsable_stock',
];

/** Segmente le bilan par département : affiche TOUS les départements avec détail Fait vs Non fait par commande et quantité. */
export function computeBilanByDepartement(tasks: TacheJour[], includeAllDepts = false): DepartementBilan[] {
  const byRole = new Map<AppRole, TacheJour[]>();
  if (includeAllDepts) {
    for (const r of ALL_BILAN_DEPARTEMENTS) byRole.set(r, []);
  }
  for (const t of tasks) {
    const arr = byRole.get(t.role_cible) ?? [];
    arr.push(t);
    byRole.set(t.role_cible, arr);
  }
  const orderIdx = (r: AppRole) => {
    const i = ALL_BILAN_DEPARTEMENTS.indexOf(r);
    return i === -1 ? 999 : i;
  };
  return [...byRole.entries()]
    .sort(([a], [b]) => orderIdx(a) - orderIdx(b))
    .map(([role, list]) => {
      const s = computeBilanStats(list);
      let totalMinutes = 0;
      let timedCount = 0;
      const faitesItems: DepartementTaskItem[] = [];
      const nonFaitesItems: DepartementTaskItem[] = [];

      for (const t of list) {
        const mins = calcDurationMinutes(t.started_at, t.finished_at);
        if (mins !== null) {
          totalMinutes += mins;
          timedCount += 1;
        }
        const prev = t.tache_details?.quantite_prevue ?? 0;
        const cr = t.comptes_rendus?.[0];
        const faite = cr?.quantite_faite ?? (t.statut === 'termine' ? prev : 0);
        const item: DepartementTaskItem = {
          id: t.id,
          commandeRef: t.tache_details?.extras?.commande_ref || t.commandes?.reference || '',
          titre: t.titre,
          quantitePrevue: prev,
          quantiteFaite: faite,
          statut: t.statut,
        };
        if (t.statut === 'termine') faitesItems.push(item);
        else nonFaitesItems.push(item);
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
        faitesItems,
        nonFaitesItems,
      };
    });
}
