import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import {
  computeCommandeDetailedProgress,
  computeCommandeProgress,
  getTaskBlockingMotif,
  isCommandeEnAttenteOrdo,
  isTaskBlockedWithMotif,
  todayDateStr,
  useCommandeImages,
  type BranchStatus,
} from '../lib/planJour';
import {
  DESTINATION_LABELS,
  EMPLACEMENTS_PERSO,
  isRdOrExpress,
  parseProvenances,
  PROVENANCE_COMMANDE_OPTIONS,
  ROLE_LABELS,
  STATUT_COMMERCIAL_CLASSES,
  STATUT_COMMERCIAL_LABELS,
  STATUT_COMMERCIAL_OPTIONS,
  STATUT_LIGNE_CLASSES,
  STATUT_LIGNE_LABELS,
  STATUT_LIVRAISON_CLASSES,
  STATUT_LIVRAISON_LABELS,
  STATUT_LIVRAISON_OPTIONS,
  TYPES_MARQUAGE,
} from '../lib/constants';
import { generateBonCommandePdf } from '../lib/bonCommandePdf';
import { generateArchiveCommandesPdf } from '../lib/archiveCommandesPdf';
import { formatSpecsSummary } from '../lib/articleSpecs';
import { formatDate, formatDateTime, matchesOrderSearch } from '../lib/format';
import { formatMonthLabel, getMonthKey, groupByMonth, resolveCommandeDeliveryDate } from '../lib/monthlyArchive';
import { getActiveClientPhone } from '../lib/phone';
import type { ArticleSpecs, DemandeManqueOrdo, StatutCommercialCommande, StatutLigne, StatutLivraisonCommande, SurplusDestination, TacheJour, TypeLigne } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ImageThumbs } from '../components/ImagePicker';
import { ArticlePicker } from '../components/ArticlePicker';
import { ArticleSpecsBadges } from '../components/ArticleSpecsBadges';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { CommandeAlertesChangementBlock } from '../components/CommandeAlertesChangementBlock';
import { ClientPaletteEditor } from '../components/ClientPaletteBlock';
import { CommandeConceptionsLogoSection } from '../components/ConceptionsLogoBlock';
import { StockReceptionsPanel } from '../components/StockReceptionsPanel';
import { MonthlyArchiveBar, type ArchivePdfRequest } from '../components/MonthlyArchiveBar';
import DevisCommandeModal, { type DevisSourceCommande } from '../components/DevisCommandeModal';
import { ProvenancePickerModal } from '../components/ProvenancePickerModal';
import { useToast } from '../components/Toast';

const TAILLES_EDIT_RAPIDES = ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'T1', 'T2', 'T3', 'Standard'];

interface CommandeSuiviRow {
  id: string;
  client_id?: string | null;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  statut: string;
  statut_commercial?: StatutCommercialCommande | null;
  statut_livraison?: StatutLivraisonCommande | null;
  provenance?: string | null;
  notes: string | null;
  commercial_nom: string | null;
  suivi_par?: string | null;
  est_urgent?: boolean;
  chaine_production: string | null;
  rd_express_travail_fait?: boolean;
  rd_express_finition?: boolean;
  last_update_at?: string | null;
  last_update_by?: string | null;
  last_update_role?: string | null;
  last_update_summary?: string | null;
  clients?: {
    nom: string;
    telephone?: string | null;
    telephone_secours?: string | null;
    telephone_hors_service?: boolean | null;
    telephone_secours_hors_service?: boolean | null;
    contact_partage_note?: string | null;
  } | null;
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    article_id?: string | null;
    specs?: ArticleSpecs | null;
    article_texte_origine?: string | null;
    articles_referentiel?: { id: string; nom_officiel: string; image_url?: string } | null;
    quantite_a_produire?: number | null;
    surplus_destination?: SurplusDestination | null;
    motif_ecart_production?: string | null;
    ordo_confirme_at?: string | null;
    ordo_confirme_by?: string | null;
    expedie: boolean;
    expedie_at?: string | null;
    type_ligne?: TypeLigne;
    statut_ligne?: StatutLigne;
    qte_reservee?: number;
    qte_manquante?: number;
    reservation_id?: string | null;
    modele_base_type?: string | null;
    rd_express_qte_recue?: number;
    rd_express_qte_faite?: number;
    rd_express_qte_finition?: number;
    rd_express_en_pause?: boolean;
    rd_express_pause_pour_ref?: string;
    modeles?: { nom: string } | null;
  }[];
}

const STAGE_ORDER: Record<string, number> = {
  modeliste: 1,
  traceur: 2,
  matelassage: 3,
  coupe: 4,
  etiquetage: 5,
  responsable_picage: 6,
  responsable_broderie: 7,
  responsable_impression: 8,
  presse_1: 8.1,
  presse_2: 8.2,
  presse_3: 8.3,
  agent_impression: 8.5,
  chef_chaine_1: 9,
  chef_chaine_2: 10,
  responsable_rd_express: 11,
  finition: 11.5,
  responsable_stock: 12,
};

const STAGE_SHORT_LABELS: Record<string, string> = {
  modeliste: 'Modéliste',
  traceur: 'Traceur',
  matelassage: 'Matelassage',
  coupe: 'Coupe',
  etiquetage: 'Étiquetage',
  responsable_picage: 'Picage',
  responsable_broderie: 'Broderie',
  responsable_impression: 'Impression DTF',
  presse_1: 'Presse 1',
  presse_2: 'Presse 2',
  presse_3: 'Presse 3',
  agent_impression: 'Agent Impression',
  chef_chaine_1: 'Chaîne 1',
  chef_chaine_2: 'Chaîne 2',
  responsable_rd_express: 'R&D / Express',
  finition: 'Contrôle',
  responsable_stock: 'Stock',
};

interface AggregatedStage {
  role: string;
  label: string;
  total: number;
  done: number;
  inProgress: number;
  blocked: number;
  status: 'termine' | 'en_cours' | 'bloque' | 'a_faire';
}

function aggregateStages(
  tasks: Array<Pick<TacheJour, 'role_cible' | 'statut'> & { comptes_rendus?: Array<{ probleme?: string | null; commentaire?: string | null }> | null }>,
): AggregatedStage[] {
  const byRole = new Map<string, Array<Pick<TacheJour, 'role_cible' | 'statut'> & { comptes_rendus?: Array<{ probleme?: string | null; commentaire?: string | null }> | null }>>();
  for (const t of tasks) {
    const list = byRole.get(t.role_cible) ?? [];
    list.push(t);
    byRole.set(t.role_cible, list);
  }
  return [...byRole.entries()]
    .sort(([a], [b]) => (STAGE_ORDER[a] ?? 99) - (STAGE_ORDER[b] ?? 99))
    .map(([role, list]) => {
      const total = list.length;
      const done = list.filter((t) => t.statut === 'termine').length;
      const inProgress = list.filter((t) => t.statut === 'en_cours').length;
      const blocked = list.filter((t) => isTaskBlockedWithMotif(t)).length;
      const status: AggregatedStage['status'] =
        blocked > 0
          ? 'bloque'
          : done === total
            ? 'termine'
            : inProgress > 0 || done > 0
              ? 'en_cours'
              : 'a_faire';
      return {
        role,
        label: STAGE_SHORT_LABELS[role] ?? ROLE_LABELS[role as keyof typeof ROLE_LABELS] ?? role,
        total,
        done,
        inProgress,
        blocked,
        status,
      };
    });
}

const BRANCH_LABELS: Record<BranchStatus, string> = {
  absent: '—',
  a_faire: 'À faire',
  en_cours: 'En cours',
  termine: 'Terminé ✔',
  bloque: 'Bloqué ⚠',
};

const BRANCH_CLASSES: Record<BranchStatus, string> = {
  absent: 'bg-gray-100 text-gray-400 border-gray-200',
  a_faire: 'bg-gray-100 text-gray-700 border-gray-300',
  en_cours: 'bg-orange-100 text-orange-800 border-orange-300',
  termine: 'bg-green-100 text-green-800 border-green-400',
  bloque: 'bg-red-50 text-brand border-brand',
};

interface ParsedNoteArticle {
  nom: string;
  marquage?: string;
  emplacement?: string;
  logo?: string;
  dim?: string;
  autres: string[];
}

function parseOrderNotesSuivi(notes: string | null): { urgence: string | null; items: ParsedNoteArticle[] } {
  if (!notes) return { urgence: null, items: [] };
  let urgence: string | null = null;
  const items: ParsedNoteArticle[] = [];
  for (const rawPart of notes.split(' | ').map((s) => s.trim()).filter(Boolean)) {
    if (/^urgence\s*:/i.test(rawPart)) {
      urgence = rawPart.replace(/^urgence\s*:\s*/i, '').trim();
      continue;
    }
    const m = rawPart.match(/^(.+?)\s*\((.+)\)$/);
    const nom = m ? m[1].trim() : rawPart;
    const body = m ? m[2].trim() : '';
    const item: ParsedNoteArticle = { nom, autres: [] };
    if (body) {
      for (const seg of body.split(' · ').map((s) => s.trim()).filter(Boolean)) {
        if (/^(dtf|broderie|impression|sans marquage)/i.test(seg) && !item.marquage) {
          item.marquage = seg;
        } else if (/^emplacement\s*:/i.test(seg)) {
          item.emplacement = seg.replace(/^emplacement\s*:\s*/i, '').trim();
        } else if (/^texte\/logo\s*:/i.test(seg)) {
          item.logo = seg.replace(/^texte\/logo\s*:/i, '').trim();
        } else if (/^dim\s*:/i.test(seg)) {
          item.dim = seg.replace(/^dim\s*:/i, '').trim();
        } else {
          item.autres.push(seg);
        }
      }
    }
    items.push(item);
  }
  return { urgence, items };
}

function splitNotesAndDelai(notes: string | null): { baseNotes: string; noteDelai: string } {
  if (!notes) return { baseNotes: '', noteDelai: '' };
  let noteDelai = '';
  const kept: string[] = [];
  for (const rawPart of notes.split(' | ').map((s) => s.trim()).filter(Boolean)) {
    if (/^urgence\s*:/i.test(rawPart)) {
      noteDelai = rawPart.replace(/^urgence\s*:\s*/i, '').trim();
    } else {
      kept.push(rawPart);
    }
  }
  return { baseNotes: kept.join(' | '), noteDelai };
}

function joinNotesAndDelai(baseNotes: string, noteDelai: string): string | null {
  const parts = baseNotes
    .split(' | ')
    .map((s) => s.trim())
    .filter((s) => s && !/^urgence\s*:/i.test(s));
  const cleanDelai = noteDelai.trim();
  if (cleanDelai) parts.push(`Urgence : ${cleanDelai}`);
  return parts.length > 0 ? parts.join(' | ') : null;
}

export function CommandesStatusTable({
  compact = false,
  showCommercialFilter = !compact,
}: {
  compact?: boolean;
  showCommercialFilter?: boolean;
}) {
  const { session, profile, hasAnyRole } = useAuth();
  const canManageRdExpress = hasAnyRole(['ordo', 'responsable', 'responsable_rd_express']);
  const canAccessDevis = hasAnyRole(['commercial', 'ordo', 'responsable', 'admin']);
  const isCommercial = hasAnyRole(['commercial', 'graphiste']);
  const canEditOrderRole = hasAnyRole(['commercial', 'graphiste', 'ordo']);
  const canDeleteManager = hasAnyRole(['admin', 'responsable', 'ordo']);
  const canEditSuiviStatuts = hasAnyRole(['admin', 'responsable', 'ordo', 'commercial', 'graphiste', 'responsable_stock']);
  const canEditProvenance = hasAnyRole(['admin', 'responsable', 'ordo', 'commercial', 'graphiste']);
  const qc = useQueryClient();
  const toast = useToast();
  const [devisCommande, setDevisCommande] = useState<DevisSourceCommande | null>(null);
  const [provenanceModalCmd, setProvenanceModalCmd] = useState<CommandeSuiviRow | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'actives' | 'retard' | 'bloquee' | 'attente_ordo' | 'en_cours' | 'livree'>('actives');
  const [archiveMonth, setArchiveMonth] = useState<string | null>(null);
  const [archivePdfBusy, setArchivePdfBusy] = useState(false);
  const [commercialFilter, setCommercialFilter] = useState<string>('all');
  const [statutCommercialFilter, setStatutCommercialFilter] = useState<'all' | '__none__' | StatutCommercialCommande>('all');
  const [statutLivraisonFilter, setStatutLivraisonFilter] = useState<'all' | '__none__' | StatutLivraisonCommande>('all');
  const [provenanceFilter, setProvenanceFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'personnalise' | 'standard' | 'mixte'>('all');
  const [sortBy, setSortBy] = useState<'recent' | 'livraison' | 'priorite'>('recent');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [viewMode, setViewMode] = useState<'tableau' | 'cartes'>('tableau');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [expandAll, setExpandAll] = useState(false);
  const [editingCmdId, setEditingCmdId] = useState<string | null>(null);
  const [editDateLivraison, setEditDateLivraison] = useState('');
  const [editNoteDelai, setEditNoteDelai] = useState('');
  const [editCommercialNom, setEditCommercialNom] = useState('');
  const [editSuiviPar, setEditSuiviPar] = useState('');
  const [editEstUrgent, setEditEstUrgent] = useState(false);
  const [editNotes, setEditNotes] = useState('');
  const [editLines, setEditLines] = useState<{
    id: string;
    isNew?: boolean;
    expedie?: boolean;
    articleId?: string | null;
    article: string;
    taille: string;
    couleur: string;
    quantite: number | '';
    quantite_a_produire: number | '';
    surplus_destination: SurplusDestination | '';
    motif_ecart_production: string;
    type_ligne: TypeLigne;
    marquage: string;
    emplacement: string;
    existingSpecs: ArticleSpecs | null;
    rd_express_qte_faite?: number;
  }[]>([]);
  const [openHistoryCmdId, setOpenHistoryCmdId] = useState<string | null>(null);

  // Quantités déjà reçues / produites par ligne (objet JSON sérialisable pour le cache localStorage)
  const { data: editReceptionsByLine = {} } = useQuery<Record<string, number>>({
    queryKey: ['stock_receptions', 'edit_guard_v2', editingCmdId],
    enabled: !!editingCmdId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('stock_receptions')
        .select('commande_ligne_id, quantite')
        .eq('commande_id', editingCmdId!);
      const rec: Record<string, number> = {};
      if (error || !data) return rec;
      for (const r of data as { commande_ligne_id: string | null; quantite: number }[]) {
        if (!r.commande_ligne_id) continue;
        rec[r.commande_ligne_id] = (rec[r.commande_ligne_id] ?? 0) + (r.quantite || 0);
      }
      return rec;
    },
  });

  function toggleExpand(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const { data: cmdHistory = [], isLoading: loadingHistory } = useQuery({
    queryKey: ['commande_historique', openHistoryCmdId],
    enabled: !!openHistoryCmdId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('historique')
        .select('id, action, champ, ancienne_valeur, nouvelle_valeur, motif, created_at, auteur:profiles!historique_user_id_fkey(full_name)')
        .eq('entite', 'commande')
        .eq('entite_id', openHistoryCmdId!)
        .order('created_at', { ascending: false })
        .limit(60);
      if (error) return [];
      return (data ?? []) as unknown as {
        id: string;
        action: string;
        champ: string | null;
        ancienne_valeur: string | null;
        nouvelle_valeur: string | null;
        motif?: string | null;
        created_at: string;
        auteur?: { full_name: string } | null;
      }[];
    },
  });

  function startEditCmd(cmd: CommandeSuiviRow) {
    const { baseNotes, noteDelai } = splitNotesAndDelai(cmd.notes);
    setEditingCmdId(cmd.id);
    setEditDateLivraison(cmd.date_livraison ?? '');
    setEditNoteDelai(noteDelai);
    setEditCommercialNom(cmd.commercial_nom ?? '');
    setEditSuiviPar(cmd.suivi_par ?? '');
    setEditEstUrgent(Boolean(cmd.est_urgent));
    setEditNotes(baseNotes);
    setEditLines(
      (cmd.commande_lignes ?? []).map((l) => ({
        id: l.id,
        expedie: l.expedie,
        article: l.modeles?.nom ?? 'Article',
        taille: l.taille,
        couleur: l.couleur,
        quantite: l.quantite,
        quantite_a_produire: l.quantite_a_produire ?? l.quantite,
        surplus_destination: l.surplus_destination ?? '',
        motif_ecart_production: l.motif_ecart_production ?? '',
        type_ligne: l.type_ligne ?? 'personnalise',
        marquage: l.specs?.marquage ?? '',
        emplacement: l.specs?.emplacement ?? '',
        existingSpecs: l.specs ?? null,
        rd_express_qte_faite: l.rd_express_qte_faite ?? 0,
      })),
    );
  }

  function addEditLine(defaultArticle?: string) {
    setEditLines((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        isNew: true,
        article: defaultArticle || prev[prev.length - 1]?.article || '',
        taille: 'M',
        couleur: prev[prev.length - 1]?.couleur || 'Standard',
        quantite: 1,
        quantite_a_produire: 1,
        surplus_destination: '',
        motif_ecart_production: '',
        type_ligne: prev[prev.length - 1]?.type_ligne ?? 'personnalise',
        marquage: prev[prev.length - 1]?.marquage ?? 'DTF',
        emplacement: prev[prev.length - 1]?.emplacement ?? '',
        existingSpecs: null,
      },
    ]);
  }

  const saveCmdEdit = useMutation({
    mutationFn: async (cmd: CommandeSuiviRow) => {
      // Validations métier sur quantité à produire et surplus
      for (const el of editLines) {
        const cleanQte = Math.max(1, Math.floor(Number(el.quantite) || 1));
        const cleanQProd = Math.max(0, Math.floor(Number(el.quantite_a_produire) || 0));
        const dejaProduite = Math.max(
          editReceptionsByLine[el.id] ?? 0,
          Number(el.rd_express_qte_faite ?? 0),
        );
        if (!el.isNew && cleanQProd < dejaProduite) {
          throw new Error(
            `Impossible pour ${el.article} T.${el.taille} : la quantité à produire (${cleanQProd}) ne peut pas être inférieure à la quantité déjà produite (${dejaProduite}).`,
          );
        }
        if (cleanQProd < cleanQte && !el.motif_ecart_production.trim()) {
          throw new Error(
            `Motif obligatoire pour ${el.article} T.${el.taille} : la quantité à produire (${cleanQProd}) est inférieure à la quantité commandée (${cleanQte}).`,
          );
        }
        if (cleanQProd > cleanQte && !el.surplus_destination) {
          throw new Error(
            `Choisissez la destination du surplus (+${cleanQProd - cleanQte} pcs) pour ${el.article} T.${el.taille} : Stock semi-fini ou Stock fini.`,
          );
        }
      }

      const finalNotes = joinNotesAndDelai(editNotes, editNoteDelai);
      const origNoteDelai = splitNotesAndDelai(cmd.notes).noteDelai;
      const delaiChanged =
        (editDateLivraison || '') !== (cmd.date_livraison ?? '') ||
        editNoteDelai.trim() !== origNoteDelai;

      const { error: cmdErr } = await supabase
        .from('commandes')
        .update({
          date_livraison: editDateLivraison || null,
          commercial_nom: editCommercialNom.trim() || null,
          suivi_par: editSuiviPar.trim(),
          est_urgent: editEstUrgent,
          notes: finalNotes,
        })
        .eq('id', cmd.id);
      if (cmdErr) throw cmdErr;

      // Synchroniser le délai (date_livraison & date_max) sur les tâches existantes de cette commande (non bloquant selon RLS)
      if (delaiChanged) {
        try {
          const newDateMax =
            editNoteDelai.trim() ||
            (editDateLivraison ? `Livraison ${editDateLivraison.split('-').reverse().join('/')}` : '');
          const { data: cmdTasks } = await supabase
            .from('taches_jour')
            .select('id, tache_details(tache_id, extras)')
            .eq('commande_id', cmd.id);
          for (const t of (cmdTasks ?? []) as {
            id: string;
            tache_details?: { tache_id: string; extras: Record<string, unknown> | null } | { tache_id: string; extras: Record<string, unknown> | null }[] | null;
          }[]) {
            const det = Array.isArray(t.tache_details) ? t.tache_details[0] : t.tache_details;
            if (!det) continue;
            const nextExtras: Record<string, unknown> = { ...(det.extras ?? {}) };
            if (editDateLivraison) nextExtras.date_livraison = editDateLivraison;
            else delete nextExtras.date_livraison;
            if (newDateMax) nextExtras.date_max = newDateMax;
            else delete nextExtras.date_max;
            await supabase.from('tache_details').update({ extras: nextExtras }).eq('tache_id', t.id);
          }
        } catch {
          // non bloquant si le rôle n'a pas de droit UPDATE sur tache_details
        }
      }

      const origById = new Map((cmd.commande_lignes ?? []).map((l) => [l.id, l]));
      const keptIds = new Set(editLines.filter((el) => !el.isNew).map((el) => el.id));

      // Supprimer les lignes retirées (non expédiées)
      for (const [origId, orig] of origById.entries()) {
        if (!keptIds.has(origId) && !orig.expedie) {
          const { error: delErr } = await supabase.from('commande_lignes').delete().eq('id', origId);
          if (delErr) throw delErr;
        }
      }

      // Mettre à jour les lignes existantes ou insérer les nouvelles
      for (const el of editLines) {
        const cleanQte = Math.max(1, Math.floor(Number(el.quantite) || 1));
        const cleanQProd = Math.max(0, Math.floor(Number(el.quantite_a_produire) || 0));
        const cleanSurplusDest: SurplusDestination | null =
          cleanQProd > cleanQte && (el.surplus_destination === 'semi_fini' || el.surplus_destination === 'stock_fini')
            ? el.surplus_destination
            : null;
        const cleanMotif = el.motif_ecart_production.trim();
        const cleanTaille = el.taille.trim() || 'U';
        const cleanCouleur = el.couleur.trim() || 'Standard';
        const cleanTypeLigne: TypeLigne = el.type_ligne === 'standard' ? 'standard' : 'personnalise';
        const cleanMarquage = el.marquage.trim();
        const cleanEmplacement = cleanMarquage === 'Sans marquage' ? '' : el.emplacement.trim();
        const nextSpecs: ArticleSpecs = { ...(el.existingSpecs ?? {}) };
        if (cleanMarquage) nextSpecs.marquage = cleanMarquage;
        else delete nextSpecs.marquage;
        if (cleanEmplacement) nextSpecs.emplacement = cleanEmplacement;
        else delete nextSpecs.emplacement;

        if (el.isNew) {
          const artNom = el.article.trim();
          if (!artNom) continue;
          const { data: existingMod } = await supabase
            .from('modeles')
            .select('id')
            .ilike('nom', artNom)
            .limit(1)
            .maybeSingle();
          let modeleId = existingMod?.id as string | undefined;
          if (!modeleId) {
            const code = artNom
              .toUpperCase()
              .replace(/[^A-Z0-9]+/g, '-')
              .replace(/^-|-$/g, '')
              .slice(0, 18) || `ART-${Date.now().toString().slice(-4)}`;
            const { data: newMod, error: mErr } = await supabase
              .from('modeles')
              .insert({ code: `${code}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`, nom: artNom })
              .select('id')
              .single();
            if (mErr) throw mErr;
            modeleId = newMod.id;
          }
          const { error: insErr } = await supabase.from('commande_lignes').insert({
            commande_id: cmd.id,
            modele_id: modeleId,
            article_id: el.articleId ?? null,
            specs: nextSpecs,
            taille: cleanTaille,
            couleur: cleanCouleur,
            quantite: cleanQte,
            quantite_a_produire: cleanQProd,
            surplus_destination: cleanSurplusDest,
            motif_ecart_production: cleanMotif,
            ordo_confirme_at: new Date().toISOString(),
            ordo_confirme_by: session?.user.id ?? null,
            type_ligne: cleanTypeLigne,
            statut_ligne: cleanTypeLigne === 'standard' ? 'a_reserver' : 'en_production',
          });
          if (insErr) throw insErr;
        } else {
          const orig = origById.get(el.id);
          const origQProd = orig?.quantite_a_produire ?? orig?.quantite ?? cleanQte;
          const origDest = orig?.surplus_destination ?? null;
          const origMotif = orig?.motif_ecart_production ?? '';
          const origTypeLigne: TypeLigne = orig?.type_ligne === 'standard' ? 'standard' : 'personnalise';
          const origMarquage = orig?.specs?.marquage ?? '';
          const origEmplacement = orig?.specs?.emplacement ?? '';
          if (
            !orig ||
            orig.taille !== cleanTaille ||
            orig.couleur !== cleanCouleur ||
            orig.quantite !== cleanQte ||
            origQProd !== cleanQProd ||
            origDest !== cleanSurplusDest ||
            origMotif !== cleanMotif ||
            origTypeLigne !== cleanTypeLigne ||
            origMarquage !== cleanMarquage ||
            origEmplacement !== cleanEmplacement
          ) {
            const { error: lErr } = await supabase
              .from('commande_lignes')
              .update({
                taille: cleanTaille,
                couleur: cleanCouleur,
                quantite: cleanQte,
                quantite_a_produire: cleanQProd,
                surplus_destination: cleanSurplusDest,
                motif_ecart_production: cleanMotif,
                type_ligne: cleanTypeLigne,
                specs: nextSpecs,
                ordo_confirme_at: new Date().toISOString(),
                ordo_confirme_by: session?.user.id ?? null,
              })
              .eq('id', el.id);
            if (lErr) throw lErr;
          }
        }
      }
      // Synchroniser les tâches marquage (supprimer DTF/Broderie non démarrées si retirées, créer la nouvelle si ajoutée)
      const { error: syncErr } = await supabase.rpc('sync_commande_marquage_tasks', {
        p_commande_id: cmd.id,
      });
      if (syncErr) throw syncErr;

      const actorLabel =
        profile?.role === 'ordo'
          ? 'Ordo'
          : profile?.role === 'graphiste'
            ? 'Graphiste'
            : 'Commercial';
      await recordLastUpdate(cmd.id, null, `${actorLabel} : commande ${cmd.reference} confirmée / modifiée`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commande_historique'] });
      setEditingCmdId(null);
      toast('Commande modifiée et enregistrée dans l’historique ✔', 'ok');
    },
    onError: (e: Error) => {
      toast(
        e.message.includes('row-level security') || e.message.includes('policy')
          ? 'Modification impossible : cette commande est déjà clôturée ou livrée.'
          : e.message,
        'err',
      );
    },
  });

  const deleteCmd = useMutation({
    mutationFn: async (cmd: CommandeSuiviRow) => {
      const { data, error } = await supabase.from('commandes').delete().eq('id', cmd.id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error('Suppression refusée : vous n\'avez pas les droits ou cette commande est déjà clôturée/livrée.');
      }
      return cmd;
    },
    onSuccess: (cmd) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['a_expedier'] });
      qc.invalidateQueries({ queryKey: ['conceptions_logo'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      if (editingCmdId === cmd.id) setEditingCmdId(null);
      if (openHistoryCmdId === cmd.id) setOpenHistoryCmdId(null);
      toast(`Commande ${cmd.reference} supprimée ✔`, 'ok');
    },
    onError: (e: Error) => {
      toast(
        e.message.includes('row-level security') || e.message.includes('policy')
          ? 'Suppression impossible : cette commande est déjà clôturée ou livrée.'
          : e.message,
        'err',
      );
    },
  });

  const updateSuiviStatut = useMutation({
    mutationFn: async (vars: {
      commandeId: string;
      field: 'statut_commercial' | 'statut_livraison';
      value: string;
    }) => {
      const cleanVal = vars.value ? vars.value : null;
      const { error } = await supabase.rpc('update_commande_suivi_statuts', {
        p_commande_id: vars.commandeId,
        p_statut_commercial: vars.field === 'statut_commercial' ? cleanVal : null,
        p_statut_livraison: vars.field === 'statut_livraison' ? cleanVal : null,
        p_update_commercial: vars.field === 'statut_commercial',
        p_update_livraison: vars.field === 'statut_livraison',
      });
      if (error) throw error;
      return { ...vars, cleanVal };
    },
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ['commandes', 'suivi'] });
      const prev = qc.getQueryData<CommandeSuiviRow[]>(['commandes', 'suivi']);
      const cleanVal = vars.value ? vars.value : null;
      qc.setQueryData<CommandeSuiviRow[]>(['commandes', 'suivi'], (old) =>
        (old ?? []).map((c) => (c.id === vars.commandeId ? { ...c, [vars.field]: cleanVal } : c)),
      );
      return { prev };
    },
    onError: (e: Error, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(['commandes', 'suivi'], ctx.prev);
      toast(e.message || 'Erreur lors de la mise à jour du statut', 'err');
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['commande_historique', res.commandeId] });
      const lbl =
        res.field === 'statut_commercial'
          ? (res.cleanVal ? STATUT_COMMERCIAL_LABELS[res.cleanVal] ?? res.cleanVal : 'Non défini')
          : (res.cleanVal ? STATUT_LIVRAISON_LABELS[res.cleanVal] ?? res.cleanVal : 'Non défini');
      toast(`Statut mis à jour : ${lbl} ✔`, 'ok');
    },
  });

  const updateProvenance = useMutation({
    mutationFn: async (vars: { commandeId: string; provenance: string }) => {
      const cleanVal = vars.provenance.trim() || null;
      const { error } = await supabase.rpc('update_commande_provenance', {
        p_commande_id: vars.commandeId,
        p_provenance: cleanVal,
      });
      if (error) throw error;
      return { ...vars, cleanVal };
    },
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ['commandes', 'suivi'] });
      const prev = qc.getQueryData<CommandeSuiviRow[]>(['commandes', 'suivi']);
      const cleanVal = vars.provenance.trim() || null;
      qc.setQueryData<CommandeSuiviRow[]>(['commandes', 'suivi'], (old) =>
        (old ?? []).map((c) => (c.id === vars.commandeId ? { ...c, provenance: cleanVal } : c)),
      );
      return { prev };
    },
    onError: (e: Error, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(['commandes', 'suivi'], ctx.prev);
      toast(e.message || 'Erreur lors de la mise à jour de la provenance', 'err');
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['commande_historique', res.commandeId] });
      setProvenanceModalCmd(null);
      toast(`Provenance mise à jour : ${res.cleanVal ?? 'Non définie'} ✔`, 'ok');
    },
  });

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'suivi'],
    refetchOnMount: 'always',
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, client_id, reference, date_commande, date_livraison, statut, statut_commercial, statut_livraison, provenance, notes, commercial_nom, suivi_par, est_urgent, chaine_production, rd_express_travail_fait, rd_express_finition, last_update_at, last_update_by, last_update_role, last_update_summary, clients(nom, telephone, telephone_secours, telephone_hors_service, telephone_secours_hors_service, contact_partage_note), commande_lignes(id, taille, couleur, quantite, article_id, specs, article_texte_origine, articles_referentiel(id, nom_officiel, image_url), quantite_a_produire, surplus_destination, motif_ecart_production, ordo_confirme_at, ordo_confirme_by, expedie, expedie_at, type_ligne, statut_ligne, qte_reservee, qte_manquante, reservation_id, modele_base_type, rd_express_qte_recue, rd_express_qte_faite, rd_express_qte_finition, rd_express_en_pause, rd_express_pause_pour_ref, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as unknown as CommandeSuiviRow[];
    },
  });

  const cmdIds = useMemo(() => commandes.map((c) => c.id), [commandes]);
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const { data: allTasks = [], isLoading: loadingTasks } = useQuery({
    queryKey: ['taches_jour', 'suivi_commandes'],
    refetchOnMount: 'always',
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, commande_id, role_cible, assigne_a, statut, started_at, modele, last_update_at, last_update_by, last_update_role, last_update_summary, updated_at, tache_details(extras), comptes_rendus(probleme, commentaire, created_at)')
        .not('commande_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as unknown as Pick<TacheJour, 'id' | 'commande_id' | 'role_cible' | 'assigne_a' | 'statut' | 'started_at' | 'modele' | 'last_update_at' | 'last_update_by' | 'last_update_role' | 'last_update_summary' | 'updated_at' | 'tache_details' | 'comptes_rendus'>[];
    },
  });

  const { data: allManquesOrdo = [] } = useQuery({
    queryKey: ['demandes_manque_ordo', 'suivi_commandes'],
    refetchOnMount: 'always',
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demandes_manque_ordo')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return [] as DemandeManqueOrdo[];
      return (data ?? []) as DemandeManqueOrdo[];
    },
  });

  const manquesByCommande = useMemo(() => {
    const map = new Map<string, DemandeManqueOrdo[]>();
    for (const m of allManquesOrdo) {
      if (!m.commande_id) continue;
      const arr = map.get(m.commande_id) ?? [];
      arr.push(m);
      map.set(m.commande_id, arr);
    }
    return map;
  }, [allManquesOrdo]);

  const tasksByCommande = useMemo(() => {
    const map = new Map<string, typeof allTasks>();
    for (const t of allTasks) {
      if (!t.commande_id) continue;
      const arr = map.get(t.commande_id) ?? [];
      arr.push(t);
      map.set(t.commande_id, arr);
    }
    return map;
  }, [allTasks]);

  const todayIso = todayDateStr();

  const enriched = useMemo(() => {
    return commandes.map((c) => {
      const tasks = tasksByCommande.get(c.id) ?? [];
      const cmdManques = manquesByCommande.get(c.id) ?? [];
      const progress = computeCommandeProgress(tasks, c.commande_lignes);
      const detailed = computeCommandeDetailedProgress(tasks, c.commande_lignes ?? [], c.chaine_production);
      const totalPcs = (c.commande_lignes ?? []).reduce((s, l) => s + l.quantite, 0);
      const expPcs = (c.commande_lignes ?? []).filter((l) => l.expedie).reduce((s, l) => s + l.quantite, 0);
      const aggStages = aggregateStages(tasks);
      const isTrulyPendingOrdo = isCommandeEnAttenteOrdo(c, tasks, progress.livree);
      const blockedMotifs = tasks
        .filter((t) => isTaskBlockedWithMotif(t))
        .map((t) => `${STAGE_SHORT_LABELS[t.role_cible] ?? t.role_cible} : ${getTaskBlockingMotif(t)}`);
      const isBlocked = blockedMotifs.length > 0;
      const isOverdue = Boolean(c.date_livraison) && !progress.livree && c.date_livraison! < todayIso;
      const hasUrgence = Boolean(parseOrderNotesSuivi(c.notes).urgence);
      const stdLines = (c.commande_lignes ?? []).filter((l) => l.type_ligne === 'standard');
      const stockArticleDetails = stdLines.map((l) => {
        const isResDone = l.expedie || l.statut_ligne === 'reserve' || l.statut_ligne === 'disponible';
        const qteReservee = isResDone
          ? ((l.qte_reservee ?? 0) > 0 ? l.qte_reservee! : l.quantite)
          : Math.max(0, l.qte_reservee ?? 0);
        const qteRupture =
          l.statut_ligne === 'en_rupture' || l.statut_ligne === 'reassort_en_cours'
            ? ((l.qte_manquante ?? 0) > 0 ? l.qte_manquante! : Math.max(0, l.quantite - qteReservee))
            : Math.max(0, l.qte_manquante ?? 0);
        const manqueOrdo = cmdManques.find((m) => m.commande_ligne_id === l.id) ?? null;
        return {
          id: l.id,
          article: l.modeles?.nom ?? 'Article',
          couleur: l.couleur || '—',
          taille: l.taille || '—',
          demandee: l.quantite,
          reservee: qteReservee,
          rupture: qteRupture,
          statutLigne: l.statut_ligne ?? 'a_reserver',
          manqueOrdo,
        };
      });
      const totalRupturePcs = stockArticleDetails.reduce((s, d) => s + d.rupture, 0);
      const totalReserveePcs = stockArticleDetails.reduce((s, d) => s + d.reservee, 0);
      const hasRuptureAlert = totalRupturePcs > 0 || cmdManques.length > 0;
      const priorityScore =
        (isBlocked ? 100 : 0) +
        (isOverdue ? 80 : 0) +
        (hasUrgence ? 50 : 0) +
        (hasRuptureAlert ? 30 : 0) +
        (isTrulyPendingOrdo ? 20 : 0) +
        (progress.livree ? -100 : 0);
      const deliveryDate = resolveCommandeDeliveryDate(c);
      const deliveryMonthKey = getMonthKey(deliveryDate);
      return {
        cmd: c,
        tasks,
        cmdManques,
        stockArticleDetails,
        totalRupturePcs,
        totalReserveePcs,
        hasRuptureAlert,
        blockedMotifs,
        progress,
        detailed,
        totalPcs,
        expPcs,
        aggStages,
        isTrulyPendingOrdo,
        isBlocked,
        isOverdue,
        hasUrgence,
        priorityScore,
        deliveryDate,
        deliveryMonthKey,
      };
    });
  }, [commandes, tasksByCommande, manquesByCommande, todayIso]);

  const counts = useMemo(() => {
    let actives = 0;
    let retard = 0;
    let bloquee = 0;
    let attenteOrdo = 0;
    let enCours = 0;
    let livree = 0;
    for (const r of enriched) {
      if (r.progress.livree) {
        livree++;
      } else {
        actives++;
        if (r.isOverdue) retard++;
        if (r.isBlocked) bloquee++;
        if (r.isTrulyPendingOrdo) attenteOrdo++;
        if (!r.isTrulyPendingOrdo) enCours++;
      }
    }
    return { actives, retard, bloquee, attenteOrdo, enCours, livree };
  }, [enriched]);

  // Compteurs KPI cliquables par type de commande (Standards uniquement / Mixtes / Personnalisées uniquement)
  const typeCounts = useMemo(() => {
    let all = 0;
    let standard = 0;
    let mixte = 0;
    let personnalise = 0;
    for (const r of enriched) {
      if (statusFilter === 'actives' && r.progress.livree) continue;
      if (statusFilter === 'retard' && (!r.isOverdue || r.progress.livree)) continue;
      if (statusFilter === 'bloquee' && (!r.isBlocked || r.progress.livree)) continue;
      if (statusFilter === 'attente_ordo' && (!r.isTrulyPendingOrdo || r.progress.livree)) continue;
      if (statusFilter === 'en_cours' && (r.progress.livree || r.isTrulyPendingOrdo)) continue;
      if (statusFilter === 'livree') {
        if (!r.progress.livree) continue;
        if (archiveMonth && archiveMonth !== 'all' && r.deliveryMonthKey !== archiveMonth) continue;
      }
      all++;
      if (r.detailed.typeCommande === 'standard') standard++;
      else if (r.detailed.typeCommande === 'mixte') mixte++;
      else personnalise++;
    }
    return { all, standard, mixte, personnalise };
  }, [enriched, statusFilter, archiveMonth]);

  const deliveredBuckets = useMemo(
    () => groupByMonth(enriched.filter((r) => r.progress.livree), (r) => r.deliveryDate),
    [enriched],
  );

  async function handleDownloadArchivePdf(req: ArchivePdfRequest) {
    setArchivePdfBusy(true);
    try {
      const deliveredAll = enriched.filter((r) => r.progress.livree);
      let subset = deliveredAll;
      let periodLabel = 'Toutes les commandes livrées';
      let fileSuffix = 'tous-les-mois';

      if (req.mode === 'period' && req.dateFrom && req.dateTo) {
        subset = deliveredAll.filter((r) => {
          const d = (r.deliveryDate || r.cmd.date_commande || '').slice(0, 10);
          return Boolean(d) && d >= req.dateFrom! && d <= req.dateTo!;
        });
        periodLabel = `Du ${formatDate(req.dateFrom)} au ${formatDate(req.dateTo)}`;
        fileSuffix = `${req.dateFrom}_au_${req.dateTo}`;
      } else if (req.monthKey && req.monthKey !== 'all') {
        subset = deliveredAll.filter((r) => r.deliveryMonthKey === req.monthKey);
        periodLabel = formatMonthLabel(req.monthKey);
        fileSuffix = req.monthKey;
      }

      if (subset.length === 0) {
        toast('Aucune commande livrée sur cette période.', 'info');
        return;
      }

      await generateArchiveCommandesPdf({
        periodLabel,
        fileSuffix,
        items: subset.map((r) => ({
          reference: r.cmd.reference,
          client: r.cmd.clients?.nom || 'Client',
          telephone: r.cmd.clients?.telephone ?? null,
          commercial: r.cmd.commercial_nom ?? null,
          typeCommande:
            r.detailed.typeCommande === 'mixte'
              ? 'Mixte'
              : r.detailed.typeCommande === 'standard'
                ? 'Standard'
                : 'Personnalisée',
          dateCommande: r.cmd.date_commande,
          dateLivraison: r.deliveryDate,
          totalPcs: r.totalPcs,
          lignes: (r.cmd.commande_lignes ?? []).map((l) => ({
            article: l.articles_referentiel?.nom_officiel || l.modeles?.nom || 'Article',
            couleur: l.couleur || '',
            taille: l.taille || '',
            quantite: l.quantite,
            marquage: l.specs?.marquage || null,
          })),
        })),
      });
      toast(`PDF archive téléchargé (${subset.length} commande(s)) ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur lors de la génération du PDF', 'err');
    } finally {
      setArchivePdfBusy(false);
    }
  }

  const commerciauxList = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of commandes) {
      const name = (c.commercial_nom ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const existing = [...map.keys()].find((k) => k.toLowerCase() === key);
      if (existing) map.set(existing, (map.get(existing) ?? 0) + 1);
      else map.set(name, 1);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [commandes]);

  const statutCounts = useMemo(() => {
    const comm: Record<string, number> = { __none__: 0 };
    const livr: Record<string, number> = { __none__: 0 };
    for (const r of enriched) {
      if (r.cmd.statut_commercial) comm[r.cmd.statut_commercial] = (comm[r.cmd.statut_commercial] ?? 0) + 1;
      else comm.__none__++;
      if (r.cmd.statut_livraison) livr[r.cmd.statut_livraison] = (livr[r.cmd.statut_livraison] ?? 0) + 1;
      else livr.__none__++;
    }
    return { comm, livr };
  }, [enriched]);

  const rows = useMemo(() => {
    const filtered = enriched.filter((r) => {
      if (statusFilter === 'actives' && r.progress.livree) return false;
      if (statusFilter === 'retard' && (!r.isOverdue || r.progress.livree)) return false;
      if (statusFilter === 'bloquee' && (!r.isBlocked || r.progress.livree)) return false;
      if (statusFilter === 'attente_ordo' && (!r.isTrulyPendingOrdo || r.progress.livree)) return false;
      if (statusFilter === 'en_cours' && (r.progress.livree || r.isTrulyPendingOrdo)) return false;
      if (statusFilter === 'livree') {
        if (!r.progress.livree) return false;
        if (archiveMonth && archiveMonth !== 'all' && r.deliveryMonthKey !== archiveMonth) return false;
      }
      if (typeFilter !== 'all' && r.detailed.typeCommande !== typeFilter) return false;
      if (commercialFilter !== 'all' && (r.cmd.commercial_nom ?? '').trim().toLowerCase() !== commercialFilter.toLowerCase()) {
        return false;
      }
      if (statutCommercialFilter === '__none__' && r.cmd.statut_commercial) return false;
      if (statutCommercialFilter !== 'all' && statutCommercialFilter !== '__none__' && r.cmd.statut_commercial !== statutCommercialFilter) {
        return false;
      }
      if (statutLivraisonFilter === '__none__' && r.cmd.statut_livraison) return false;
      if (statutLivraisonFilter !== 'all' && statutLivraisonFilter !== '__none__' && r.cmd.statut_livraison !== statutLivraisonFilter) {
        return false;
      }
      if (provenanceFilter === '__none__' && r.cmd.provenance) return false;
      if (provenanceFilter !== 'all' && provenanceFilter !== '__none__') {
        const provs = parseProvenances(r.cmd.provenance);
        if (!provs.includes(provenanceFilter)) return false;
      }
      return matchesOrderSearch(search, [
        r.cmd.reference,
        r.cmd.clients?.telephone,
        r.cmd.clients?.telephone_secours,
        r.cmd.clients?.nom,
        r.cmd.commercial_nom,
        r.cmd.provenance,
        r.progress.etapeCourante,
        r.detailed.resume,
        r.cmd.notes,
        r.cmd.statut_commercial ? STATUT_COMMERCIAL_LABELS[r.cmd.statut_commercial] : '',
        r.cmd.statut_livraison ? STATUT_LIVRAISON_LABELS[r.cmd.statut_livraison] : '',
      ]);
    });

    const getStatusRank = (r: (typeof filtered)[number]) => {
      if (r.progress.livree) return 2; // En bas : Livrées
      if (r.isTrulyPendingOrdo) return 0; // En haut : En attente
      return 1; // Au milieu : En cours / En production
    };

    if (sortBy === 'livraison') {
      return [...filtered].sort((a, b) => {
        const rankDiff = getStatusRank(a) - getStatusRank(b);
        if (rankDiff !== 0) return rankDiff;
        const da = a.cmd.date_livraison ?? '9999-12-31';
        const db = b.cmd.date_livraison ?? '9999-12-31';
        return da.localeCompare(db);
      });
    }
    if (sortBy === 'priorite') {
      return [...filtered].sort((a, b) => {
        const rankDiff = getStatusRank(a) - getStatusRank(b);
        if (rankDiff !== 0) return rankDiff;
        return b.priorityScore - a.priorityScore;
      });
    }
    // Par défaut : En attente en haut, En cours au milieu, Livrées en bas (les plus récentes en premier dans chaque groupe)
    return [...filtered].sort((a, b) => getStatusRank(a) - getStatusRank(b));
  }, [enriched, search, statusFilter, archiveMonth, typeFilter, commercialFilter, statutCommercialFilter, statutLivraisonFilter, provenanceFilter, sortBy]);

  if (loadingCmds || loadingTasks) return <Spinner />;

  const activeAdvancedFiltersCount =
    (statutCommercialFilter !== 'all' ? 1 : 0) +
    (statutLivraisonFilter !== 'all' ? 1 : 0) +
    (provenanceFilter !== 'all' ? 1 : 0) +
    (showCommercialFilter && commercialFilter !== 'all' ? 1 : 0);

  return (
    <div className="flex flex-col gap-3">
      {/* 1. Vue d'ensemble : KPI d'état + filtre par type (sans doublon) */}
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
          {([
            { k: 'actives', label: 'Actives', count: counts.actives, activeCls: 'border-ink bg-ink text-white shadow-sm', idleCls: 'border-gray-200 bg-white text-ink hover:border-gray-400' },
            { k: 'attente_ordo', label: 'Attente Ordo', count: counts.attenteOrdo, activeCls: 'border-amber-500 bg-amber-500 text-white shadow-sm', idleCls: counts.attenteOrdo > 0 ? 'border-amber-200 bg-amber-50/70 text-amber-950 hover:border-amber-400' : 'border-gray-200 bg-white text-gray-500' },
            { k: 'en_cours', label: 'En production', count: counts.enCours, activeCls: 'border-blue-600 bg-blue-600 text-white shadow-sm', idleCls: 'border-gray-200 bg-white text-ink hover:border-blue-300' },
            { k: 'bloquee', label: 'Bloquées', count: counts.bloquee, activeCls: 'border-brand bg-brand text-white shadow-sm', idleCls: counts.bloquee > 0 ? 'border-red-200 bg-red-50 text-brand hover:border-brand' : 'border-gray-200 bg-white text-gray-500' },
            { k: 'retard', label: 'En retard', count: counts.retard, activeCls: 'border-brand bg-brand text-white shadow-sm', idleCls: counts.retard > 0 ? 'border-red-200 bg-red-50 text-brand hover:border-brand' : 'border-gray-200 bg-white text-gray-500' },
            { k: 'livree', label: 'Livrées', count: counts.livree, activeCls: 'border-emerald-600 bg-emerald-600 text-white shadow-sm', idleCls: 'border-emerald-200 bg-emerald-50/60 text-emerald-900 hover:border-emerald-400' },
          ] as const).map((item) => {
            const active = statusFilter === item.k;
            return (
              <button
                key={item.k}
                type="button"
                onClick={() => {
                  setStatusFilter(item.k);
                  if (item.k === 'livree') {
                    setArchiveMonth((prev) => prev ?? deliveredBuckets[0]?.key ?? 'all');
                  } else {
                    setArchiveMonth(null);
                  }
                }}
                className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-all ${
                  active ? item.activeCls : item.idleCls
                }`}
              >
                <span className="text-lg font-bold leading-none">{item.count}</span>
                <span className={`mt-1 truncate text-[11px] font-semibold ${active ? 'text-white/90' : ''}`}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Barre segmentée par type : Standards / Mixtes / Personnalisées */}
        <div
          className="grid grid-cols-2 gap-1 rounded-xl border border-gray-200 bg-gray-100/80 p-1 sm:grid-cols-4"
          aria-label="KPI par type de commande"
        >
          {([
            {
              k: 'all',
              label: 'Tous types',
              title: 'Toutes les commandes',
              count: typeCounts.all,
              activeCls: 'bg-ink text-white shadow-sm',
              idleCls: 'text-gray-700 hover:bg-white/80 hover:text-ink',
              badgeIdle: 'bg-white text-ink',
            },
            {
              k: 'standard',
              label: 'Standards',
              title: 'Standards uniquement',
              count: typeCounts.standard,
              activeCls: 'bg-blue-600 text-white shadow-sm',
              idleCls: 'text-blue-900 hover:bg-white/80',
              badgeIdle: 'bg-blue-100/80 text-blue-900',
            },
            {
              k: 'mixte',
              label: 'Mixtes',
              title: 'Commandes mixtes (standard + personnalisée)',
              count: typeCounts.mixte,
              activeCls: 'bg-purple-600 text-white shadow-sm',
              idleCls: 'text-purple-900 hover:bg-white/80',
              badgeIdle: 'bg-purple-100/80 text-purple-900',
            },
            {
              k: 'personnalise',
              label: 'Personnalisées',
              title: 'Personnalisées uniquement',
              count: typeCounts.personnalise,
              activeCls: 'bg-amber-600 text-white shadow-sm',
              idleCls: 'text-amber-900 hover:bg-white/80',
              badgeIdle: 'bg-amber-100/80 text-amber-900',
            },
          ] as const).map((item) => {
            const active = typeFilter === item.k;
            return (
              <button
                key={item.k}
                type="button"
                title={item.title}
                onClick={() => setTypeFilter(active && item.k !== 'all' ? 'all' : item.k)}
                className={`flex items-center justify-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${
                  active ? item.activeCls : item.idleCls
                }`}
              >
                <span className="truncate">{item.label}</span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
                    active ? 'bg-white/20 text-white' : item.badgeIdle
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Barre d'archives mensuelles uniquement quand on consulte l'onglet Livrées */}
      {statusFilter === 'livree' && deliveredBuckets.length > 0 && (
        <MonthlyArchiveBar
          title="Archives commandes livrées par mois"
          buckets={deliveredBuckets}
          selectedMonth={archiveMonth ?? 'all'}
          onSelectMonth={(monthKey) => {
            if (monthKey === null) {
              setStatusFilter('actives');
              setArchiveMonth(null);
            } else {
              setStatusFilter('livree');
              setArchiveMonth(monthKey);
            }
          }}
          allowAll
          toggleable
          backLabel="← Retour aux commandes actives"
          onDownloadPdf={handleDownloadArchivePdf}
          pdfBusy={archivePdfBusy}
        />
      )}

      {/* 2. Barre d'outils unifiée : Recherche, Tri, Filtres avancés dépliables & Affichage */}
      <div className="rounded-xl border border-gray-200 bg-white p-2.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            placeholder="Rechercher par N° commande, client, tél, commercial…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!min-h-[38px] min-w-[220px] flex-1 text-xs"
          />

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Trier les commandes"
            className="min-h-[38px] rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
          >
            <option value="recent">Tri : Plus récentes</option>
            <option value="priorite">Tri : Prioritaires</option>
            <option value="livraison">Tri : Livraison proche</option>
          </select>

          <button
            type="button"
            onClick={() => setShowAdvancedFilters((v) => !v)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
              showAdvancedFilters || activeAdvancedFiltersCount > 0
                ? 'border-brand bg-red-50 text-brand'
                : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400 hover:text-ink'
            }`}
          >
            <span>Filtres</span>
            {activeAdvancedFiltersCount > 0 && (
              <span className="rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                {activeAdvancedFiltersCount}
              </span>
            )}
            <span className="text-[10px] opacity-70">{showAdvancedFilters ? '▴' : '▾'}</span>
          </button>

          {!compact && (
            <div className="ml-auto flex items-center gap-1.5">
              <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setViewMode('tableau')}
                  className={`min-h-[32px] rounded-md px-2.5 transition-colors ${viewMode === 'tableau' ? 'bg-white text-ink shadow-sm' : 'text-gray-500 hover:text-ink'}`}
                >
                  ☰ Tableau
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('cartes')}
                  className={`min-h-[32px] rounded-md px-2.5 transition-colors ${viewMode === 'cartes' ? 'bg-white text-ink shadow-sm' : 'text-gray-500 hover:text-ink'}`}
                >
                  ▤ Cartes
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !expandAll;
                  setExpandAll(next);
                  setExpandedIds(new Set());
                }}
                className="min-h-[36px] rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-700 transition-colors hover:border-gray-400 hover:text-ink"
                title={expandAll ? 'Tout replier' : 'Tout déplier'}
              >
                {expandAll ? '▴ Replier' : '▾ Déplier'}
              </button>
            </div>
          )}
        </div>

        {/* Tiroir de filtres secondaires bien organisé */}
        {showAdvancedFilters && (
          <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-gray-100 pt-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">État commande</span>
              <select
                value={statutCommercialFilter}
                onChange={(e) => setStatutCommercialFilter(e.target.value as typeof statutCommercialFilter)}
                aria-label="Filtrer par état de traitement"
                className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold focus:border-brand focus:outline-none ${
                  statutCommercialFilter !== 'all'
                    ? 'border-brand bg-red-50 text-brand'
                    : 'border-gray-200 bg-gray-50/70 text-ink'
                }`}
              >
                <option value="all">Tous</option>
                <option value="__none__">— Non défini ({statutCounts.comm.__none__})</option>
                {STATUT_COMMERCIAL_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label} ({statutCounts.comm[o.value] ?? 0})
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">État livraison</span>
              <select
                value={statutLivraisonFilter}
                onChange={(e) => setStatutLivraisonFilter(e.target.value as typeof statutLivraisonFilter)}
                aria-label="Filtrer par état de livraison"
                className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold focus:border-brand focus:outline-none ${
                  statutLivraisonFilter !== 'all'
                    ? 'border-brand bg-red-50 text-brand'
                    : 'border-gray-200 bg-gray-50/70 text-ink'
                }`}
              >
                <option value="all">Tous</option>
                <option value="__none__">— Non défini ({statutCounts.livr.__none__})</option>
                {STATUT_LIVRAISON_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label} ({statutCounts.livr[o.value] ?? 0})
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Provenance</span>
              <select
                value={provenanceFilter}
                onChange={(e) => setProvenanceFilter(e.target.value)}
                aria-label="Filtrer par provenance"
                className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold focus:border-brand focus:outline-none ${
                  provenanceFilter !== 'all'
                    ? 'border-brand bg-red-50 text-brand'
                    : 'border-gray-200 bg-gray-50/70 text-ink'
                }`}
              >
                <option value="all">Toutes</option>
                <option value="__none__">— Sans provenance</option>
                {PROVENANCE_COMMANDE_OPTIONS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>

            {showCommercialFilter && commerciauxList.length > 1 && (
              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Commercial</span>
                <select
                  value={commercialFilter}
                  onChange={(e) => setCommercialFilter(e.target.value)}
                  aria-label="Filtrer par commercial"
                  className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold capitalize focus:border-brand focus:outline-none ${
                    commercialFilter !== 'all'
                      ? 'border-brand bg-red-50 text-brand'
                      : 'border-gray-200 bg-gray-50/70 text-ink'
                  }`}
                >
                  <option value="all">Tous ({commandes.length})</option>
                  {commerciauxList.map(([name, cnt]) => (
                    <option key={name} value={name}>
                      {name} ({cnt})
                    </option>
                  ))}
                </select>
              </label>
            )}

            {activeAdvancedFiltersCount > 0 && (
              <div className="flex items-end sm:col-span-2 lg:col-span-4">
                <button
                  type="button"
                  onClick={() => {
                    setStatutCommercialFilter('all');
                    setStatutLivraisonFilter('all');
                    setProvenanceFilter('all');
                    setCommercialFilter('all');
                  }}
                  className="text-xs font-semibold text-brand hover:underline"
                >
                  ✕ Réinitialiser tous les filtres avancés
                </button>
              </div>
            )}
          </div>
        )}

        {/* Résumé compact des filtres actifs quand le tiroir est fermé */}
        {!showAdvancedFilters && activeAdvancedFiltersCount > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-2 text-[11px]">
            <span className="font-semibold text-gray-500">Filtres actifs :</span>
            {statutCommercialFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setStatutCommercialFilter('all')}
                className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-semibold text-brand hover:bg-red-100"
              >
                État : {statutCommercialFilter === '__none__' ? 'Non défini' : (STATUT_COMMERCIAL_LABELS[statutCommercialFilter] ?? statutCommercialFilter)} ×
              </button>
            )}
            {statutLivraisonFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setStatutLivraisonFilter('all')}
                className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-semibold text-brand hover:bg-red-100"
              >
                Livraison : {statutLivraisonFilter === '__none__' ? 'Non défini' : (STATUT_LIVRAISON_LABELS[statutLivraisonFilter] ?? statutLivraisonFilter)} ×
              </button>
            )}
            {provenanceFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setProvenanceFilter('all')}
                className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-semibold text-brand hover:bg-red-100"
              >
                Provenance : {provenanceFilter === '__none__' ? 'Aucune' : provenanceFilter} ×
              </button>
            )}
            {showCommercialFilter && commercialFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setCommercialFilter('all')}
                className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-semibold capitalize text-brand hover:bg-red-100"
              >
                Commercial : {commercialFilter} ×
              </button>
            )}
          </div>
        )}
      </div>

      {!rows.length ? (
        <Empty text="Aucune commande ne correspond à ces filtres." />
      ) : (
        <div className="flex flex-col gap-2.5">
          {rows.map(({ cmd, tasks: cmdTasksList, cmdManques, stockArticleDetails, totalRupturePcs, totalReserveePcs, hasRuptureAlert, blockedMotifs, progress, detailed, totalPcs, expPcs, aggStages, isTrulyPendingOrdo, isBlocked, isOverdue }) => {
            const cmdImgs = imagesByCmd?.[cmd.id] ?? [];
            const typeBadge =
              detailed.typeCommande === 'mixte'
                ? { label: 'Mixte', cls: 'bg-purple-100 text-purple-900' }
                : detailed.typeCommande === 'standard'
                  ? { label: 'Standard', cls: 'bg-blue-100 text-blue-900' }
                  : { label: 'Personnalisée', cls: 'bg-amber-100 text-amber-900' };

            const rdExpress = isRdOrExpress(cmd.chaine_production);
            const isPendingDispatch =
              !cmd.chaine_production &&
              cmd.statut === 'a_faire' &&
              !cmdTasksList.some((t) => t.assigne_a != null || t.statut !== 'a_faire' || t.started_at != null);
            const latestTaskUpd = [...cmdTasksList]
              .filter((t) => t.last_update_at || t.updated_at)
              .sort((a, b) => (b.last_update_at || b.updated_at).localeCompare(a.last_update_at || a.updated_at))[0];
            const useTaskUpd = Boolean(
              latestTaskUpd &&
              (!cmd.last_update_at || (latestTaskUpd.last_update_at || latestTaskUpd.updated_at) > cmd.last_update_at),
            );
            const effectiveUpdAt = useTaskUpd ? (latestTaskUpd!.last_update_at || latestTaskUpd!.updated_at) : cmd.last_update_at;
            const effectiveUpdBy = useTaskUpd ? latestTaskUpd!.last_update_by : cmd.last_update_by;
            const effectiveUpdRole = useTaskUpd ? latestTaskUpd!.last_update_role : cmd.last_update_role;
            const effectiveUpdSummary = useTaskUpd ? latestTaskUpd!.last_update_summary : cmd.last_update_summary;
            const rawLines = cmd.commande_lignes ?? [];
            const commercialCanEdit = canEditOrderRole && !progress.livree && cmd.statut !== 'termine';
            const canDeleteThisOrder = canDeleteManager || (isCommercial && !progress.livree && cmd.statut !== 'termine');
            const commercialLockReason = 'Commande entièrement livrée';
            const isEditingThis = editingCmdId === cmd.id;
            const isHistoryOpen = openHistoryCmdId === cmd.id;
            const isExpanded = expandAll || expandedIds.has(cmd.id) || isEditingThis || isHistoryOpen;
            const rdTotal = rawLines.reduce((s, l) => s + l.quantite, 0);
            const rdFait = rawLines.reduce((s, l) => s + Number(l.rd_express_qte_faite ?? 0), 0);
            const rdFin = rawLines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
            const rdAllFin = rdTotal > 0 ? rdFin >= rdTotal : Boolean(cmd.rd_express_finition);
            const rdPartFin = !rdAllFin && rdFin > 0;
            const rdPausedLines = rawLines.filter((l) => l.rd_express_en_pause);
            const rdPausedResteCoupe = rdPausedLines.reduce(
              (s, l) => s + Math.max(0, Number(l.rd_express_qte_recue ?? 0) - Number(l.rd_express_qte_faite ?? 0)),
              0,
            );
            const doneTaskCount = cmdTasksList.filter((t) => t.statut === 'termine').length;
            const inProgTaskCount = cmdTasksList.filter((t) => t.statut === 'en_cours').length;
            const progressPct = progress.livree
              ? 100
              : cmdTasksList.length > 0
                ? Math.min(99, Math.round(((doneTaskCount + inProgTaskCount * 0.5) / cmdTasksList.length) * 100))
                : rawLines.length > 0
                  ? Math.round((detailed.pretesCount / rawLines.length) * 100)
                  : 0;
            const hasDownstreamStage = aggStages.some((s) =>
              ['traceur', 'matelassage', 'coupe', 'etiquetage', 'chef_chaine_1', 'chef_chaine_2', 'responsable_rd_express'].includes(s.role),
            );
            const hasOnlyUnassignedModeliste =
              cmdTasksList.filter((t) => t.role_cible === 'modeliste').length > 0 &&
              cmdTasksList
                .filter((t) => t.role_cible === 'modeliste')
                .every((t) => t.assigne_a == null && t.statut === 'a_faire' && t.started_at == null);
            const displayStages = aggStages.filter(
              (s) => !(s.role === 'modeliste' && hasDownstreamStage && hasOnlyUnassignedModeliste),
            );

            const CORE_PROD_ROLES = new Set([
              'modeliste',
              'traceur',
              'matelassage',
              'coupe',
              'etiquetage',
              'chef_chaine_1',
              'chef_chaine_2',
              'responsable_rd_express',
            ]);
            const pickFurthest = (list: AggregatedStage[]) => {
              const core = list.filter((s) => CORE_PROD_ROLES.has(s.role));
              const pool = core.length > 0 ? core : list;
              return pool[pool.length - 1] ?? null;
            };
            const currentBlockedStage = pickFurthest(displayStages.filter((s) => s.status === 'bloque'));
            const currentRunningStage = pickFurthest(displayStages.filter((s) => s.status === 'en_cours'));
            const currentWaitingStage = pickFurthest(displayStages.filter((s) => s.status === 'a_faire'));
            const currentStage = currentBlockedStage ?? currentRunningStage ?? currentWaitingStage;
            const aReserverCount = stockArticleDetails.filter((d) => d.statutLigne === 'a_reserver').length;

            const statusTone = progress.livree
              ? {
                  border: 'border-emerald-200 border-l-4 border-l-emerald-600',
                  badge: 'bg-emerald-600 text-white',
                  bar: 'bg-emerald-600',
                  surface: 'bg-emerald-50/50 border-emerald-100',
                  headline: '✔ Livrée',
                }
              : isBlocked
                ? {
                    border: 'border-red-200 border-l-4 border-l-brand',
                    badge: 'bg-brand text-white',
                    bar: 'bg-brand',
                    surface: 'bg-red-50/50 border-red-100',
                    headline: currentBlockedStage ? `⛔ Bloquée chez ${currentBlockedStage.label}` : '⛔ Bloquée',
                  }
                : isOverdue
                  ? {
                      border: 'border-red-200 border-l-4 border-l-brand',
                      badge: 'bg-brand text-white',
                      bar: 'bg-brand',
                      surface: 'bg-red-50/40 border-red-100',
                      headline: isTrulyPendingOrdo
                        ? '⚠ En retard · Attente Ordo'
                        : currentRunningStage
                          ? `⚠ En retard · En cours chez ${currentRunningStage.label}`
                          : currentWaitingStage
                            ? `⚠ En retard · Arrêtée chez ${currentWaitingStage.label}`
                            : '⚠ En retard',
                    }
                  : isTrulyPendingOrdo
                    ? {
                        border: 'border-gray-200 border-l-4 border-l-amber-500',
                        badge: 'bg-amber-500 text-white',
                        bar: 'bg-amber-400',
                        surface: 'bg-amber-50/45 border-amber-100',
                        headline: '⏳ En attente Ordo',
                      }
                    : currentRunningStage
                      ? {
                          border: 'border-gray-200 border-l-4 border-l-blue-600',
                          badge: 'bg-blue-600 text-white',
                          bar: 'bg-blue-600',
                          surface: 'bg-blue-50/45 border-blue-100',
                          headline: `▶ En cours chez ${currentRunningStage.label}`,
                        }
                      : currentWaitingStage
                        ? {
                            border: 'border-amber-200 border-l-4 border-l-amber-600',
                            badge: 'bg-amber-700 text-white',
                            bar: 'bg-amber-600',
                            surface: 'bg-amber-50/40 border-amber-100',
                            headline: `⏸ Arrêtée chez ${currentWaitingStage.label} (à démarrer)`,
                          }
                        : {
                            border: 'border-gray-200 border-l-4 border-l-ink',
                            badge: 'bg-ink text-white',
                            bar: 'bg-ink',
                            surface: 'bg-slate-50/70 border-slate-200/70',
                            headline: detailed.resume,
                          };
            const parsedUrgence = parseOrderNotesSuivi(cmd.notes).urgence;

            if (!compact && viewMode === 'tableau' && !isExpanded) {
              return (
                <div
                  key={cmd.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleExpand(cmd.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpand(cmd.id);
                    }
                  }}
                  className={`grid cursor-pointer grid-cols-1 items-center gap-2 rounded-xl border bg-white px-4 py-3 transition-colors hover:bg-gray-50/80 sm:grid-cols-12 ${statusTone.border}`}
                >
                  {/* Client & Référence */}
                  <div className="min-w-0 sm:col-span-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-gray-400">▸</span>
                      <span className="truncate font-serif text-sm font-bold capitalize text-ink">
                        {cmd.clients?.nom || 'Client'}
                      </span>
                      <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                        {cmd.reference}
                      </span>
                      {parsedUrgence && (
                        <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-ink">
                          ⚡ Urgent
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 pl-4 text-[11px] text-gray-500">
                      <span className={`rounded px-1.5 py-0.5 font-semibold ${typeBadge.cls}`}>{typeBadge.label}</span>
                      {cmd.chaine_production && (
                        <span>{DESTINATION_LABELS[cmd.chaine_production] ?? cmd.chaine_production}</span>
                      )}
                      {cmd.commercial_nom?.trim() && <span>· {cmd.commercial_nom.trim()}</span>}
                    </div>
                  </div>

                  {/* Livraison */}
                  <div className="pl-4 text-xs sm:col-span-2 sm:pl-0">
                    <span className="mr-1 text-[10px] uppercase text-gray-400 sm:hidden">Livraison :</span>
                    <span className={`font-bold ${isOverdue ? 'text-brand' : cmd.date_livraison ? 'text-ink' : 'text-gray-400'}`}>
                      {cmd.date_livraison ? formatDate(cmd.date_livraison) : '—'}
                    </span>
                    {isOverdue && <span className="ml-1 text-[10px] font-bold text-brand">(Retard)</span>}
                  </div>

                  {/* État actuel */}
                  <div className="pl-4 sm:col-span-3 sm:pl-0">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${statusTone.badge}`}>
                        {statusTone.headline}
                      </span>
                      {progress.personnalisationTerminee && (
                        <span className="inline-block rounded-md border border-emerald-400 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                          ✔ Personnalisation terminée
                        </span>
                      )}
                      {hasRuptureAlert && (
                        <span className="inline-block rounded-md border border-orange-300 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-950">
                          🚨 Rupture ({totalRupturePcs} pcs)
                        </span>
                      )}
                      {rdPausedLines.length > 0 && (
                        <span className="inline-block rounded-md border border-amber-400 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                          ⏸ Pause Express ({rdPausedResteCoupe} coupées)
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-gray-600">
                      {isBlocked && blockedMotifs[0]
                        ? `Motif : ${blockedMotifs[0]}`
                        : isTrulyPendingOrdo
                          ? 'Attente dispatch Ordo'
                          : detailed.resume}
                    </div>
                    <div
                      className="mt-1.5 flex flex-wrap items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      {canEditSuiviStatuts ? (
                        <>
                          <select
                            aria-label={`État commande ${cmd.reference}`}
                            value={cmd.statut_commercial ?? ''}
                            onChange={(e) =>
                              updateSuiviStatut.mutate({
                                commandeId: cmd.id,
                                field: 'statut_commercial',
                                value: e.target.value,
                              })
                            }
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold focus:border-brand focus:outline-none ${
                              cmd.statut_commercial
                                ? STATUT_COMMERCIAL_CLASSES[cmd.statut_commercial] ?? 'border-gray-200 bg-white text-ink'
                                : 'border-gray-200 bg-gray-50 text-gray-500'
                            }`}
                          >
                            <option value="">État : —</option>
                            {STATUT_COMMERCIAL_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={`État livraison ${cmd.reference}`}
                            value={cmd.statut_livraison ?? ''}
                            onChange={(e) =>
                              updateSuiviStatut.mutate({
                                commandeId: cmd.id,
                                field: 'statut_livraison',
                                value: e.target.value,
                              })
                            }
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold focus:border-brand focus:outline-none ${
                              cmd.statut_livraison
                                ? STATUT_LIVRAISON_CLASSES[cmd.statut_livraison] ?? 'border-gray-200 bg-white text-ink'
                                : 'border-gray-200 bg-gray-50 text-gray-500'
                            }`}
                          >
                            <option value="">Livraison : —</option>
                            {STATUT_LIVRAISON_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </>
                      ) : (
                        <>
                          {cmd.statut_commercial && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                STATUT_COMMERCIAL_CLASSES[cmd.statut_commercial] ?? 'border-gray-200 bg-gray-50 text-ink'
                              }`}
                            >
                              {STATUT_COMMERCIAL_LABELS[cmd.statut_commercial] ?? cmd.statut_commercial}
                            </span>
                          )}
                          {cmd.statut_livraison && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                STATUT_LIVRAISON_CLASSES[cmd.statut_livraison] ?? 'border-gray-200 bg-gray-50 text-ink'
                              }`}
                            >
                              {STATUT_LIVRAISON_LABELS[cmd.statut_livraison] ?? cmd.statut_livraison}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Avancement & Pièces */}
                  <div className="flex items-center justify-between gap-2 pl-4 sm:col-span-3 sm:justify-end sm:pl-0">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-200">
                        <div className={`h-full rounded-full ${statusTone.bar}`} style={{ width: `${progressPct}%` }} />
                      </div>
                      <span className="font-mono text-xs font-bold text-ink">{progressPct}%</span>
                    </div>
                    <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-bold text-ink ring-1 ring-gray-200">
                      {totalPcs} pcs
                    </span>
                    {canAccessDevis && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDevisCommande({
                            id: cmd.id,
                            reference: cmd.reference,
                            clientNom: cmd.clients?.nom || 'Client',
                            clientTel: cmd.clients?.telephone ?? null,
                            lignes: rawLines.map((l) => {
                              const offName = l.articles_referentiel?.nom_officiel || l.modeles?.nom || 'Article';
                              const details = [l.couleur, l.taille ? `T.${l.taille}` : ''].filter(Boolean).join(' · ');
                              return {
                                id: l.id,
                                produit: details ? `${offName} (${details})` : offName,
                                quantite: l.quantite,
                              };
                            }),
                          });
                        }}
                        className="rounded-md border border-brand/40 bg-red-50 px-2 py-1 text-[11px] font-bold text-brand hover:bg-brand hover:text-white"
                      >
                        🧾 Devis
                      </button>
                    )}
                  </div>
                </div>
              );
            }

            return (
              <div
                key={cmd.id}
                className={`overflow-hidden rounded-xl border bg-white shadow-sm transition-shadow hover:shadow-md ${statusTone.border}`}
              >
                {/* 1. En-tête cliquable structuré en 2 zones propres (jamais écrasé) */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleExpand(cmd.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpand(cmd.id);
                    }
                  }}
                  className="flex cursor-pointer flex-col gap-2 border-b border-gray-100 bg-white px-4 py-3 transition-colors hover:bg-gray-50/60"
                >
                  {/* Ligne 1 : Client, Réf, Badges à gauche + Qté & Masquer/Détails à droite */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-gray-400">{isExpanded ? '▾' : '▸'}</span>
                        <h3 className="font-serif text-base font-bold capitalize leading-tight text-ink sm:text-lg">
                          {cmd.clients?.nom || 'Client'}
                        </h3>
                        <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                          {cmd.reference}
                        </span>
                        <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${typeBadge.cls}`}>
                          {typeBadge.label}
                        </span>
                        {progress.personnalisationTerminee && (
                          <span className="rounded border border-emerald-400 bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                            ✔ Personnalisation terminée
                          </span>
                        )}
                        {cmd.chaine_production && (
                          <span className="rounded border border-gray-200 bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink">
                            {DESTINATION_LABELS[cmd.chaine_production] ?? cmd.chaine_production}
                          </span>
                        )}
                        {cmd.est_urgent && (
                          <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-extrabold text-white">
                            🔥 URGENT
                          </span>
                        )}
                        {parseProvenances(cmd.provenance).length > 0 ? (
                          <button
                            type="button"
                            disabled={!canEditProvenance}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canEditProvenance) setProvenanceModalCmd(cmd);
                            }}
                            title={canEditProvenance ? 'Modifier la provenance' : 'Provenance'}
                            className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-900 transition-colors hover:border-brand disabled:cursor-default"
                          >
                            📍 {cmd.provenance}
                          </button>
                        ) : (
                          canEditProvenance && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setProvenanceModalCmd(cmd);
                              }}
                              title="Définir la provenance"
                              className="rounded border border-dashed border-gray-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-500 transition-colors hover:border-brand hover:text-brand"
                            >
                              + Provenance
                            </button>
                          )
                        )}
                        {parsedUrgence && (
                          <span className="rounded bg-amber-400 px-2 py-0.5 text-[11px] font-bold text-ink">
                            ⚡ {parsedUrgence}
                          </span>
                        )}
                        {rdPausedLines.length > 0 && (
                          <span className="rounded border border-amber-400 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                            ⏸ Pause Express · {rdPausedResteCoupe} pcs coupées restantes
                          </span>
                        )}
                      </div>

                      {!compact && (
                        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border border-gray-100 bg-surface/60 px-3 py-2 text-[11px] sm:grid-cols-4">
                          <div>
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Commercial</div>
                            <div className="truncate font-semibold capitalize text-ink">
                              {cmd.commercial_nom?.trim() || '—'}
                              {cmd.suivi_par && (
                                <span className="ml-1 font-normal text-blue-800">({cmd.suivi_par})</span>
                              )}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Téléphone</div>
                            <div className="truncate font-semibold text-ink">
                              {(cmd.clients?.telephone || cmd.clients?.telephone_secours) ? (() => {
                                const ph = getActiveClientPhone(cmd.clients);
                                return (
                                  <span className={ph.tousHorsService ? 'text-brand line-through' : ''}>
                                    {ph.resume || cmd.clients?.telephone}
                                  </span>
                                );
                              })() : '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Créée le</div>
                            <div className="font-semibold text-ink">{formatDate(cmd.date_commande)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Livraison</div>
                            <div
                              className={`font-bold ${
                                isOverdue
                                  ? 'text-brand'
                                  : cmd.date_livraison
                                    ? 'text-ink'
                                    : 'text-gray-400'
                              }`}
                            >
                              {cmd.date_livraison ? formatDate(cmd.date_livraison) : 'Non définie'}
                              {isOverdue ? ' · Retard' : ''}
                            </div>
                          </div>
                        </div>
                      )}
                      {!compact && (
                        <div
                          className="mt-2 flex flex-wrap items-center gap-2"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold uppercase tracking-wide text-gray-400">État commande :</span>
                            {canEditSuiviStatuts ? (
                              <select
                                aria-label={`État commande ${cmd.reference}`}
                                value={cmd.statut_commercial ?? ''}
                                onChange={(e) =>
                                  updateSuiviStatut.mutate({
                                    commandeId: cmd.id,
                                    field: 'statut_commercial',
                                    value: e.target.value,
                                  })
                                }
                                className={`min-h-[30px] rounded-md border px-2 text-xs font-semibold focus:border-brand focus:outline-none ${
                                  cmd.statut_commercial
                                    ? STATUT_COMMERCIAL_CLASSES[cmd.statut_commercial] ?? 'border-gray-200 bg-white text-ink'
                                    : 'border-gray-200 bg-white text-gray-500'
                                }`}
                              >
                                <option value="">—</option>
                                {STATUT_COMMERCIAL_OPTIONS.map((o) => (
                                  <option key={o.value} value={o.value}>
                                    {o.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span
                                className={`rounded border px-2 py-0.5 text-xs font-bold ${
                                  cmd.statut_commercial
                                    ? STATUT_COMMERCIAL_CLASSES[cmd.statut_commercial] ?? 'border-gray-200 bg-gray-50 text-ink'
                                    : 'border-gray-200 bg-gray-50 text-gray-400'
                                }`}
                              >
                                {cmd.statut_commercial ? STATUT_COMMERCIAL_LABELS[cmd.statut_commercial] : '—'}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold uppercase tracking-wide text-gray-400">État livraison :</span>
                            {canEditSuiviStatuts ? (
                              <select
                                aria-label={`État livraison ${cmd.reference}`}
                                value={cmd.statut_livraison ?? ''}
                                onChange={(e) =>
                                  updateSuiviStatut.mutate({
                                    commandeId: cmd.id,
                                    field: 'statut_livraison',
                                    value: e.target.value,
                                  })
                                }
                                className={`min-h-[30px] rounded-md border px-2 text-xs font-semibold focus:border-brand focus:outline-none ${
                                  cmd.statut_livraison
                                    ? STATUT_LIVRAISON_CLASSES[cmd.statut_livraison] ?? 'border-gray-200 bg-white text-ink'
                                    : 'border-gray-200 bg-white text-gray-500'
                                }`}
                              >
                                <option value="">—</option>
                                {STATUT_LIVRAISON_OPTIONS.map((o) => (
                                  <option key={o.value} value={o.value}>
                                    {o.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span
                                className={`rounded border px-2 py-0.5 text-xs font-bold ${
                                  cmd.statut_livraison
                                    ? STATUT_LIVRAISON_CLASSES[cmd.statut_livraison] ?? 'border-gray-200 bg-gray-50 text-ink'
                                    : 'border-gray-200 bg-gray-50 text-gray-400'
                                }`}
                              >
                                {cmd.statut_livraison ? STATUT_LIVRAISON_LABELS[cmd.statut_livraison] : '—'}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="rounded-full bg-surface px-3 py-1 text-xs font-bold text-ink ring-1 ring-gray-200">
                        {totalPcs} pcs{expPcs > 0 ? ` · ${expPcs} liv.` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleExpand(cmd.id)}
                        className="min-h-[32px] rounded-md border border-gray-200 bg-surface px-2.5 text-xs font-semibold text-ink transition-colors hover:border-gray-400"
                      >
                        {isExpanded ? 'Masquer' : `Détails (${rawLines.length})`}
                      </button>
                    </div>
                  </div>

                  {/* Ligne 2 : Barre d'actions unifiée et discrète */}
                  {!compact && (isExpanded || canAccessDevis) && (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 pt-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canAccessDevis && (
                          <button
                            type="button"
                            onClick={() =>
                              setDevisCommande({
                                id: cmd.id,
                                reference: cmd.reference,
                                clientNom: cmd.clients?.nom || 'Client',
                                clientTel: cmd.clients?.telephone ?? null,
                                lignes: rawLines.map((l) => {
                                  const offName = l.articles_referentiel?.nom_officiel || l.modeles?.nom || 'Article';
                                  const details = [l.couleur, l.taille ? `T.${l.taille}` : ''].filter(Boolean).join(' · ');
                                  return {
                                    id: l.id,
                                    produit: details ? `${offName} (${details})` : offName,
                                    quantite: l.quantite,
                                  };
                                }),
                              })
                            }
                            className="min-h-[30px] rounded-md border border-gray-200 bg-white px-2.5 text-[11px] font-semibold text-ink transition-colors hover:border-brand hover:text-brand"
                          >
                            🧾 Devis
                          </button>
                        )}
                        {isExpanded && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                void generateBonCommandePdf({
                                  reference: cmd.reference,
                                  client: cmd.clients?.nom || 'Client',
                                  telephone: cmd.clients?.telephone,
                                  commercial: cmd.commercial_nom,
                                  dateCommande: cmd.date_commande,
                                  dateLivraison: cmd.date_livraison,
                                  notes: cmd.notes,
                                  rows: rawLines.map((l) => {
                                    const offName = l.articles_referentiel?.nom_officiel || l.modeles?.nom || 'Article';
                                    const specTxt = formatSpecsSummary(l.specs);
                                    return {
                                      article: specTxt ? `${offName} (${specTxt})` : offName,
                                      taille: l.taille,
                                      couleur: l.couleur,
                                      quantite: l.quantite,
                                      type_ligne: l.type_ligne,
                                      marquage: l.specs?.marquage || undefined,
                                    };
                                  }),
                                  images: cmdImgs.map((im) => ({ url: im.url, titre: im.titre, source: im.source })),
                                }).then(() => toast(`Bon de commande BC-${cmd.reference}.pdf téléchargé ✔`, 'ok'))
                                  .catch((e: Error) => toast(e?.message || 'Erreur lors de la génération du PDF', 'err'))
                              }
                              className="min-h-[30px] rounded-md bg-ink px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-gray-800"
                            >
                              📄 Bon PDF
                            </button>
                            {commercialCanEdit && (
                              <button
                                type="button"
                                onClick={() => (isEditingThis ? setEditingCmdId(null) : startEditCmd(cmd))}
                                className={`min-h-[30px] rounded-md border px-2.5 text-[11px] font-semibold transition-colors ${
                                  isEditingThis
                                    ? 'border-ink bg-ink text-white'
                                    : 'border-gray-200 bg-white text-ink hover:border-amber-400 hover:bg-amber-50'
                                }`}
                              >
                                {isEditingThis ? '✕ Fermer édition' : profile?.role === 'ordo' ? '✎ Confirmer / Produire' : '✎ Modifier'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setOpenHistoryCmdId(isHistoryOpen ? null : cmd.id)}
                              className={`min-h-[30px] rounded-md border px-2.5 text-[11px] font-semibold transition-colors ${
                                isHistoryOpen
                                  ? 'border-slate-500 bg-slate-100 text-ink'
                                  : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400 hover:text-ink'
                              }`}
                            >
                              🕒 Historique
                            </button>
                          </>
                        )}
                      </div>
                      {canDeleteThisOrder && (
                        <button
                          type="button"
                          disabled={deleteCmd.isPending}
                          onClick={() => {
                            const clientNom = cmd.clients?.nom || 'Client';
                            if (
                              window.confirm(
                                `Supprimer définitivement la commande ${cmd.reference} (${clientNom}) ?\n\nLes articles, tâches liées et logos associés seront également supprimés.`,
                              )
                            ) {
                              deleteCmd.mutate(cmd);
                            }
                          }}
                          className="min-h-[30px] rounded-md border border-red-200 bg-white px-2.5 text-[11px] font-semibold text-brand transition-colors hover:border-brand hover:bg-red-50 disabled:opacity-50"
                          title="Supprimer cette commande"
                        >
                          🗑 Supprimer
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* 2. Bandeau ÉTAT ACTUEL & AVANCEMENT (toujours visible même replié) */}
                <div className={`${isExpanded ? 'border-b' : ''} px-4 py-2.5 ${statusTone.surface}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-md px-2.5 py-0.5 text-xs font-bold ${statusTone.badge}`}>
                        {statusTone.headline}
                      </span>
                      {hasRuptureAlert && (
                        <span className="rounded-md border border-orange-300 bg-orange-100 px-2 py-0.5 text-xs font-bold text-orange-950">
                          🚨 Alerte rupture Ordo · {totalRupturePcs} pcs en rupture{totalReserveePcs > 0 ? ` · ${totalReserveePcs} réservées` : ''}
                        </span>
                      )}
                      <span className="text-xs font-medium text-gray-700">
                        {isTrulyPendingOrdo ? 'En attente de dispatch par le service Ordo' : detailed.resume}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-gray-200/90">
                        <div
                          className={`h-full rounded-full transition-all ${statusTone.bar}`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <span className="font-mono text-[11px] font-bold text-ink">{progressPct}%</span>
                    </div>
                  </div>

                  {isBlocked && blockedMotifs.length > 0 && (
                    <div className="mt-2 rounded-md border border-red-200 bg-white/90 px-2.5 py-1.5 text-xs text-red-900">
                      <strong>Motif de blocage :</strong> {blockedMotifs.join(' · ')}
                    </div>
                  )}

                  {/* Pipeline d'étapes dédupliqué et ordonné avec mise en évidence de l'étape actuelle */}
                  {(displayStages.length > 0 || aReserverCount > 0 || rdExpress || progress.broderieStatut !== 'absent' || progress.dtfStatut !== 'absent') && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {aReserverCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-purple-300 bg-purple-50 px-2 py-0.5 text-[11px] font-bold text-purple-900">
                            📦 Stock : {aReserverCount} à réserver
                          </span>
                        )}
                        {displayStages.map((st, idx) => {
                          const isCurrentHere = !progress.livree && currentStage?.role === st.role;
                          return (
                            <div key={st.role} className="inline-flex items-center gap-1.5">
                              {idx > 0 && <span className="text-[10px] text-gray-300">›</span>}
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                  st.status === 'termine'
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                    : st.status === 'bloque'
                                      ? 'border-red-400 bg-red-50 font-bold text-brand ring-1 ring-red-200'
                                      : st.status === 'en_cours'
                                        ? 'border-blue-400 bg-blue-50 font-bold text-blue-900 ring-1 ring-blue-200'
                                        : isCurrentHere
                                          ? 'border-amber-400 bg-amber-50 font-bold text-amber-950 ring-1 ring-amber-200'
                                          : 'border-gray-200 bg-white text-gray-600'
                                }`}
                              >
                                <span>
                                  {st.status === 'termine'
                                    ? '✓'
                                    : st.status === 'bloque'
                                      ? '⛔'
                                      : st.status === 'en_cours'
                                        ? '▶'
                                        : isCurrentHere
                                          ? '⏸'
                                          : '○'}
                                </span>
                                <span>{st.label}</span>
                                {isCurrentHere && st.status === 'a_faire' && (
                                  <span className="rounded bg-amber-200/80 px-1 text-[9px] font-extrabold uppercase text-amber-950">
                                    Ici
                                  </span>
                                )}
                                {st.total > 1 && (
                                  <span className="rounded bg-black/5 px-1 text-[10px] font-bold">
                                    {st.status === 'en_cours' || st.status === 'termine'
                                      ? `${st.done}/${st.total}`
                                      : `×${st.total}`}
                                  </span>
                                )}
                              </span>
                            </div>
                          );
                        })}

                        {rdExpress && (
                          <div className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-white px-2 py-0.5 text-[11px]">
                            <span className="font-semibold text-emerald-950">
                              Fait : <strong>{rdFait}/{rdTotal}</strong>
                            </span>
                            <span className="text-gray-300">·</span>
                            <span
                              className={`font-semibold ${
                                rdAllFin ? 'text-green-700' : rdPartFin ? 'text-blue-800' : 'text-gray-700'
                              }`}
                            >
                              Finition : <strong>{rdFin}/{rdTotal}</strong>
                            </span>
                            {canManageRdExpress && (
                              <Link
                                to="/etape/rd-express"
                                className="ml-1 rounded bg-surface px-1.5 py-0.5 text-[10px] font-bold text-brand hover:bg-brand hover:text-white"
                              >
                                Gérer →
                              </Link>
                            )}
                          </div>
                        )}

                        {progress.broderieStatut !== 'absent' && !aggStages.some((s) => s.role === 'responsable_broderie') && (
                          <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${BRANCH_CLASSES[progress.broderieStatut]}`}>
                            Broderie : {BRANCH_LABELS[progress.broderieStatut]}
                          </span>
                        )}
                        {progress.dtfStatut !== 'absent' && !aggStages.some((s) => s.role === 'responsable_impression') && (
                          <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${BRANCH_CLASSES[progress.dtfStatut]}`}>
                            DTF : {BRANCH_LABELS[progress.dtfStatut]}
                          </span>
                        )}
                    </div>
                  )}
                </div>

                {isCommercial && !commercialCanEdit && (
                  <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-900">
                    🔒 Lecture seule — modification impossible : {commercialLockReason}.
                  </div>
                )}

                {commercialCanEdit && isEditingThis && (
                  <div className="border-b border-brand/30 bg-brand/5 p-4">
                    <div className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">
                      Confirmer / Modifier la commande {cmd.reference} (quantité à produire &amp; surplus)
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Commercial</label>
                        <Input value={editCommercialNom} onChange={(e) => setEditCommercialNom(e.target.value)} className="!min-h-[38px] w-full text-sm" />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Suivi par</label>
                        <Input value={editSuiviPar} onChange={(e) => setEditSuiviPar(e.target.value)} placeholder="Ex: Yosr, Marwa…" className="!min-h-[38px] w-full text-sm" />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Date de livraison / Délai prévu</label>
                        <div className="flex items-center gap-1.5">
                          <Input
                            type="date"
                            value={editDateLivraison}
                            onChange={(e) => setEditDateLivraison(e.target.value)}
                            className="!min-h-[38px] w-full text-sm"
                          />
                          {editDateLivraison && (
                            <button
                              type="button"
                              onClick={() => setEditDateLivraison('')}
                              title="Effacer la date de livraison"
                              className="min-h-[38px] rounded border border-gray-300 bg-white px-2.5 text-xs font-bold text-gray-500 hover:border-brand hover:text-brand"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Note délai / urgence</label>
                        <Input
                          value={editNoteDelai}
                          onChange={(e) => setEditNoteDelai(e.target.value)}
                          placeholder="Ex: Date max 14 déc., 48h…"
                          className="!min-h-[38px] w-full text-sm"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 flex cursor-pointer items-center gap-2 text-xs font-bold text-brand">
                          <input
                            type="checkbox"
                            checked={editEstUrgent}
                            onChange={(e) => setEditEstUrgent(e.target.checked)}
                            className="h-4 w-4 accent-brand"
                          />
                          🔥 Commande urgente
                        </label>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Notes &amp; détails</label>
                        <textarea
                          rows={2}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          className="w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm text-ink"
                        />
                      </div>
                    </div>
                    <div className="mt-3 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-gray-700">
                          Lignes articles : Commandée · À produire · Surplus &amp; destination
                        </div>
                        <button
                          type="button"
                          onClick={() => addEditLine()}
                          className="rounded border border-brand/40 bg-white px-2.5 py-1 text-[11px] font-bold text-brand hover:bg-brand hover:text-white"
                        >
                          + Ajouter une ligne
                        </button>
                      </div>
                      <datalist id="suivi-edit-tailles-datalist">
                        {TAILLES_EDIT_RAPIDES.map((t) => <option key={t} value={t} />)}
                      </datalist>
                      <datalist id="suivi-edit-emplacements-datalist">
                        {EMPLACEMENTS_PERSO.map((emp) => <option key={emp} value={emp} />)}
                      </datalist>
                      {editLines.map((el, li) => {
                        const qteCmd = Number(el.quantite) || 0;
                        const qteProd = Number(el.quantite_a_produire) || 0;
                        const surplus = el.quantite !== '' && el.quantite_a_produire !== '' ? Math.max(0, qteProd - qteCmd) : 0;
                        const belowCmd = el.quantite !== '' && el.quantite_a_produire !== '' && qteProd < qteCmd;
                        const dejaProduite = Math.max(
                          editReceptionsByLine[el.id] ?? 0,
                          Number(el.rd_express_qte_faite ?? 0),
                        );
                        const belowProduced = !el.isNew && el.quantite_a_produire !== '' && qteProd < dejaProduite;
                        return (
                          <div key={el.id} className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-white p-2.5">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
                              <div className="sm:col-span-3">
                                <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Article</label>
                                {el.isNew ? (
                                  <ArticlePicker
                                    label=""
                                    selectedId={el.articleId ?? null}
                                    selectedName={el.article}
                                    categories={['catalogue', 'tep', 'valide']}
                                    placeholder="Choisir un article officiel…"
                                    onSelect={(refArt) =>
                                      setEditLines((prev) =>
                                        prev.map((x, idx) =>
                                          idx === li ? { ...x, articleId: refArt.id, article: refArt.nom_officiel } : x,
                                        ),
                                      )
                                    }
                                  />
                                ) : (
                                  <div className="py-1.5 text-xs font-bold capitalize text-ink">{el.article}</div>
                                )}
                              </div>
                              <div className="sm:col-span-2">
                                <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Taille</label>
                                <Input
                                  list="suivi-edit-tailles-datalist"
                                  value={el.taille}
                                  disabled={el.expedie}
                                  onChange={(e) => setEditLines((prev) => prev.map((x, idx) => (idx === li ? { ...x, taille: e.target.value } : x)))}
                                  placeholder="Taille"
                                  className="!min-h-[36px] w-full text-xs"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Couleur</label>
                                <Input
                                  value={el.couleur}
                                  disabled={el.expedie}
                                  onChange={(e) => setEditLines((prev) => prev.map((x, idx) => (idx === li ? { ...x, couleur: e.target.value } : x)))}
                                  placeholder="Couleur"
                                  className="!min-h-[36px] w-full text-xs"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <label className="mb-0.5 block text-[10px] font-bold text-gray-500">Commandée</label>
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  min={1}
                                  disabled={el.expedie}
                                  value={el.quantite}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setEditLines((prev) =>
                                      prev.map((x, idx) => {
                                        if (idx !== li) return x;
                                        const wasEqual = x.quantite_a_produire === x.quantite;
                                        if (raw === '') {
                                          return {
                                            ...x,
                                            quantite: '',
                                            quantite_a_produire: wasEqual ? '' : x.quantite_a_produire,
                                          };
                                        }
                                        const parsed = Number.parseInt(raw, 10);
                                        if (Number.isNaN(parsed)) return x;
                                        const nextCmd = Math.max(0, parsed);
                                        return {
                                          ...x,
                                          quantite: nextCmd,
                                          quantite_a_produire: wasEqual ? nextCmd : x.quantite_a_produire,
                                        };
                                      }),
                                    );
                                  }}
                                  onBlur={() => {
                                    setEditLines((prev) =>
                                      prev.map((x, idx) => {
                                        if (idx !== li) return x;
                                        if (x.quantite !== '' && x.quantite >= 1) return x;
                                        const wasEqual = x.quantite_a_produire === x.quantite;
                                        return {
                                          ...x,
                                          quantite: 1,
                                          quantite_a_produire: wasEqual ? Math.max(dejaProduite, 1) : x.quantite_a_produire,
                                        };
                                      }),
                                    );
                                  }}
                                  className="!min-h-[36px] w-full text-xs font-bold"
                                />
                              </div>
                              <div className="flex items-end gap-1.5 sm:col-span-3">
                                <div className="flex-1">
                                  <label className="mb-0.5 block text-[10px] font-bold text-brand">
                                    À produire {dejaProduite > 0 ? `(min ${dejaProduite})` : ''}
                                  </label>
                                  <Input
                                    type="number"
                                    inputMode="numeric"
                                    min={dejaProduite}
                                    disabled={el.expedie}
                                    value={el.quantite_a_produire}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      setEditLines((prev) =>
                                        prev.map((x, idx) => {
                                          if (idx !== li) return x;
                                          if (raw === '') return { ...x, quantite_a_produire: '' };
                                          const parsed = Number.parseInt(raw, 10);
                                          if (Number.isNaN(parsed)) return x;
                                          return { ...x, quantite_a_produire: Math.max(0, parsed) };
                                        }),
                                      );
                                    }}
                                    onBlur={() => {
                                      setEditLines((prev) =>
                                        prev.map((x, idx) =>
                                          idx === li && x.quantite_a_produire === ''
                                            ? { ...x, quantite_a_produire: Math.max(dejaProduite, Number(x.quantite) || 0) }
                                            : x,
                                        ),
                                      );
                                    }}
                                    className="!min-h-[36px] w-full border-brand/50 text-xs font-extrabold text-brand"
                                  />
                                </div>
                                {!el.expedie && editLines.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => setEditLines((prev) => prev.filter((_, idx) => idx !== li))}
                                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-gray-200 text-xs font-bold text-gray-500 hover:border-red-300 hover:text-brand"
                                    title="Supprimer cette ligne"
                                  >
                                    ×
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Type article (Standard / Personnalisée) + Type de personnalisation (DTF / Broderie / …) + Emplacement */}
                            <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2 text-[11px]">
                              <div className="flex items-center gap-1">
                                <span className="font-bold text-gray-500">Type :</span>
                                {(['standard', 'personnalise'] as const).map((tl) => (
                                  <button
                                    key={tl}
                                    type="button"
                                    disabled={el.expedie}
                                    onClick={() =>
                                      setEditLines((prev) =>
                                        prev.map((x, idx) => (idx === li ? { ...x, type_ligne: tl } : x)),
                                      )
                                    }
                                    className={`min-h-[28px] rounded-md border px-2 font-bold transition-colors disabled:opacity-45 ${
                                      el.type_ligne === tl
                                        ? tl === 'standard'
                                          ? 'border-blue-600 bg-blue-600 text-white'
                                          : 'border-amber-600 bg-amber-600 text-white'
                                        : 'border-gray-200 bg-surface text-gray-700 hover:border-gray-400'
                                    }`}
                                  >
                                    {tl === 'standard' ? 'Standard' : 'Personnalisée'}
                                  </button>
                                ))}
                              </div>

                              <div className="flex flex-wrap items-center gap-1">
                                <span className="font-bold text-gray-500">Personnalisation :</span>
                                {TYPES_MARQUAGE.map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    disabled={el.expedie}
                                    onClick={() =>
                                      setEditLines((prev) =>
                                        prev.map((x, idx) =>
                                          idx === li
                                            ? {
                                                ...x,
                                                marquage: m,
                                                emplacement: m === 'Sans marquage' ? '' : x.emplacement,
                                              }
                                            : x,
                                        ),
                                      )
                                    }
                                    className={`min-h-[28px] rounded-md border px-2 font-bold transition-colors disabled:opacity-45 ${
                                      el.marquage === m
                                        ? 'border-brand bg-brand text-white'
                                        : 'border-gray-200 bg-white text-ink hover:border-brand'
                                    }`}
                                  >
                                    {m}
                                  </button>
                                ))}
                              </div>

                              {el.marquage !== 'Sans marquage' && (
                                <div className="flex min-w-[180px] flex-1 items-center gap-1">
                                  <span className="shrink-0 font-bold text-gray-500">Emplacement :</span>
                                  <Input
                                    list="suivi-edit-emplacements-datalist"
                                    value={el.emplacement}
                                    disabled={el.expedie}
                                    onChange={(e) =>
                                      setEditLines((prev) =>
                                        prev.map((x, idx) => (idx === li ? { ...x, emplacement: e.target.value } : x)),
                                      )
                                    }
                                    placeholder="Ex: Cœur / Poitrine, Dos…"
                                    className="!min-h-[28px] w-full text-[11px]"
                                  />
                                </div>
                              )}
                            </div>

                            {/* Bloc Surplus (uniquement si À produire > Commandée) */}
                            {surplus > 0 && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs">
                                <div className="font-bold text-blue-950">
                                  📦 Surplus prévu : <span className="text-brand">+{surplus} pcs</span>{' '}
                                  <span className="font-normal text-blue-800">(entrera en stock uniquement après réception réelle)</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] font-bold text-blue-950">Destination * :</span>
                                  {([
                                    ['semi_fini', 'Stock semi-fini'],
                                    ['stock_fini', 'Stock fini'],
                                  ] as const).map(([dest, lbl]) => (
                                    <button
                                      key={dest}
                                      type="button"
                                      onClick={() =>
                                        setEditLines((prev) =>
                                          prev.map((x, idx) => (idx === li ? { ...x, surplus_destination: dest } : x)),
                                        )
                                      }
                                      className={`min-h-[32px] rounded-full border px-3 text-[11px] font-bold transition-colors ${
                                        el.surplus_destination === dest
                                          ? 'border-brand bg-brand text-white'
                                          : 'border-blue-300 bg-white text-blue-900 hover:border-brand'
                                      }`}
                                    >
                                      {el.surplus_destination === dest ? `✓ ${lbl}` : lbl}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Erreur si À produire < déjà produite */}
                            {belowProduced && (
                              <div className="rounded-md border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-bold text-brand">
                                ⛔ La quantité à produire ({el.quantite_a_produire}) ne peut pas être inférieure à la quantité déjà produite ({dejaProduite} pcs).
                              </div>
                            )}

                            {/* Avertissement + motif obligatoire si À produire < Commandée */}
                            {belowCmd && (
                              <div className="flex flex-col gap-1.5 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                                <div className="font-bold">
                                  ⚠ Attention : la quantité à produire ({el.quantite_a_produire} pcs) est inférieure à la quantité commandée ({el.quantite} pcs).
                                </div>
                                <Input
                                  value={el.motif_ecart_production}
                                  onChange={(e) =>
                                    setEditLines((prev) =>
                                      prev.map((x, idx) => (idx === li ? { ...x, motif_ecart_production: e.target.value } : x)),
                                    )
                                  }
                                  placeholder="Motif obligatoire (ex: partie déjà en stock, accord client…)"
                                  className="!min-h-[36px] bg-white text-xs"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      <Btn variant="ghost" onClick={() => setEditingCmdId(null)}>Annuler</Btn>
                      <Btn disabled={saveCmdEdit.isPending} onClick={() => saveCmdEdit.mutate(cmd)}>
                        {saveCmdEdit.isPending ? 'Enregistrement...' : '✓ Enregistrer les modifications'}
                      </Btn>
                    </div>
                  </div>
                )}

                {!compact && isHistoryOpen && (
                  <div className="border-b border-gray-200 bg-slate-50 px-4 py-3">
                    <div className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">
                      Historique des modifications
                    </div>
                    {loadingHistory ? (
                      <div className="text-xs text-gray-500">Chargement…</div>
                    ) : !cmdHistory.length ? (
                      <div className="text-xs text-gray-500">Aucune modification enregistrée pour cette commande.</div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {cmdHistory.map((h) => (
                          <div key={h.id} className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700">
                            <span className="font-semibold text-ink">{h.auteur?.full_name ?? 'Utilisateur'}</span>
                            {' · '}
                            <span className="text-slate-500">{formatDateTime(h.created_at)}</span>
                            {h.champ && (
                              <>
                                {' · '}
                                <span className="font-semibold text-brand">{h.champ}</span>
                              </>
                            )}
                            {(h.ancienne_valeur || h.nouvelle_valeur) && (
                              <div className="mt-0.5 text-[11px] text-slate-600">
                                <span className="text-red-700 line-through">{h.ancienne_valeur || '—'}</span>
                                {' → '}
                                <span className="font-semibold text-green-800">{h.nouvelle_valeur || '—'}</span>
                              </div>
                            )}
                            {h.motif && (
                              <div className="mt-0.5 text-[11px] italic text-amber-900">
                                Motif : {h.motif}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* 3. Corps détaillé : Articles organisés en colonnes propres + photos intégrées + notes */}
                {isExpanded && (
                  <>
                    <div className="flex flex-col gap-3 px-4 py-3">
                      {rawLines.length > 0 && (() => {
                        const parsedSuivi = parseOrderNotesSuivi(cmd.notes);
                        const matchedIdx = new Set<number>();
                        const etapeByLineId = new Map(detailed.lignes.map((dl) => [dl.id, dl]));
                        const stockByLineId = new Map(stockArticleDetails.map((d) => [d.id, d]));
                        const hasAnyStdStock = stockArticleDetails.length > 0;

                        const byArticle = new Map<string, typeof rawLines>();
                        for (const l of rawLines) {
                          const k = l.modeles?.nom ?? 'Article';
                          byArticle.set(k, [...(byArticle.get(k) ?? []), l]);
                        }

                        return (
                          <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 bg-surface/60 px-3 py-2">
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-bold uppercase tracking-wide text-gray-600">
                                  Articles ({rawLines.length})
                                </span>
                                {hasRuptureAlert && (
                                  <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-900">
                                    🚨 {totalRupturePcs} rupture{totalReserveePcs > 0 ? ` · ${totalReserveePcs} rés.` : ''}
                                  </span>
                                )}
                              </div>
                              {cmdImgs.length > 0 && (
                                <ImageThumbs
                                  images={cmdImgs.map((im) => ({
                                    source: im.source,
                                    url: im.url,
                                    titre: im.titre,
                                    produit_url: im.produit_url,
                                  }))}
                                />
                              )}
                            </div>

                            <div className="overflow-x-auto">
                              <table className="w-full border-collapse text-left text-xs">
                                <thead>
                                  <tr className="border-b border-gray-100 bg-gray-50/70 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                                    <th className="px-3 py-2">Article</th>
                                    <th className="px-2.5 py-2">Couleur / Taille</th>
                                    <th className="px-2.5 py-2">Marquage</th>
                                    <th className="px-2.5 py-2 text-right">Qté</th>
                                    {hasAnyStdStock && (
                                      <>
                                        <th className="px-2 py-2 text-center">Rés.</th>
                                        <th className="px-2 py-2 text-center">Rup.</th>
                                      </>
                                    )}
                                    <th className="px-3 py-2 text-right">Étape</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                  {[...byArticle.entries()].flatMap(([artName, artLines]) => {
                                    const norm = artName.trim().toLowerCase();
                                    const nIdx = parsedSuivi.items.findIndex(
                                      (it, i) => !matchedIdx.has(i) && it.nom.trim().toLowerCase() === norm,
                                    );
                                    const noteItem = nIdx >= 0 ? (matchedIdx.add(nIdx), parsedSuivi.items[nIdx]) : null;

                                    return artLines.map((l, idx) => {
                                      const dl = etapeByLineId.get(l.id);
                                      const sd = stockByLineId.get(l.id);
                                      const isStd = l.type_ligne === 'standard';
                                      const st = l.expedie ? 'livre' : (l.statut_ligne ?? (isStd ? 'a_reserver' : 'en_production'));
                                      const decisionLabel = sd?.manqueOrdo
                                        ? sd.manqueOrdo.statut === 'en_attente'
                                          ? '⏳ Alerte Ordo'
                                          : sd.manqueOrdo.statut === 'fournisseur'
                                            ? '📞 Fournisseur'
                                            : sd.manqueOrdo.statut === 'reassort_traceur'
                                              ? '📐 Réassort → Traceur'
                                              : sd.manqueOrdo.statut === 'envoye_modeliste'
                                                ? '✂ Modéliste'
                                                : '📝 Décision Ordo'
                                        : null;
                                      const processLabel =
                                        l.expedie || st === 'livre'
                                          ? '✔ Livrée'
                                          : isStd
                                            ? st === 'reserve' || st === 'disponible'
                                              ? '✔ Réservée'
                                              : dl?.etape || STATUT_LIGNE_LABELS[st] || st
                                            : isTrulyPendingOrdo
                                              ? 'En attente Ordo'
                                              : dl?.etape || STATUT_LIGNE_LABELS[st] || st;
                                      const marquageVal = l.specs?.marquage || (idx === 0 ? noteItem?.marquage : '') || '';
                                      const empVal = l.specs?.emplacement || (idx === 0 ? noteItem?.emplacement : '') || '';
                                      const extraSpecs = [
                                        l.specs?.tissu,
                                        l.specs?.bande_fluo ? `Fluo ${l.specs.bande_fluo}` : '',
                                        l.specs?.col ? `Col ${l.specs.col}` : '',
                                        l.specs?.fermeture,
                                        l.specs?.poches ? `Poches ${l.specs.poches}` : '',
                                      ].filter(Boolean);

                                      return (
                                        <tr
                                          key={l.id}
                                          className={
                                            dl?.bloquee
                                              ? 'bg-red-50/40'
                                              : sd && sd.rupture > 0
                                                ? 'bg-orange-50/35'
                                                : 'hover:bg-gray-50/50'
                                          }
                                        >
                                          <td className="px-3 py-2.5">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <span className="font-semibold text-ink">
                                                {l.articles_referentiel?.nom_officiel || artName}
                                              </span>
                                              <span className={`rounded px-1.5 py-0.2 text-[10px] font-semibold ${isStd ? 'bg-blue-50 text-blue-700' : 'bg-amber-50 text-amber-800'}`}>
                                                {isStd ? 'Std' : 'Perso'}
                                              </span>
                                            </div>
                                            {extraSpecs.length > 0 && (
                                              <div className="mt-0.5 text-[11px] text-gray-500">
                                                {extraSpecs.join(' · ')}
                                              </div>
                                            )}
                                          </td>
                                          <td className="px-2.5 py-2.5 text-gray-700">
                                            <span className="font-medium text-ink">{l.couleur || '—'}</span>
                                            <span className="mx-1 text-gray-300">·</span>
                                            <span className="font-semibold text-gray-600">{l.taille || '—'}</span>
                                          </td>
                                          <td className="px-2.5 py-2.5">
                                            {marquageVal ? (
                                              <div className="flex flex-col items-start gap-0.5">
                                                <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-bold text-brand">
                                                  {marquageVal}
                                                </span>
                                                {empVal && (
                                                  <span className="text-[10px] text-gray-500">{empVal}</span>
                                                )}
                                              </div>
                                            ) : (
                                              <span className="text-gray-400">—</span>
                                            )}
                                          </td>
                                          <td className="px-2.5 py-2.5 text-right font-bold text-ink">
                                            <div>{l.quantite}</div>
                                            {l.quantite_a_produire != null && l.quantite_a_produire !== l.quantite && (
                                              <div className="mt-0.5 text-[10px] font-bold text-brand">
                                                Prod. {l.quantite_a_produire}
                                                {l.quantite_a_produire > l.quantite && (
                                                  <span className="ml-1 font-normal text-blue-700">
                                                    (+{l.quantite_a_produire - l.quantite} {l.surplus_destination === 'semi_fini' ? 'SF' : 'Stock'})
                                                  </span>
                                                )}
                                              </div>
                                            )}
                                          </td>
                                          {hasAnyStdStock && (
                                            <>
                                              <td className="px-2 py-2.5 text-center font-bold text-green-700">
                                                {sd ? sd.reservee : '—'}
                                              </td>
                                              <td className={`px-2 py-2.5 text-center font-bold ${sd && sd.rupture > 0 ? 'text-brand' : 'text-gray-400'}`}>
                                                {sd ? sd.rupture : '—'}
                                              </td>
                                            </>
                                          )}
                                          <td className="px-3 py-2.5 text-right">
                                            <div className="flex flex-wrap items-center justify-end gap-1">
                                              {decisionLabel && (
                                                <span className="rounded border border-orange-300 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-950">
                                                  {decisionLabel}
                                                </span>
                                              )}
                                              <span
                                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                                  dl?.bloquee
                                                    ? 'border-brand bg-red-50 text-brand'
                                                    : dl?.livree || dl?.pret
                                                      ? 'border-green-300 bg-green-50 text-green-800'
                                                      : STATUT_LIGNE_CLASSES[st] || 'border-blue-200 bg-blue-50 text-blue-900'
                                                }`}
                                              >
                                                {processLabel}
                                              </span>
                                              {sd?.manqueOrdo?.decision_note && (
                                                <span className="text-[10px] text-gray-500">
                                                  ({sd.manqueOrdo.decision_note})
                                                </span>
                                              )}
                                            </div>
                                          </td>
                                        </tr>
                                      );
                                    });
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        );
                      })()}
                  {/* Palette de couleurs du client + Complément détails logo sur commande existante */}
                  {!compact && cmd.client_id && (
                    <ClientPaletteEditor clientId={cmd.client_id} clientNom={cmd.clients?.nom} compact />
                  )}
                  {!compact && (
                    <CommandeConceptionsLogoSection commandeId={cmd.id} defaultDestination="tous" />
                  )}

                  {/* Alertes de changement (Commerciaux / Graphistes) */}
                  <CommandeAlertesChangementBlock commandeId={cmd.id} compact={compact} />

                  {/* Notes & consignes (instructions longues repliées par défaut, notes équipe toujours visibles) */}
                  <HighlightedNotesBlock
                    commandeId={cmd.id}
                    legacyNote={cmd.notes}
                    allowAdd={!compact}
                    collapseLegacy={rawLines.length > 0}
                  />

                      {/* Suivi Responsable Stock : Reçu vs Production (barre compacte dépliable) */}
                      {!compact && rawLines.length > 0 && (
                        <StockReceptionsPanel commandeId={cmd.id} lignes={rawLines} />
                      )}
                    </div>

                    {/* 4. Pied de carte discret : Dernière activité */}
                    <LastUpdateBadge
                      at={effectiveUpdAt}
                      by={effectiveUpdBy}
                      role={effectiveUpdRole}
                      summary={effectiveUpdSummary}
                      minimal
                    />
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      {/* En bas : Archives mensuelles des commandes livrées (En attente en haut → En cours au milieu → Livrées en bas) */}
      {statusFilter !== 'livree' && deliveredBuckets.length > 0 && (
        <MonthlyArchiveBar
          title="Commandes livrées — Archives par mois"
          buckets={deliveredBuckets}
          selectedMonth={null}
          onSelectMonth={(monthKey) => {
            if (monthKey) {
              setStatusFilter('livree');
              setArchiveMonth(monthKey);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }}
          allowAll
          onDownloadPdf={handleDownloadArchivePdf}
          pdfBusy={archivePdfBusy}
        />
      )}

      {devisCommande && (
        <DevisCommandeModal commande={devisCommande} onClose={() => setDevisCommande(null)} />
      )}

      <ProvenancePickerModal
        open={Boolean(provenanceModalCmd)}
        value={provenanceModalCmd?.provenance ?? ''}
        title={provenanceModalCmd ? `Provenance — ${provenanceModalCmd.reference}` : 'Provenance'}
        saving={updateProvenance.isPending}
        onClose={() => setProvenanceModalCmd(null)}
        onSave={(val) => {
          if (!provenanceModalCmd) return;
          updateProvenance.mutate({ commandeId: provenanceModalCmd.id, provenance: val });
        }}
      />
    </div>
  );
}

export default function SuiviCommandes() {
  const { profile } = useAuth();
  const canCreateCommande = profile?.role === 'commercial' || profile?.role === 'graphiste';
  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          canCreateCommande ? (
            <Link
              to="/nouvelle-commande"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-brand px-3.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-brand-dark"
            >
              + Nouvelle commande
            </Link>
          ) : undefined
        }
      >
        Suivi des commandes
      </PageTitle>
      <CommandesStatusTable />
    </div>
  );
}
