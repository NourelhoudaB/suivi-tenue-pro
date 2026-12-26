import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useProfiles } from '../lib/queries';
import {
  formatTailles, inferNatureProductionFromCommande, mergeTaskAndCommandeImages, parsePltFiles, parseTaillesInput, resolveTaskNatureProduction, shiftDate, todayDateStr,
  useCommandeImages, useTacheModeles, useTachesJourOuPeriode,
} from '../lib/planJour';
import { PlanCalendar } from '../components/PlanCalendar';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import {
  DESTINATION_LABELS, DESTINATIONS_ETIQUETAGE, EMPLACEMENTS_PERSO, isRdOrExpress,
  NATURE_PRODUCTION_CLASSES, NATURE_PRODUCTION_OPTIONS,
  OPERATEURS_ETIQUETAGE, PRIORITE_LABELS, PRODUCTION_ROLES, ROLE_LABELS,
  STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS, TYPE_TRAVAIL_FORM_OPTIONS, TYPE_TRAVAIL_LABELS, TYPES_MARQUAGE,
} from '../lib/constants';
import { ReservationsStockPanel } from './ReservationsStock';
import { formatDate, formatTaskDuration, matchesOrderSearch } from '../lib/format';
import { detectPersoCibleFromLignes, validateEtiquetageSplit } from '../lib/impressionSort';
import type { AppRole, EtiquetagePersoCible, NatureProduction, Priorite, ProductionRole, SemiFiniStock, TacheJour, TacheModele, TypeTravail, UserRoleRow } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import ImagePicker, { ImageThumbs, type PickedImage } from '../components/ImagePicker';
import { ArticlePicker } from '../components/ArticlePicker';
import { HighlightedNotesBlock, LastUpdateBadge } from '../components/CommandeNotesAndUpdate';
import { OrdoManquesPanel } from '../components/OrdoManquesPanel';
import { ReportOrdoPanel } from '../components/ReportOrdoPanel';
import { useActiveMissionsJour } from '../components/MissionDuJourBanner';
import { useToast } from '../components/Toast';

interface ComboOption {
  id: string;
  label: string;
  sub?: string;
}

/** Champ double mode : saisie libre OU sélection dans une liste pop-up. */
function ComboField({
  label,
  placeholder,
  value,
  options,
  onChangeText,
  onSelectOption,
}: {
  label: string;
  placeholder: string;
  value: string;
  options: ComboOption[];
  onChangeText: (text: string) => void;
  onSelectOption: (opt: ComboOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const filtered = useMemo(() => {
    if (!value.trim()) return options.slice(0, 25);
    return options.filter((o) => matchesOrderSearch(value, [o.label, o.sub])).slice(0, 25);
  }, [options, value]);

  return (
    <div className="relative">
      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">{label}</label>
      <div className="flex">
        <Input
          value={value}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 160)}
          onChange={(e) => {
            onChangeText(e.target.value);
            setOpen(true);
          }}
          className="!min-h-[42px] w-full rounded-r-none text-xs"
        />
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
          className="flex min-h-[42px] w-10 shrink-0 items-center justify-center rounded-r border border-l-0 border-gray-300 bg-surface text-xs font-bold text-ink hover:border-brand"
          aria-label={`Choisir ${label}`}
        >
          ▾
        </button>
      </div>
      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 max-h-52 overflow-y-auto rounded border border-gray-300 bg-white shadow-lg">
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-xs text-gray-500">
              Aucune correspondance — la valeur saisie sera enregistrée directement.
            </div>
          ) : (
            filtered.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelectOption(opt);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 border-b border-gray-100 px-3 py-2 text-left text-xs hover:bg-surface last:border-0"
              >
                <span className="font-semibold text-ink">{opt.label}</span>
                {opt.sub && <span className="truncate text-[11px] text-gray-500">{opt.sub}</span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

interface FormState {
  id?: string;
  task_date: string;
  role_cible: ProductionRole;
  assigne_a: string;
  commande_id: string;
  commande_ref: string;
  ordre_id: string;
  of_numero: string;
  modele: string;
  titre: string;
  instructions: string;
  priorite: Priorite;
  type_travail: TypeTravail;
  nature_production: NatureProduction | '';
  etiquetage_perso_cible: EtiquetagePersoCible;
  etiquetage_qte_broderie: string;
  etiquetage_qte_dtf: string;
  etiquetage_qte_les_deux: string;
  etiquetage_qte_standard: string;
  echeance: string;
  tissu_ref: string;
  tissu_couleur: string;
  tissu_dispo_m: string;
  laize_cm: string;
  nb_plis: string;
  fournisseur: string;
  longueur_matelas: string;
  lot: string;
  tailles_txt: string;
  quantite_prevue: string;
  ref_trace_tache_id: string;
  priorite_coupe: string;
  nb_bundles: string;
  consignes_etiquette: string;
  consignes_transfert: string;
  etiquetage_destination: string;
  etiquetage_operateur: string;
  semi_fini_stock_id: string;
  semi_fini_etat: string;
  semi_fini_qte_remise: string;
  texte_logo: string;
  dimensions_logo: string;
  produit_fini: boolean;
  broderie_provenance: 'etiquetage' | 'stock';
  wilcom_fiche_notes: string;
  type_marquage: string;
  emplacements_list: string[];
  emplacements_autre: string;
  existing_extras: Record<string, string>;
  images: PickedImage[];
}

const emptyForm = (role: ProductionRole = 'modeliste', taskDate?: string): FormState => ({
  task_date: taskDate || todayDateStr(),
  role_cible: role === 'responsable_stock' ? 'modeliste' : role, assigne_a: '', commande_id: '', commande_ref: '', ordre_id: '', of_numero: '', modele: '',
  titre: '', instructions: '', priorite: 'normale', type_travail: 'fabrication', nature_production: '', etiquetage_perso_cible: 'aucune', etiquetage_qte_broderie: '', etiquetage_qte_dtf: '', etiquetage_qte_les_deux: '', etiquetage_qte_standard: '', echeance: '',
  tissu_ref: '', tissu_couleur: '', tissu_dispo_m: '', laize_cm: '', nb_plis: '',
  fournisseur: '', longueur_matelas: '', lot: '', tailles_txt: '', quantite_prevue: '',
  ref_trace_tache_id: '', priorite_coupe: '', nb_bundles: '', consignes_etiquette: '',
  consignes_transfert: '', etiquetage_destination: '', etiquetage_operateur: '', semi_fini_stock_id: '', semi_fini_etat: '', semi_fini_qte_remise: '', texte_logo: '', dimensions_logo: '',
  produit_fini: false, broderie_provenance: 'etiquetage', wilcom_fiche_notes: '',
  type_marquage: '', emplacements_list: [], emplacements_autre: '', existing_extras: {}, images: [],
});

function parseEmplacements(raw?: string): { list: string[]; autre: string } {
  if (!raw) return { list: [], autre: '' };
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const known = new Set<string>(EMPLACEMENTS_PERSO);
  const list = parts.filter((p) => known.has(p));
  const autre = parts.filter((p) => !known.has(p)).join(', ');
  return { list, autre };
}

function taskToForm(t: TacheJour): FormState {
  const d = t.tache_details;
  const ex = d?.extras ?? {};
  const emp = parseEmplacements(ex.emplacements);
  return {
    id: t.id,
    task_date: t.date || todayDateStr(),
    role_cible: (
      t.role_cible === 'presse_1' || t.role_cible === 'presse_2' || t.role_cible === 'presse_3' || t.role_cible === 'agent_impression'
        ? 'responsable_impression'
        : (PRODUCTION_ROLES.includes(t.role_cible as ProductionRole) ? t.role_cible : 'modeliste')
    ) as ProductionRole,
    assigne_a: t.assigne_a ?? '',
    commande_id: t.commande_id ?? '',
    commande_ref: ex.commande_ref || t.commandes?.reference || '',
    ordre_id: t.ordre_id ?? '',
    of_numero: ex.of_numero || t.ordres_production?.numero || '',
    modele: t.modele,
    titre: t.titre,
    instructions: t.instructions,
    priorite: t.priorite,
    type_travail: t.type_travail ?? 'fabrication',
    nature_production: resolveTaskNatureProduction(t) ?? '',
    etiquetage_perso_cible: t.etiquetage_perso_cible ?? 'aucune',
    etiquetage_qte_broderie: ex.etiquetage_qte_broderie ?? '',
    etiquetage_qte_dtf: ex.etiquetage_qte_dtf ?? '',
    etiquetage_qte_les_deux: ex.etiquetage_qte_les_deux ?? '',
    etiquetage_qte_standard: ex.etiquetage_qte_standard ?? '',
    echeance: t.echeance ? t.echeance.slice(0, 16) : '',
    tissu_ref: d?.tissu_ref ?? '',
    tissu_couleur: d?.tissu_couleur ?? '',
    tissu_dispo_m: d?.tissu_dispo_m != null ? String(d.tissu_dispo_m) : '',
    laize_cm: d?.laize_cm != null ? String(d.laize_cm) : '',
    nb_plis: d?.nb_plis != null ? String(d.nb_plis) : '',
    fournisseur: d?.fournisseur ?? '',
    longueur_matelas: d?.longueur_matelas != null ? String(d.longueur_matelas) : '',
    lot: d?.lot ?? '',
    tailles_txt: formatTailles(d?.tailles),
    quantite_prevue: d?.quantite_prevue ? String(d.quantite_prevue) : '',
    ref_trace_tache_id: ex.ref_trace_tache_id ?? '',
    priorite_coupe: ex.priorite_coupe ?? '',
    nb_bundles: ex.nb_bundles ?? '',
    consignes_etiquette: ex.consignes_etiquette ?? '',
    consignes_transfert: ex.consignes_transfert ?? '',
    etiquetage_destination: ex.etiquetage_destination ?? '',
    etiquetage_operateur: ex.etiquetage_operateur ?? '',
    semi_fini_stock_id: ex.semi_fini_stock_id ?? '',
    semi_fini_etat: ex.semi_fini_etat ?? '',
    semi_fini_qte_remise: ex.semi_fini_qte_remise ?? '',
    texte_logo: ex.texte_logo ?? '',
    dimensions_logo: ex.dimensions_logo ?? '',
    produit_fini: ex.produit_fini === '1',
    broderie_provenance: ex.broderie_provenance === 'stock' ? 'stock' : 'etiquetage',
    wilcom_fiche_notes: ex.wilcom_fiche_notes ?? '',
    type_marquage: ex.type_marquage ?? '',
    emplacements_list: emp.list,
    emplacements_autre: emp.autre,
    existing_extras: { ...ex },
    images: (t.task_images ?? []).map((i) => ({ source: i.source, url: i.url, titre: i.titre, produit_url: i.produit_url })),
  };
}

export default function PlanDuJour() {
  const { profile } = useAuth();
  const isOrdo = profile?.role === 'ordo';
  const qc = useQueryClient();
  const toast = useToast();
  const dp = useDateOrPeriodState();
  const date = dp.date;
  const setDate = dp.setDate;
  const [roleTab, setRoleTab] = useState<'all' | ProductionRole>('all');
  const [personFilter, setPersonFilter] = useState<string>('all');
  const [searchCmd, setSearchCmd] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [showTech, setShowTech] = useState(false);
  const [showExtra, setShowExtra] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm('modeliste'));
  const [dragId, setDragId] = useState<string | null>(null);
  const [showEtiqPopup, setShowEtiqPopup] = useState(false);
  const [showEtiqCmdPopup, setShowEtiqCmdPopup] = useState(false);
  const [etiqCmdSearch, setEtiqCmdSearch] = useState('');
  const [sfPopupSearch, setSfPopupSearch] = useState('');
  const [sfPopupFilter, setSfPopupFilter] = useState<'all' | 'coupé' | 'pret a couture' | 'en cours'>('all');
  const [selectedSfLots, setSelectedSfLots] = useState<
    Array<{
      row: SemiFiniStock;
      restant: number | null;
      etatDisplay: string;
      qte: string;
      qteBroderie: string;
      qteDtf: string;
      qteLesDeux: string;
      qteStandard: string;
    }>
  >([]);

  const { data: tasks = [], isLoading } = useTachesJourOuPeriode(dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: profiles = [] } = useProfiles();
  const { data: modelesTache = [] } = useTacheModeles();

  const taskCmdIds = useMemo(() => tasks.map((t) => t.commande_id).filter(Boolean) as string[], [tasks]);
  const { data: imagesByCmd } = useCommandeImages(taskCmdIds);

  const { data: semiFiniList = [] } = useQuery({
    queryKey: ['semi_fini_stock', 'popup'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_stock')
        .select('*')
        .neq('etat', 'sorti')
        .order('date_entree', { ascending: false })
        .limit(200);
      if (error) return [] as SemiFiniStock[];
      return (data ?? []) as unknown as SemiFiniStock[];
    },
  });

  const semiFiniDispo = useMemo(() => {
    const q = sfPopupSearch.trim().toLowerCase();
    return semiFiniList
      .map((row) => {
        const sorties = Array.isArray(row.sorties) ? row.sorties : [];
        const totalSorti = sorties.reduce((s, x) => s + (Number(x.quantite) || 0), 0);
        const restant = row.qte_coupe_initial != null ? Math.max(0, row.qte_coupe_initial - totalSorti) : null;
        return { row, restant };
      })
      .filter(({ row, restant }) => {
        if (restant !== null && restant <= 0) return false;
        const et = row.etat.toLowerCase();
        if (sfPopupFilter !== 'all' && et !== sfPopupFilter) return false;
        if (!q) return true;
        return `${row.article} ${row.couleur} ${row.taille} ${row.etat} ${row.remarque}`.toLowerCase().includes(q);
      });
  }, [semiFiniList, sfPopupSearch, sfPopupFilter]);

  const { data: allUserRoles = [] } = useQuery({
    queryKey: ['user_roles', 'all'],
    queryFn: async () => {
      const { data, error } = await supabase.from('user_roles').select('user_id, role');
      if (error) return [] as UserRoleRow[];
      return (data ?? []) as UserRoleRow[];
    },
  });

  const { data: commandes = [] } = useQuery({
    queryKey: ['commandes', 'mini_full'],
    queryFn: async () => {
      const { data } = await supabase
        .from('commandes')
        .select('id, reference, date_livraison, notes, commercial_nom, clients(nom, telephone, telephone_secours), commande_lignes(id, taille, couleur, quantite, quantite_a_produire, type_ligne, specs, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(150);
      return (data ?? []) as unknown as {
        id: string;
        reference: string;
        date_livraison: string | null;
        notes: string | null;
        commercial_nom: string | null;
        clients?: { nom: string; telephone?: string | null; telephone_secours?: string | null } | null;
        commande_lignes?: { id: string; taille: string; couleur: string; quantite: number; quantite_a_produire?: number | null; type_ligne?: string | null; specs?: { marquage?: string } | null; modeles?: { nom: string } | null }[];
      }[];
    },
  });

  async function applyCommandeToForm(cmdId: string, specificArticle?: string) {
    const c = commandes.find((x) => x.id === cmdId);
    if (!c) return;
    const allLines = c.commande_lignes ?? [];
    const lines = specificArticle
      ? allLines.filter((l) => (l.modeles?.nom ?? 'Article') === specificArticle)
      : allLines;
    const totalQte = lines.reduce((s, l) => s + (l.quantite_a_produire ?? l.quantite), 0);
    const couleurs = [...new Set(lines.map((l) => l.couleur).filter(Boolean))].join(', ');
    const taillesStr = lines.map((l) => `${l.taille}:${l.quantite_a_produire ?? l.quantite}`).join(', ');
    const artNames = [...new Set(lines.map((l) => l.modeles?.nom).filter(Boolean) as string[])];
    const modeleNom = specificArticle || artNames.join(' + ') || '';
    const clientNom = c.clients?.nom ?? '';
    const titreAuto = modeleNom && clientNom ? `${modeleNom} – ${clientNom}` : modeleNom || clientNom || c.reference;
    const dateMax = c.date_livraison ? `Livraison ${c.date_livraison.split('-').reverse().join('/')}` : '';
    const inferredNature = inferNatureProductionFromCommande(allLines) ?? '';

    // Charger les images propres à l'article ciblé (ne pas mélanger les images de plusieurs articles)
    const distinctArts = new Set(allLines.map((l) => l.modeles?.nom ?? 'Article'));
    let fetchedImgs: PickedImage[] | null = null;
    if (specificArticle || distinctArts.size <= 1) {
      const targetArt = specificArticle || [...distinctArts][0];
      if (targetArt) {
        const { data: artTasks } = await supabase
          .from('taches_jour')
          .select('id, task_images(source, url, titre, produit_url)')
          .eq('commande_id', c.id)
          .eq('modele', targetArt)
          .limit(5);
        const artImgs = (artTasks ?? []).flatMap(
          (t) => ((t as unknown as { task_images?: PickedImage[] }).task_images ?? []),
        );
        if (artImgs.length) {
          const seen = new Set<string>();
          fetchedImgs = artImgs.filter((im) => {
            if (seen.has(im.url)) return false;
            seen.add(im.url);
            return true;
          });
        }
      }
      if (!fetchedImgs && distinctArts.size <= 1 && form.images.length === 0) {
        const { data: imgs } = await supabase
          .from('task_images')
          .select('source, url, titre, produit_url')
          .eq('commande_id', c.id)
          .limit(8);
        if (imgs?.length) {
          const seen = new Set<string>();
          fetchedImgs = (imgs as PickedImage[]).filter((im) => {
            if (seen.has(im.url)) return false;
            seen.add(im.url);
            return true;
          });
        }
      }
    }

    setForm((f) => ({
      ...f,
      commande_id: c.id,
      commande_ref: c.reference,
      modele: modeleNom || f.modele,
      titre: titreAuto || f.titre,
      quantite_prevue: totalQte > 0 ? String(totalQte) : f.quantite_prevue,
      tissu_couleur: couleurs || f.tissu_couleur,
      tailles_txt: taillesStr || f.tailles_txt,
      instructions: c.notes?.trim() || f.instructions,
      nature_production: inferredNature || f.nature_production,
      images: fetchedImgs ? fetchedImgs : f.images,
      existing_extras: {
        ...f.existing_extras,
        commande_ref: c.reference,
        ...(clientNom ? { client_nom: clientNom } : {}),
        ...(c.clients?.telephone ? { client_tel: c.clients.telephone } : {}),
        ...(c.commercial_nom ? { commercial_nom: c.commercial_nom } : {}),
        ...(dateMax ? { date_max: dateMax } : {}),
      },
    }));
  }

  const { data: ordres = [] } = useQuery({
    queryKey: ['ordres', 'mini'],
    queryFn: async () => {
      const { data } = await supabase.from('ordres_production').select('id, numero, quantite, commande_id, modeles(code, nom)').order('created_at', { ascending: false }).limit(80);
      return (data ?? []) as unknown as { id: string; numero: string; quantite: number; commande_id: string; modeles?: { code: string; nom: string } }[];
    },
  });

  // Détecter automatiquement la provenance (Produit fini stock vs Production/Coupe) depuis la commande sélectionnée
  const { data: autoProduitFini } = useQuery({
    queryKey: ['commande_provenance', form.commande_id],
    enabled: Boolean(form.commande_id),
    queryFn: async () => {
      const [tRes, rRes] = await Promise.all([
        supabase
          .from('taches_jour')
          .select('tache_details(extras)')
          .eq('commande_id', form.commande_id)
          .limit(20),
        supabase
          .from('reservations_stock')
          .select('id', { count: 'exact', head: true })
          .eq('commande_id', form.commande_id)
          .neq('statut', 'annulee'),
      ]);
      const hasPfTask = (tRes.data ?? []).some((row) => {
        const td = row.tache_details as unknown as { extras?: Record<string, string> } | null;
        return td?.extras?.produit_fini === '1' || td?.extras?.broderie_provenance === 'stock';
      });
      return hasPfTask || (rRes.count ?? 0) > 0;
    },
  });

  const resolvedProduitFini = form.commande_id ? Boolean(autoProduitFini) : form.produit_fini;

  const commandeOptions = useMemo<ComboOption[]>(
    () =>
      commandes.map((c) => ({
        id: c.id,
        label: c.reference,
        sub: [c.clients?.nom, c.clients?.telephone].filter(Boolean).join(' · ') || undefined,
      })),
    [commandes],
  );
  const ordreOptions = useMemo<ComboOption[]>(
    () => ordres.map((o) => ({ id: o.id, label: o.numero, sub: `${o.modeles?.nom || o.modeles?.code || ''} (${o.quantite} pcs)`.trim() })),
    [ordres],
  );

  const activeUsers = useMemo(() => profiles.filter((p) => p.actif), [profiles]);
  const traceurTasks = useMemo(() => tasks.filter((t) => t.role_cible === 'traceur'), [tasks]);

  const usersForRole = useMemo(() => {
    const map = new Map<AppRole, typeof activeUsers>();
    for (const u of activeUsers) {
      const roles = new Set<AppRole>([
        u.role,
        ...allUserRoles.filter((ur) => ur.user_id === u.id).map((ur) => ur.role),
      ]);
      for (const r of roles) {
        const list = map.get(r) ?? [];
        list.push(u);
        map.set(r, list);
      }
    }
    return (r: AppRole) => map.get(r) ?? [];
  }, [activeUsers, allUserRoles]);

  const taskCountByUser = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tasks) {
      if (t.assigne_a && t.statut !== 'termine') {
        counts.set(t.assigne_a, (counts.get(t.assigne_a) ?? 0) + 1);
      }
    }
    return counts;
  }, [tasks]);

  const toggleRdExpressCheck = useMutation({
    mutationFn: async ({
      task,
      field,
      checked,
    }: {
      task: TacheJour;
      field: 'rd_express_travail_fait' | 'rd_express_finition';
      checked: boolean;
    }) => {
      const prevExtras = task.tache_details?.extras ?? {};
      const nextExtras = { ...prevExtras, [field]: checked ? '1' : '' };
      const { error } = await supabase
        .from('tache_details')
        .update({ extras: nextExtras })
        .eq('tache_id', task.id);
      if (error) throw new Error(error.message);
      if (task.commande_id) {
        await supabase.from('commandes').update({ [field]: checked }).eq('id', task.commande_id);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast('Suivi R&D / Chaîne Express mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const dispatchTask = useMutation({
    mutationFn: async ({ taskId, assigneeId }: { taskId: string; assigneeId: string | null }) => {
      const { error } = await supabase
        .from('taches_jour')
        .update({ assigne_a: assigneeId })
        .eq('id', taskId);
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      const target = activeUsers.find((u) => u.id === vars.assigneeId);
      toast(target ? `Tâche dispatchée à ${target.full_name} ✔` : 'Tâche remise dans le pool « À prendre »', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const [showDoneTasks, setShowDoneTasks] = useState(false);

  const filteredAll = useMemo(() => {
    return tasks.filter((t) => {
      if (roleTab !== 'all' && t.role_cible !== roleTab) return false;
      if (personFilter === 'unassigned' && t.assigne_a) return false;
      if (personFilter !== 'all' && personFilter !== 'unassigned' && t.assigne_a !== personFilter) return false;
      if (!searchCmd.trim()) return true;
      const ex = t.tache_details?.extras ?? {};
      return matchesOrderSearch(searchCmd, [
        t.titre,
        t.modele,
        ex.commande_ref,
        t.commandes?.reference,
        ex.client_nom,
        ex.client_tel,
        t.commandes?.clients?.nom,
        t.instructions,
      ]);
    });
  }, [tasks, roleTab, personFilter, searchCmd]);

  const activeFilteredCount = useMemo(
    () => filteredAll.filter((t) => t.statut !== 'termine').length,
    [filteredAll],
  );
  const doneFilteredCount = filteredAll.length - activeFilteredCount;

  const filtered = useMemo(
    () => filteredAll.filter((t) => (showDoneTasks ? t.statut === 'termine' : t.statut !== 'termine')),
    [filteredAll, showDoneTasks],
  );

  const saveTask = useMutation({
    mutationFn: async (f: FormState) => {
      // Préserver les champs saisis par le Modéliste (.plt, travail_modeliste) et le Traceur (conso_estimee, rendement, remarques_trace, fichier_trace_url)
      const extras: Record<string, string> = { ...f.existing_extras };
      if (f.commande_ref.trim()) extras.commande_ref = f.commande_ref.trim();
      else delete extras.commande_ref;
      if (f.of_numero.trim()) extras.of_numero = f.of_numero.trim();
      else delete extras.of_numero;
      if (f.ref_trace_tache_id) extras.ref_trace_tache_id = f.ref_trace_tache_id;
      if (f.priorite_coupe) extras.priorite_coupe = f.priorite_coupe;
      if (f.nb_bundles) extras.nb_bundles = f.nb_bundles;
      if (f.consignes_etiquette) extras.consignes_etiquette = f.consignes_etiquette;
      if (f.consignes_transfert) extras.consignes_transfert = f.consignes_transfert;
      if (f.etiquetage_destination) extras.etiquetage_destination = f.etiquetage_destination;
      else delete extras.etiquetage_destination;
      if (f.etiquetage_operateur.trim()) extras.etiquetage_operateur = f.etiquetage_operateur.trim();
      else delete extras.etiquetage_operateur;
      if (f.semi_fini_stock_id) extras.semi_fini_stock_id = f.semi_fini_stock_id;
      if (f.semi_fini_etat) extras.semi_fini_etat = f.semi_fini_etat;
      if (f.semi_fini_qte_remise.trim()) extras.semi_fini_qte_remise = f.semi_fini_qte_remise.trim();

      // Vérification stock semi-fini avant remise à Étiquetage (UI + base de données)
      const qteRemise = f.role_cible === 'etiquetage' && f.semi_fini_stock_id
        ? parseInt(f.semi_fini_qte_remise || f.quantite_prevue || '0', 10) || 0
        : 0;
      const alreadyRemis = parseInt(f.existing_extras?.semi_fini_qte_remise_deduite || '0', 10) || 0;
      const deltaRemise = Math.max(0, qteRemise - alreadyRemis);
      if (f.role_cible === 'etiquetage' && f.semi_fini_stock_id && !f.id && qteRemise <= 0) {
        throw new Error('Indiquez la quantité de pièces semi-fini remise à Étiquetage (> 0)');
      }
      if (deltaRemise > 0 && f.semi_fini_stock_id) {
        const sfMatch = semiFiniDispo.find((x) => x.row.id === f.semi_fini_stock_id);
        if (sfMatch && sfMatch.restant !== null && deltaRemise > sfMatch.restant) {
          throw new Error(`Stock semi-fini insuffisant : ${sfMatch.restant} pièce(s) disponible(s), ${deltaRemise} demandée(s)`);
        }
        extras.semi_fini_qte_remise_deduite = String(alreadyRemis + deltaRemise);
      }
      if (f.texte_logo.trim()) extras.texte_logo = f.texte_logo.trim();
      if (f.dimensions_logo.trim()) extras.dimensions_logo = f.dimensions_logo.trim();
      const isPf = f.commande_id ? Boolean(autoProduitFini) : f.produit_fini;
      if (isPf) extras.produit_fini = '1';
      else delete extras.produit_fini;
      if (f.role_cible === 'responsable_broderie') extras.broderie_provenance = isPf ? 'stock' : 'etiquetage';
      if (f.wilcom_fiche_notes.trim()) extras.wilcom_fiche_notes = f.wilcom_fiche_notes.trim();
      if (f.type_marquage) extras.type_marquage = f.type_marquage;
      else delete extras.type_marquage;
      const empAll = [
        ...f.emplacements_list,
        ...f.emplacements_autre.split(',').map((s) => s.trim()).filter(Boolean),
      ];
      if (f.type_marquage !== 'Sans marquage' && empAll.length) extras.emplacements = empAll.join(', ');
      else delete extras.emplacements;

      if (f.role_cible === 'modeliste' && !f.assigne_a) {
        throw new Error('Veuillez sélectionner un modéliste spécifique pour accorder cette tâche');
      }

      const targetDate = f.task_date || date;
      if (f.role_cible === 'etiquetage' && f.etiquetage_perso_cible !== 'aucune') {
        const totalQ = parseInt(f.semi_fini_qte_remise || f.quantite_prevue || '0', 10) || 0;
        if (totalQ > 0) {
          const check = validateEtiquetageSplit(totalQ, f.etiquetage_perso_cible, {
            qteBroderie: parseInt(f.etiquetage_qte_broderie || '0', 10) || 0,
            qteDtf: parseInt(f.etiquetage_qte_dtf || '0', 10) || 0,
            qteLesDeux: parseInt(f.etiquetage_qte_les_deux || '0', 10) || 0,
            qteStandard: parseInt(f.etiquetage_qte_standard || '0', 10) || 0,
          });
          if (!check.ok) throw new Error(check.error || 'Répartition des quantités incohérente');
        }
        if (f.etiquetage_qte_broderie) extras.etiquetage_qte_broderie = f.etiquetage_qte_broderie;
        if (f.etiquetage_qte_dtf) extras.etiquetage_qte_dtf = f.etiquetage_qte_dtf;
        if (f.etiquetage_qte_les_deux) extras.etiquetage_qte_les_deux = f.etiquetage_qte_les_deux;
        if (f.etiquetage_qte_standard) extras.etiquetage_qte_standard = f.etiquetage_qte_standard;
      }

      const payload = {
        date: targetDate,
        role_cible: (
          f.role_cible === 'presse_1' || f.role_cible === 'presse_2' || f.role_cible === 'presse_3'
            ? 'responsable_impression'
            : f.role_cible
        ) as AppRole,
        assigne_a: f.assigne_a || null,
        commande_id: f.commande_id || null,
        ordre_id: f.ordre_id || null,
        modele: f.modele.trim(),
        titre: f.titre.trim(),
        instructions: f.instructions.trim(),
        priorite: f.priorite,
        type_travail: f.type_travail,
        nature_production:
          f.role_cible === 'traceur' || f.role_cible === 'coupe' || f.role_cible === 'matelassage'
            ? (f.nature_production || null)
            : null,
        presse_assignee: null,
        etiquetage_perso_cible:
          f.role_cible === 'etiquetage'
            ? (f.etiquetage_perso_cible || 'aucune')
            : null,
        echeance: f.echeance ? new Date(f.echeance).toISOString() : null,
      };

      // Si Ordo crée une nouvelle tâche Traceur (ou Modéliste) sur une commande multi-articles sans cibler 1 seul article,
      // créer automatiquement 1 fiche séparée par article avec UNIQUEMENT les tailles et images propres à chaque article.
      if (!f.id && f.commande_id && (f.role_cible === 'traceur' || f.role_cible === 'modeliste')) {
        const selCmd = commandes.find((c) => c.id === f.commande_id);
        const byArt = new Map<string, { taille: string; couleur: string; quantite: number }[]>();
        for (const l of selCmd?.commande_lignes ?? []) {
          const k = l.modeles?.nom ?? 'Article';
          byArt.set(k, [...(byArt.get(k) ?? []), { taille: l.taille, couleur: l.couleur, quantite: l.quantite }]);
        }
        const singleArtMatch = f.modele.trim() && byArt.has(f.modele.trim());
        if (byArt.size > 1 && !singleArtMatch) {
          const { data: existingArtTasks } = await supabase
            .from('taches_jour')
            .select('modele, task_images(source, url, titre, produit_url)')
            .eq('commande_id', f.commande_id);
          const imgsByArt = new Map<string, PickedImage[]>();
          for (const et of (existingArtTasks ?? []) as unknown as { modele: string; task_images?: PickedImage[] }[]) {
            if (!et.modele || !et.task_images?.length) continue;
            const k = et.modele.trim().toLowerCase();
            if (!imgsByArt.has(k)) imgsByArt.set(k, et.task_images);
          }
          let maxOrder = tasks.reduce((m, t) => Math.max(m, t.ordre_affichage), 0);
          const clientNom = selCmd?.clients?.nom ?? extras.client_nom ?? '';
          for (const [artName, artLines] of byArt.entries()) {
            maxOrder += 1;
            const artQte = artLines.reduce((s, l) => s + l.quantite, 0);
            const artCouleurs = [...new Set(artLines.map((l) => l.couleur).filter(Boolean))].join(', ');
            const artTailles = artLines.map((l) => ({ taille: `${l.taille} (${l.couleur})`, quantite: l.quantite }));
            const artTitre = clientNom ? `${artName} – ${clientNom}` : artName;
            const { data: newT, error: insErr } = await supabase
              .from('taches_jour')
              .insert({
                ...payload,
                modele: artName,
                titre: artTitre,
                ordre_affichage: maxOrder,
              })
              .select('id')
              .single();
            if (insErr) throw insErr;
            const { error: dErr } = await supabase.from('tache_details').upsert(
              {
                tache_id: newT.id,
                tissu_ref: f.tissu_ref.trim(),
                tissu_couleur: artCouleurs || f.tissu_couleur.trim(),
                tissu_dispo_m: f.tissu_dispo_m !== '' ? Number(f.tissu_dispo_m) : null,
                laize_cm: f.laize_cm !== '' ? Number(f.laize_cm) : null,
                nb_plis: f.nb_plis !== '' ? parseInt(f.nb_plis, 10) : null,
                fournisseur: f.fournisseur.trim(),
                longueur_matelas: f.longueur_matelas !== '' ? Number(f.longueur_matelas) : null,
                lot: f.lot.trim(),
                tailles: artTailles,
                quantite_prevue: artQte,
                extras,
              },
              { onConflict: 'tache_id' },
            );
            if (dErr) throw dErr;
            const artImgs = imgsByArt.get(artName.trim().toLowerCase()) ?? [];
            if (artImgs.length) {
              await supabase.from('task_images').insert(
                artImgs.map((im) => ({
                  tache_id: newT.id,
                  commande_id: f.commande_id || null,
                  source: im.source,
                  url: im.url,
                  titre: im.titre,
                  produit_url: im.produit_url ?? null,
                })),
              );
            }
          }
          return;
        }
      }

      let tacheId = f.id;
      if (tacheId) {
        const { error } = await supabase.from('taches_jour').update(payload).eq('id', tacheId);
        if (error) throw error;
      } else {
        const maxOrder = tasks.reduce((m, t) => Math.max(m, t.ordre_affichage), 0);
        const { data, error } = await supabase
          .from('taches_jour')
          .insert({ ...payload, ordre_affichage: maxOrder + 1 })
          .select('id')
          .single();
        if (error) throw error;
        tacheId = data.id;
      }

      const details = {
        tache_id: tacheId,
        tissu_ref: f.tissu_ref.trim(),
        tissu_couleur: f.tissu_couleur.trim(),
        tissu_dispo_m: f.tissu_dispo_m !== '' ? Number(f.tissu_dispo_m) : null,
        laize_cm: f.laize_cm !== '' ? Number(f.laize_cm) : null,
        nb_plis: f.nb_plis !== '' ? parseInt(f.nb_plis, 10) : null,
        fournisseur: f.fournisseur.trim(),
        longueur_matelas: f.longueur_matelas !== '' ? Number(f.longueur_matelas) : null,
        lot: f.lot.trim(),
        tailles: parseTaillesInput(f.tailles_txt),
        quantite_prevue: f.quantite_prevue !== '' ? Math.max(0, parseInt(f.quantite_prevue, 10) || 0) : 0,
        extras,
      };
      const { error: detErr } = await supabase.from('tache_details').upsert(details, { onConflict: 'tache_id' });
      if (detErr) throw detErr;

      // Si Ordo/Manager remet du semi-fini à Étiquetage : déduire automatiquement le stock + enregistrer le mouvement (vérifié côté DB)
      if (deltaRemise > 0 && f.semi_fini_stock_id) {
        const { error: dedErr } = await supabase.rpc('deduire_stock_semi_fini', {
          p_semi_fini_id: f.semi_fini_stock_id,
          p_quantite: deltaRemise,
          p_type_mouvement: 'remise_etiquetage',
          p_commande_id: f.commande_id || null,
          p_tache_id: tacheId,
          p_destination: f.etiquetage_destination || '',
          p_operateur: f.etiquetage_operateur.trim() || '',
          p_note: `Remis à Étiquetage (${f.titre.trim()})`,
          p_date: targetDate,
        });
        if (dedErr) {
          if (!f.id && tacheId) {
            await supabase.from('taches_jour').delete().eq('id', tacheId);
          }
          throw new Error(dedErr.message);
        }
      }

      // Si le Manager enregistre une destination sur un ordre Étiquetage, la répercuter sur l'état de la commande
      if (f.role_cible === 'etiquetage' && f.commande_id && f.etiquetage_destination) {
        await supabase.from('commandes').update({ chaine_production: f.etiquetage_destination }).eq('id', f.commande_id);
      }

      // Point 1 : Alerter responsable_impression (DTF) et/ou responsable_picage (Broderie) de la qté semi-fini à recevoir
      if (!f.id && f.role_cible === 'etiquetage' && f.etiquetage_perso_cible !== 'aucune') {
        const totalQ = parseInt(f.semi_fini_qte_remise || f.quantite_prevue || '0', 10) || 0;
        const qBrod = f.etiquetage_perso_cible === 'broderie' || f.etiquetage_perso_cible === 'les_deux'
          ? (parseInt(f.etiquetage_qte_broderie || String(totalQ), 10) || 0)
          : 0;
        const qDtf = f.etiquetage_perso_cible === 'dtf' || f.etiquetage_perso_cible === 'les_deux'
          ? (parseInt(f.etiquetage_qte_dtf || String(totalQ), 10) || 0)
          : 0;
        const cmdLabel = f.commande_ref ? `Commande ${f.commande_ref}` : 'Sans commande';
        const detailTxt = `${cmdLabel} · Article : ${f.modele.trim() || f.titre.trim()} · Couleur : ${f.tissu_couleur.trim() || '—'} · Taille : ${f.tailles_txt.trim() || '—'}`;
        if (qDtf > 0) {
          await supabase.rpc('notifier_roles_app', {
            p_roles: ['responsable_impression'],
            p_type: 'etape',
            p_titre: `📦 Semi-fini à recevoir (DTF) — ${qDtf} pcs`,
            p_corps: `${detailTxt} · Quantité semi-fini DTF à recevoir : ${qDtf} pcs.`,
            p_lien: '/etape/impression',
          });
        }
        if (qBrod > 0) {
          await supabase.rpc('notifier_roles_app', {
            p_roles: ['responsable_picage'],
            p_type: 'etape',
            p_titre: `📦 Semi-fini à recevoir (Broderie) — ${qBrod} pcs`,
            p_corps: `${detailTxt} · Quantité semi-fini Broderie à recevoir : ${qBrod} pcs.`,
            p_lien: '/etape/picage',
          });
        }
      }

      await supabase.from('task_images').delete().eq('tache_id', tacheId);
      if (f.images.length) {
        const { error: imgErr } = await supabase.from('task_images').insert(
          f.images.map((im) => ({
            tache_id: tacheId,
            commande_id: f.commande_id || null,
            source: im.source,
            url: im.url,
            titre: im.titre,
            produit_url: im.produit_url ?? null,
          })),
        );
        if (imgErr) throw imgErr;
      }
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
      const planned = vars.task_date || date;
      toast(
        vars.id
          ? `Tâche mise à jour (${formatDate(planned)}) ✔`
          : `Tâche planifiée pour le ${formatDate(planned)} ✔`,
        'ok',
      );
      setShowForm(false);
      setShowTech(false);
      setShowExtra(false);
      setForm(emptyForm(roleTab === 'all' ? 'modeliste' : roleTab, date));
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const duplicateYesterday = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('dupliquer_journee', {
        p_source_date: shiftDate(date, -1),
        p_target_date: date,
      });
      if (error) throw error;
      return data as number;
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(n > 0 ? `${n} tâche(s) copiée(s)` : 'Aucune tâche manuelle hier', n > 0 ? 'ok' : 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const saveAsTemplate = useMutation({
    mutationFn: async (f: FormState) => {
      const nom = prompt('Nom du modèle ?', f.titre || f.modele);
      if (!nom?.trim()) return false;
      const { error } = await supabase.from('tache_modeles').insert({
        nom: nom.trim(),
        role_cible: f.role_cible,
        titre: f.titre.trim() || nom.trim(),
        modele: f.modele.trim(),
        instructions: f.instructions.trim(),
        priorite: f.priorite,
        details: {
          tissu_ref: f.tissu_ref,
          tissu_couleur: f.tissu_couleur,
          laize_cm: f.laize_cm ? Number(f.laize_cm) : null,
          fournisseur: f.fournisseur,
          quantite_prevue: f.quantite_prevue ? Number(f.quantite_prevue) : 0,
          tailles: parseTaillesInput(f.tailles_txt),
        },
        images: f.images,
      });
      if (error) throw error;
      return true;
    },
    onSuccess: (saved) => {
      if (saved) {
        qc.invalidateQueries({ queryKey: ['tache_modeles'] });
        toast('Modèle enregistré', 'ok');
      }
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const createEtiqOrdersBatch = useMutation({
    mutationFn: async () => {
      if (selectedSfLots.length === 0) throw new Error('Sélectionnez au moins un article dans le stock semi-fini');
      const targetDate = form.task_date || date;
      const persoCible = form.etiquetage_perso_cible || 'aucune';
      const selCmd = form.commande_id ? commandes.find((c) => c.id === form.commande_id) : null;
      let maxOrder = tasks.reduce((m, t) => Math.max(m, t.ordre_affichage), 0);

      for (const item of selectedSfLots) {
        const { row, restant, etatDisplay, qte, qteBroderie, qteDtf, qteLesDeux, qteStandard } = item;
        const parsedQte = parseInt(qte, 10);
        const qteNum = Number.isFinite(parsedQte) && parsedQte > 0 ? parsedQte : Math.max(0, restant ?? 0);
        if (restant != null && qteNum > restant) {
          throw new Error(`Quantité demandée (${qteNum}) supérieure au disponible (${restant} pcs) pour ${row.article}`);
        }

        const qBrod = persoCible === 'broderie' || persoCible === 'les_deux' ? (parseInt(qteBroderie, 10) || 0) : 0;
        const qDtf = persoCible === 'dtf' || persoCible === 'les_deux' ? (parseInt(qteDtf, 10) || 0) : 0;
        const qBoth = persoCible === 'les_deux' ? (parseInt(qteLesDeux, 10) || 0) : 0;
        const qStd = persoCible === 'aucune' ? qteNum : (parseInt(qteStandard, 10) || 0);

        if (qteNum > 0 && persoCible !== 'aucune') {
          const check = validateEtiquetageSplit(qteNum, persoCible, {
            qteBroderie: qBrod,
            qteDtf: qDtf,
            qteLesDeux: qBoth,
            qteStandard: qStd,
          });
          if (!check.ok) {
            throw new Error(`${row.article} : ${check.error}`);
          }
        }

        maxOrder += 1;
        const titre = `${row.article}${row.couleur ? ` · ${row.couleur}` : ''}${row.taille ? ` (T.${row.taille})` : ''}`;

        const extras: Record<string, string> = {
          semi_fini_stock_id: row.id,
          semi_fini_etat: etatDisplay,
        };
        if (qteNum > 0) extras.semi_fini_qte_remise = String(qteNum);
        if (form.etiquetage_operateur.trim()) extras.etiquetage_operateur = form.etiquetage_operateur.trim();
        if (form.etiquetage_destination) extras.etiquetage_destination = form.etiquetage_destination;
        if (selCmd?.reference) extras.commande_ref = selCmd.reference;
        if (selCmd?.clients?.nom) extras.client_nom = selCmd.clients.nom;
        if (persoCible !== 'aucune') {
          extras.etiquetage_qte_broderie = String(qBrod);
          extras.etiquetage_qte_dtf = String(qDtf);
          extras.etiquetage_qte_les_deux = String(qBoth);
          extras.etiquetage_qte_standard = String(qStd);
        }

        const { data: newT, error: insErr } = await supabase
          .from('taches_jour')
          .insert({
            date: targetDate,
            role_cible: 'etiquetage',
            assigne_a: form.assigne_a || null,
            commande_id: form.commande_id || null,
            ordre_id: null,
            modele: row.article,
            titre,
            instructions: form.instructions.trim(),
            priorite: form.priorite || 'normale',
            type_travail: 'fabrication',
            etiquetage_perso_cible: persoCible,
            echeance: form.echeance || null,
            origine: 'manuelle',
            statut: 'a_faire',
            ordre_affichage: maxOrder,
          })
          .select('id')
          .single();
        if (insErr) throw insErr;

        const { error: detErr } = await supabase.from('tache_details').upsert(
          {
            tache_id: newT.id,
            tissu_ref: '',
            tissu_couleur: row.couleur || '',
            tissu_dispo_m: null,
            laize_cm: null,
            nb_plis: null,
            fournisseur: '',
            longueur_matelas: null,
            lot: '',
            tailles: row.taille && qteNum > 0 ? [{ taille: row.taille, quantite: qteNum }] : [],
            quantite_prevue: qteNum,
            extras,
          },
          { onConflict: 'tache_id' },
        );
        if (detErr) throw detErr;

        if (qteNum > 0) {
          const { error: dedErr } = await supabase.rpc('deduire_stock_semi_fini', {
            p_semi_fini_id: row.id,
            p_quantite: qteNum,
            p_type_mouvement: 'remise_etiquetage',
            p_commande_id: form.commande_id || null,
            p_tache_id: newT.id,
            p_destination: form.etiquetage_destination || '',
            p_operateur: form.etiquetage_operateur.trim() || '',
            p_note: `Remis à Étiquetage (${titre})`,
            p_date: targetDate,
          });
          if (dedErr) {
            await supabase.from('taches_jour').delete().eq('id', newT.id);
            throw new Error(dedErr.message);
          }
        }

        // Alerter responsable_impression (DTF) et/ou responsable_picage (Broderie) du semi-fini à recevoir
        const cmdLabel = selCmd?.reference ? `Commande ${selCmd.reference}` : 'Sans commande';
        const baseDetail = `${cmdLabel} · Article : ${row.article} · Couleur : ${row.couleur || '—'} · Taille : ${row.taille || '—'}`;
        if (qDtf > 0) {
          await supabase.rpc('notifier_roles_app', {
            p_roles: ['responsable_impression'],
            p_type: 'etape',
            p_titre: `📦 Semi-fini à recevoir (DTF) — ${qDtf} pcs`,
            p_corps: `${baseDetail} · Quantité semi-fini DTF à recevoir : ${qDtf} pcs${qBoth > 0 ? ` (dont ${qBoth} avec Broderie + DTF)` : ''}${qStd > 0 ? ` · ${qStd} standard(s)` : ''}.`,
            p_lien: '/etape/impression',
          });
        }
        if (qBrod > 0) {
          await supabase.rpc('notifier_roles_app', {
            p_roles: ['responsable_picage'],
            p_type: 'etape',
            p_titre: `📦 Semi-fini à recevoir (Broderie) — ${qBrod} pcs`,
            p_corps: `${baseDetail} · Quantité semi-fini Broderie à recevoir : ${qBrod} pcs${qBoth > 0 ? ` (dont ${qBoth} avec Broderie + DTF)` : ''}${qStd > 0 ? ` · ${qStd} standard(s)` : ''}.`,
            p_lien: '/etape/picage',
          });
        }
      }
      return selectedSfLots.length;
    },
    onSuccess: (count) => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
      setSelectedSfLots([]);
      setShowEtiqPopup(false);
      setShowForm(false);
      toast(
        count > 1
          ? `✔ ${count} ordres Étiquetage indépendants créés dans Tâches du jour`
          : `✔ Ordre Étiquetage créé dans Tâches du jour`,
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteTask = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('taches_jour').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast('Tâche supprimée (ouvrier notifié ✔)', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateOrder = useMutation({
    mutationFn: async (orderedIds: string[]) => {
      await Promise.all(
        orderedIds.map((id, idx) =>
          supabase.from('taches_jour').update({ ordre_affichage: idx + 1 }).eq('id', id),
        ),
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['taches_jour'] }),
  });

  function moveTask(id: string, dir: -1 | 1) {
    const ids = filtered.map((t) => t.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    updateOrder.mutate(ids);
  }

  function handleDrop(targetId: string) {
    if (!dragId || dragId === targetId) return;
    const ids = filtered.map((t) => t.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, dragId);
    setDragId(null);
    updateOrder.mutate(ids);
  }

  function applyTemplate(tpl: TacheModele) {
    setForm((prev) => ({
      ...prev,
      role_cible: (PRODUCTION_ROLES.includes(tpl.role_cible as ProductionRole) ? tpl.role_cible : prev.role_cible) as ProductionRole,
      titre: tpl.titre,
      modele: tpl.modele,
      instructions: tpl.instructions,
      priorite: tpl.priorite,
      tissu_ref: tpl.details.tissu_ref ?? '',
      tissu_couleur: tpl.details.tissu_couleur ?? '',
      laize_cm: tpl.details.laize_cm != null ? String(tpl.details.laize_cm) : '',
      fournisseur: tpl.details.fournisseur ?? '',
      quantite_prevue: tpl.details.quantite_prevue ? String(tpl.details.quantite_prevue) : '',
      tailles_txt: formatTailles(tpl.details.tailles),
      images: tpl.images ?? [],
    }));
    toast(`Modèle « ${tpl.nom} » chargé`, 'info');
  }

  const roleUsers = usersForRole(form.role_cible);
  const { data: activeMissions = [] } = useActiveMissionsJour();

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <div className="flex items-center gap-2">
            <Link
              to="/mission-du-jour"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 hover:border-brand hover:text-brand"
            >
              <span>🎯 Mission du jour</span>
              {activeMissions.length > 0 && (
                <span className="rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                  {activeMissions.length}
                </span>
              )}
            </Link>
            <Btn onClick={() => { setForm(emptyForm(roleTab === 'all' ? 'modeliste' : roleTab, date)); setShowForm((s) => !s); }}>
              {showForm ? 'Fermer' : '+ Tâche'}
            </Btn>
          </div>
        }
      >
        Plan du jour
      </PageTitle>

      {/* Manques stock signalés par Responsable Stock -> Arbitrage Ordo */}
      <OrdoManquesPanel />

      {/* Report Ordo des tâches du plan non terminées (unitaire ou groupé, sans doublon, historique) */}
      <ReportOrdoPanel
        entite="tache_jour"
        title="Reporter les tâches du plan non terminées"
        items={tasks.map((t) => ({
          id: t.id,
          label: `${ROLE_LABELS[t.role_cible] ?? t.role_cible} · ${t.titre}`,
          sub: t.commandes?.reference || t.tache_details?.extras?.commande_ref || undefined,
          date: t.date,
          statut: t.statut,
        }))}
        invalidateKeys={[['taches_jour']]}
      />

      {/* Barre date (Jour ou Période Du → Au) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-white p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {dp.mode === 'jour' && (
            <button type="button" onClick={() => setDate((d) => shiftDate(d, -1))} className="h-9 w-9 rounded border border-gray-200 font-bold" aria-label="Jour précédent">◀</button>
          )}
          <DateOrPeriodPicker
            mode={dp.mode}
            onModeChange={dp.setMode}
            date={dp.date}
            onDateChange={dp.setDate}
            dateFrom={dp.dateFrom}
            onDateFromChange={dp.setDateFrom}
            dateTo={dp.dateTo}
            onDateToChange={dp.setDateTo}
          />
          {dp.mode === 'jour' && (
            <button type="button" onClick={() => setDate((d) => shiftDate(d, 1))} className="h-9 w-9 rounded border border-gray-200 font-bold" aria-label="Jour suivant">▶</button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCalendar((v) => !v)}
            className={`min-h-[44px] rounded border px-3 text-xs font-semibold transition-colors ${
              showCalendar ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink hover:border-brand'
            }`}
          >
            📅 {showCalendar ? 'Masquer calendrier' : 'Calendrier'}
          </button>
          <button type="button" disabled={duplicateYesterday.isPending} onClick={() => duplicateYesterday.mutate()} className="min-h-[44px] rounded border border-gray-200 px-3 text-xs font-semibold text-ink hover:border-brand">
            ↻ Copier hier
          </button>
          <Link to="/echanges-commandes" className="flex min-h-[44px] items-center rounded border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-900 hover:border-blue-500">
            💬 Commercial / Graphiste
          </Link>
          <Link to="/workflow" className="flex min-h-[44px] items-center rounded border border-gray-200 px-3 text-xs font-semibold text-gray-600 hover:border-brand">
            ⚙ Règles
          </Link>
        </div>
      </div>

      {showCalendar && (
        <PlanCalendar
          selectedDate={date}
          onSelectDate={(d) => {
            dp.setMode('jour');
            setDate(d);
          }}
          onQuickAddForDate={(d) => {
            dp.setMode('jour');
            setDate(d);
            setForm(emptyForm(roleTab === 'all' ? 'modeliste' : roleTab, d));
            setShowForm(true);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          roleFilter={roleTab}
          personFilter={personFilter}
        />
      )}

      {/* Formulaire Nouvelle tâche — organisé en sections claires */}
      {showForm && (
        <Card className="overflow-hidden border-2 border-brand p-0 shadow-md">
          <form
            className="flex flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (!form.titre.trim()) return toast('Indiquez un titre', 'err');
              saveTask.mutate(form);
            }}
          >
            {/* En-tête du formulaire */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-ink px-4 py-3 text-white">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-brand" />
                <h2 className="font-serif text-base font-bold sm:text-lg">
                  {form.id ? 'Modifier la tâche' : 'Nouvelle tâche'}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {modelesTache.length > 0 && !form.id && (
                  <Select
                    value=""
                    onChange={(e) => {
                      const m = modelesTache.find((x) => x.id === e.target.value);
                      if (m) applyTemplate(m);
                    }}
                    className="!min-h-[36px] border-white/20 bg-white text-xs text-ink"
                  >
                    <option value="">★ Charger un modèle…</option>
                    {modelesTache.map((m) => (
                      <option key={m.id} value={m.id}>{m.nom}</option>
                    ))}
                  </Select>
                )}
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="flex h-8 w-8 items-center justify-center rounded border border-white/25 text-xs font-bold text-white/80 hover:bg-white/10"
                  aria-label="Fermer le formulaire"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-5 p-4 sm:p-5">
              {/* Section 1 : Poste cible */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">1</span>
                  <span className="text-xs font-bold uppercase tracking-wider text-ink">Poste cible</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                  {PRODUCTION_ROLES.filter(
                    (r) =>
                      r !== 'responsable_stock' &&
                      r !== 'presse_1' &&
                      r !== 'presse_2' &&
                      r !== 'presse_3' &&
                      r !== 'agent_impression',
                  ).map((r) => {
                    const isImpressionSelected =
                      r === 'responsable_impression' &&
                      (form.role_cible === 'responsable_impression' ||
                        form.role_cible === 'presse_1' ||
                        form.role_cible === 'presse_2' ||
                        form.role_cible === 'presse_3');
                    const isSelected = form.role_cible === r || isImpressionSelected;
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setForm((f) => ({
                            ...f,
                            role_cible: r,
                            assigne_a: '',
                          }));
                          if (r === 'etiquetage') {
                            setShowTech(true);
                            setShowEtiqPopup(true);
                          }
                        }}
                        className={`min-h-[38px] rounded border px-2 text-xs font-semibold transition-colors ${
                          isSelected
                            ? 'border-brand bg-brand text-white shadow-sm'
                            : 'border-gray-200 bg-surface text-ink hover:border-gray-400'
                        }`}
                      >
                        {r === 'responsable_impression' ? 'Impression / Presse' : ROLE_LABELS[r]}
                      </button>
                    );
                  })}
                </div>

                {/* La répartition vers Presse 1, 2 ou 3 est gérée par le Responsable Impression */}

                {/* Date planifiée (Aujourd'hui, Demain ou date spécifique) */}
                <div className="flex flex-col gap-1.5 rounded-lg border border-blue-200 bg-blue-50/40 p-2.5">
                  <label className="text-[11px] font-bold text-blue-950">
                    📅 Date planifiée (aujourd&apos;hui, demain ou autre jour)
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, task_date: todayDateStr() }))}
                      className={`min-h-[36px] rounded border px-3 text-xs font-semibold ${
                        form.task_date === todayDateStr()
                          ? 'border-brand bg-brand text-white'
                          : 'border-gray-300 bg-white text-ink hover:border-brand'
                      }`}
                    >
                      Aujourd&apos;hui
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, task_date: shiftDate(todayDateStr(), 1) }))}
                      className={`min-h-[36px] rounded border px-3 text-xs font-semibold ${
                        form.task_date === shiftDate(todayDateStr(), 1)
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-gray-300 bg-white text-ink hover:border-blue-600'
                      }`}
                    >
                      Demain ({formatDate(shiftDate(todayDateStr(), 1))})
                    </button>
                    <Input
                      type="date"
                      value={form.task_date}
                      onChange={(e) => setForm((f) => ({ ...f, task_date: e.target.value }))}
                      className="!min-h-[36px] bg-white text-xs font-semibold"
                      aria-label="Date planifiée de la tâche"
                    />
                  </div>
                </div>

                {/* Sélection du travailleur */}
                <div className="pt-1">
                  <label className="mb-1 block text-[11px] font-semibold text-gray-600">
                    Travailleur (Dispatcher à){roleUsers.length > 1 ? ` (${roleUsers.length})` : ''}
                  </label>
                  <Select value={form.assigne_a} onChange={(e) => setForm({ ...form, assigne_a: e.target.value })} className="!min-h-[42px] w-full bg-white text-xs">
                    <option value="">À prendre (équipe)</option>
                    {(roleUsers.length ? roleUsers : activeUsers.filter((u) => u.role !== 'responsable_stock')).map((u) => {
                      const cnt = taskCountByUser.get(u.id) ?? 0;
                      return (
                        <option key={u.id} value={u.id}>
                          {u.full_name} ({cnt} en cours)
                        </option>
                      );
                    })}
                  </Select>
                </div>

                {/* Ajout d'image / produit catalogue en haut (auto-remplissage ou saisie manuelle ci-dessous) */}
                <div className="rounded-lg border border-gray-200 bg-surface/40 p-3">
                  <ImagePicker
                    images={form.images}
                    onChange={(imgs) => setForm((f) => ({ ...f, images: imgs }))}
                    onSelectProductTitle={(title) =>
                      setForm((f) => ({
                        ...f,
                        modele: f.modele || title,
                        titre: f.titre || title,
                      }))
                    }
                  />
                </div>
              </div>

              {/* Section 2 : Informations principales */}
              <div className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-surface/40 p-3.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">2</span>
                  <span className="text-xs font-bold uppercase tracking-wider text-ink">Informations principales</span>
                </div>

                {/* N° de commande (remplissage automatique de tous les détails) & OF production */}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <ComboField
                    label="N° de commande (rechercher par N°, tél ou client)"
                    placeholder="Ex: 245, CMD-…, tél client ou nom"
                    value={form.commande_ref}
                    options={commandeOptions}
                    onChangeText={(txt) => {
                      const match = commandes.find((c) => c.reference.toLowerCase() === txt.trim().toLowerCase());
                      setForm((f) => ({ ...f, commande_ref: txt, commande_id: match?.id ?? '' }));
                      if (match) applyCommandeToForm(match.id);
                    }}
                    onSelectOption={(opt) => {
                      applyCommandeToForm(opt.id);
                    }}
                  />
                  <ComboField
                    label="OF Production (saisir ou choisir)"
                    placeholder="Ex: OP-0001 ou choisir…"
                    value={form.of_numero}
                    options={ordreOptions}
                    onChangeText={(txt) => {
                      const match = ordres.find((o) => o.numero.toLowerCase() === txt.trim().toLowerCase());
                      setForm((f) => ({ ...f, of_numero: txt, ordre_id: match?.id ?? '' }));
                    }}
                    onSelectOption={(opt) => {
                      const o = ordres.find((x) => x.id === opt.id);
                      const linkedCmd = commandes.find((c) => c.id === o?.commande_id);
                      setForm((f) => ({
                        ...f,
                        ordre_id: opt.id,
                        of_numero: opt.label,
                        commande_id: o?.commande_id ?? f.commande_id,
                        commande_ref: linkedCmd?.reference ?? f.commande_ref,
                        modele: o?.modeles?.nom || o?.modeles?.code || f.modele,
                        quantite_prevue: o ? String(o.quantite) : f.quantite_prevue,
                      }));
                    }}
                  />
                </div>

                {/* Si la commande contient plusieurs articles, permettre d'en choisir 1 seul pour cette tâche */}
                {form.commande_id && (() => {
                  const selCmd = commandes.find((c) => c.id === form.commande_id);
                  const byArt = new Map<string, number>();
                  for (const l of selCmd?.commande_lignes ?? []) {
                    const k = l.modeles?.nom ?? 'Article';
                    byArt.set(k, (byArt.get(k) ?? 0) + l.quantite);
                  }
                  if (byArt.size <= 1) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5 rounded border border-blue-200 bg-blue-50/60 p-2 text-xs">
                      <span className="font-bold text-blue-900">📦 Cibler un article de {selCmd?.reference} :</span>
                      {[...byArt.entries()].map(([artName, qte]) => (
                        <button
                          key={artName}
                          type="button"
                          onClick={() => applyCommandeToForm(selCmd!.id, artName)}
                          className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                            form.modele === artName
                              ? 'border-brand bg-brand text-white'
                              : 'border-blue-300 bg-white text-blue-900 hover:bg-blue-600 hover:text-white'
                          }`}
                        >
                          {artName} ({qte} pcs)
                        </button>
                      ))}
                    </div>
                  );
                })()}

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-gray-600">Titre de la tâche *</label>
                  <Input
                    placeholder="Ex: Coupe pantalon industriel — Client X"
                    value={form.titre}
                    onChange={(e) => setForm({ ...form, titre: e.target.value })}
                    required
                    className="!min-h-[42px] w-full bg-white text-sm"
                  />
                </div>

                {/* Quantité & Type de travail */}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Quantité (pcs)</label>
                    <Input type="number" min={0} placeholder="0" value={form.quantite_prevue} onChange={(e) => setForm({ ...form, quantite_prevue: e.target.value })} className="!min-h-[42px] w-full bg-white text-xs" />
                  </div>
                  <div>
                    <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Type de travail</label>
                    <Select value={form.type_travail} onChange={(e) => setForm({ ...form, type_travail: e.target.value as TypeTravail })} className="!min-h-[42px] w-full bg-white text-xs">
                      {TYPE_TRAVAIL_FORM_OPTIONS.map((tw) => (
                        <option key={tw} value={tw}>{TYPE_TRAVAIL_LABELS[tw]}</option>
                      ))}
                    </Select>
                  </div>
                </div>

                {/* Priorité */}
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-gray-600">Priorité</label>
                  <Seg
                    value={form.priorite}
                    onChange={(p) => setForm({ ...form, priorite: p })}
                    options={(['haute', 'normale', 'basse'] as Priorite[]).map((p) => ({ v: p, label: PRIORITE_LABELS[p] }))}
                  />
                </div>
              </div>

              {/* Section 3 : Personnalisation (Broderie / Impression & Places) */}
              <div className="flex flex-col gap-2.5 rounded-lg border border-gray-200 bg-white p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">3</span>
                    <span className="text-xs font-bold uppercase tracking-wider text-ink">Personnalisation</span>
                  </div>
                  <span className="text-[11px] text-gray-400">Visible Traceur, Coupe, Étiquetage</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {TYPES_MARQUAGE.map((m) => {
                    const active = form.type_marquage === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, type_marquage: active ? '' : m }))}
                        className={`min-h-[34px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                          active ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-surface/60 text-ink hover:border-brand'
                        }`}
                      >
                        {active ? '✔ ' : ''}{m}
                      </button>
                    );
                  })}
                </div>
                {form.type_marquage && form.type_marquage !== 'Sans marquage' && (
                  <div className="flex flex-col gap-2 border-t border-gray-100 pt-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {EMPLACEMENTS_PERSO.map((emp) => {
                        const active = form.emplacements_list.includes(emp);
                        return (
                          <button
                            key={emp}
                            type="button"
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                emplacements_list: active
                                  ? f.emplacements_list.filter((x) => x !== emp)
                                  : [...f.emplacements_list, emp],
                              }))
                            }
                            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${active ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink'}`}
                          >
                            {active ? '✔ ' : '+ '}{emp}
                          </button>
                        );
                      })}
                    </div>
                    <Input
                      placeholder="Autre(s) place(s) de personnalisation (optionnel)"
                      value={form.emplacements_autre}
                      onChange={(e) => setForm({ ...form, emplacements_autre: e.target.value })}
                      className="!min-h-[38px] text-xs"
                    />
                  </div>
                )}
              </div>

              {/* Section 4 : Détails techniques & Options (accordéons propres) */}
              <div className="flex flex-col gap-2">
                <button
                  type="button" onClick={() => setShowTech((v) => !v)}
                  className="flex min-h-[42px] items-center justify-between rounded-lg border border-gray-200 bg-surface px-3.5 text-xs font-bold text-ink hover:border-brand"
                >
                  <span className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-600 text-[10px] font-bold text-white">4</span>
                    <span>{showTech ? '▾' : '▸'} Détails techniques ({ROLE_LABELS[form.role_cible]})</span>
                  </span>
                  <span className="font-normal text-gray-500">optionnel</span>
                </button>

            {showTech && (
              <div className="grid gap-2.5 rounded border border-gray-200 p-3 text-xs sm:grid-cols-2">
                {form.role_cible === 'modeliste' && (
                  <>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tissu (référence)</label>
                      <Input placeholder="Ex: ABS, Crêpe…" value={form.tissu_ref} onChange={(e) => setForm({ ...form, tissu_ref: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Couleur tissu</label>
                      <Input placeholder="Ex: Noir, Bleu marine…" value={form.tissu_couleur} onChange={(e) => setForm({ ...form, tissu_couleur: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tissu dispo (m)</label>
                      <Input type="number" step="0.1" placeholder="Ex: 50" value={form.tissu_dispo_m} onChange={(e) => setForm({ ...form, tissu_dispo_m: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Laize (cm)</label>
                      <Input type="number" step="0.5" placeholder="Ex: 150" value={form.laize_cm} onChange={(e) => setForm({ ...form, laize_cm: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Nombre de plis</label>
                      <Input type="number" min={0} placeholder="Ex: 20" value={form.nb_plis} onChange={(e) => setForm({ ...form, nb_plis: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles & quantités</label>
                      <Input placeholder="Ex: M:40, L:50, XL:20" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="w-full" />
                    </div>
                    <p className="text-[11px] text-gray-500 sm:col-span-2">
                      Le fichier .plt et les remarques de patronage sont renseignés directement sur la Fiche Modéliste.
                    </p>
                  </>
                )}

                {form.role_cible === 'traceur' && (
                  <>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold text-gray-600">Nature de la tâche (préremplie depuis la commande)</label>
                      <div className="flex flex-wrap gap-1.5">
                        {NATURE_PRODUCTION_OPTIONS.map((opt) => {
                          const active = form.nature_production === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setForm({ ...form, nature_production: active ? '' : opt.value })}
                              className={`min-h-[32px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                                active
                                  ? NATURE_PRODUCTION_CLASSES[opt.value]
                                  : 'border-gray-300 bg-white text-gray-600 hover:border-brand hover:text-brand'
                              }`}
                            >
                              {opt.icon} {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tissu (référence)</label>
                      <Input placeholder="Ex: ABS, Crêpe…" value={form.tissu_ref} onChange={(e) => setForm({ ...form, tissu_ref: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Couleur tissu</label>
                      <Input placeholder="Ex: Noir, Bleu marine…" value={form.tissu_couleur} onChange={(e) => setForm({ ...form, tissu_couleur: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tissu dispo (m)</label>
                      <Input type="number" step="0.1" placeholder="Ex: 50" value={form.tissu_dispo_m} onChange={(e) => setForm({ ...form, tissu_dispo_m: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Laize (cm)</label>
                      <Input type="number" step="0.5" placeholder="Ex: 150" value={form.laize_cm} onChange={(e) => setForm({ ...form, laize_cm: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Nombre de plis</label>
                      <Input type="number" min={0} placeholder="Ex: 20" value={form.nb_plis} onChange={(e) => setForm({ ...form, nb_plis: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles & quantités</label>
                      <Input placeholder="Ex: M:40, L:50, XL:20" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="w-full" />
                    </div>
                    <p className="text-[11px] text-gray-500 sm:col-span-2">
                      La quantité estimée, le rendement, le calcul de besoin après chaque tracé et le fichier de tracé sont renseignés directement par le Traceur.
                    </p>
                  </>
                )}

                {form.role_cible === 'matelassage' && (
                  <>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tissu (référence)</label>
                      <Input placeholder="Ex: ABS, Crêpe…" value={form.tissu_ref} onChange={(e) => setForm({ ...form, tissu_ref: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Couleur tissu</label>
                      <Input placeholder="Ex: Noir, Marron…" value={form.tissu_couleur} onChange={(e) => setForm({ ...form, tissu_couleur: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Nombre de plis</label>
                      <Input type="number" placeholder="Ex: 20" value={form.nb_plis} onChange={(e) => setForm({ ...form, nb_plis: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Laize (cm)</label>
                      <Input type="number" step="0.5" placeholder="Ex: 150" value={form.laize_cm} onChange={(e) => setForm({ ...form, laize_cm: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Longueur matelas (m)</label>
                      <Input type="number" step="0.1" placeholder="Ex: 4.5" value={form.longueur_matelas} onChange={(e) => setForm({ ...form, longueur_matelas: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Fournisseur / Lot rouleaux</label>
                      <div className="flex gap-1">
                        <Input placeholder="Fournisseur" value={form.fournisseur} onChange={(e) => setForm({ ...form, fournisseur: e.target.value })} className="w-1/2" />
                        <Input placeholder="N° Rolo / Lot" value={form.lot} onChange={(e) => setForm({ ...form, lot: e.target.value })} className="w-1/2" />
                      </div>
                    </div>
                    {traceurTasks.length > 0 && (
                      <div className="sm:col-span-2">
                        <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tracé lié (optionnel)</label>
                        <Select value={form.ref_trace_tache_id} onChange={(e) => setForm({ ...form, ref_trace_tache_id: e.target.value })} className="w-full">
                          <option value="">— Aucun tracé sélectionné —</option>
                          {traceurTasks.map((tt) => <option key={tt.id} value={tt.id}>{tt.titre}</option>)}
                        </Select>
                      </div>
                    )}
                    <p className="text-[11px] text-gray-500 sm:col-span-2">
                      Le matelassage voit automatiquement le nombre de plis et tous les tracés de la commande liée.
                    </p>
                  </>
                )}

                {form.role_cible === 'coupe' && (
                  <>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold text-gray-600">Nature de la tâche (préremplie depuis la commande)</label>
                      <div className="flex flex-wrap gap-1.5">
                        {NATURE_PRODUCTION_OPTIONS.map((opt) => {
                          const active = form.nature_production === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setForm({ ...form, nature_production: active ? '' : opt.value })}
                              className={`min-h-[32px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                                active
                                  ? NATURE_PRODUCTION_CLASSES[opt.value]
                                  : 'border-gray-300 bg-white text-gray-600 hover:border-brand hover:text-brand'
                              }`}
                            >
                              {opt.icon} {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tissu (référence)</label>
                      <Input placeholder="Ex: ABS, Crêpe…" value={form.tissu_ref} onChange={(e) => setForm({ ...form, tissu_ref: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Couleur tissu</label>
                      <Input placeholder="Ex: Noir, Bleu marine…" value={form.tissu_couleur} onChange={(e) => setForm({ ...form, tissu_couleur: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Laize (cm)</label>
                      <Input type="number" step="0.5" placeholder="Ex: 150" value={form.laize_cm} onChange={(e) => setForm({ ...form, laize_cm: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Nombre de plis</label>
                      <Input type="number" placeholder="Ex: 20" value={form.nb_plis} onChange={(e) => setForm({ ...form, nb_plis: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles & quantités à couper</label>
                      <Input placeholder="Ex: M:40, L:50, XL:20" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="w-full" />
                    </div>
                    <p className="text-[11px] text-gray-500 sm:col-span-2">
                      Les quantités réellement coupées par article et taille sont saisies directement sur la Fiche Coupe.
                    </p>
                  </>
                )}

                {form.role_cible === 'etiquetage' && (
                  <>
                    <div className="rounded-lg border border-purple-200 bg-purple-50/60 p-2.5 sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-bold text-purple-950">
                        🎨 Circuit Semi-fini : personnalisation après étiquetage (avant chaîne)
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {([
                          { v: 'aucune', label: 'Aucune (direct Chaîne)' },
                          { v: 'broderie', label: '🧵 Broderie' },
                          { v: 'dtf', label: '🖨 DTF' },
                          { v: 'les_deux', label: '🧵+🖨 Les deux' },
                        ] as const).map((opt) => (
                          <button
                            key={opt.v}
                            type="button"
                            onClick={() => setForm({ ...form, etiquetage_perso_cible: opt.v })}
                            className={`min-h-[32px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                              form.etiquetage_perso_cible === opt.v
                                ? 'border-purple-700 bg-purple-700 text-white'
                                : 'border-purple-200 bg-white text-purple-950 hover:border-purple-500'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50/60 p-2.5 sm:col-span-2">
                      <div>
                        <div className="font-bold text-blue-900">📦 Semi-fini disponible & état</div>
                        <div className="text-[11px] text-blue-800">
                          {form.semi_fini_stock_id
                            ? `Article sélectionné (${form.semi_fini_etat || 'Coupé'})`
                            : `${semiFiniDispo.length} lot(s) semi-fini disponible(s)`}
                        </div>
                      </div>
                      <Btn
                        type="button"
                        variant="ghost"
                        onClick={() => setShowEtiqPopup(true)}
                        className="!min-h-[36px] border-blue-300 bg-white text-xs text-blue-900"
                      >
                        📋 Ouvrir pop-up Semi-fini
                      </Btn>
                    </div>
                    {form.semi_fini_stock_id && (() => {
                      const sfSel = semiFiniDispo.find((x) => x.row.id === form.semi_fini_stock_id);
                      const maxDispo = sfSel?.restant ?? null;
                      return (
                        <div className="rounded border border-amber-300 bg-amber-50/70 p-2.5 sm:col-span-2">
                          <label className="mb-1 block text-[11px] font-bold text-amber-950">
                            Quantité semi-fini remise à Étiquetage *{' '}
                            {maxDispo !== null && (
                              <span className="font-semibold text-brand">(Stock disponible : {maxDispo} pcs)</span>
                            )}
                          </label>
                          <Input
                            type="number"
                            min={1}
                            max={maxDispo ?? undefined}
                            value={form.semi_fini_qte_remise}
                            onChange={(e) => setForm({ ...form, semi_fini_qte_remise: e.target.value, quantite_prevue: e.target.value })}
                            placeholder="Ex: 20"
                            className="w-full font-bold"
                          />
                          <p className="mt-1 text-[10px] text-amber-900">
                            Le stock semi-fini sera automatiquement déduit de cette quantité et le mouvement enregistré.
                          </p>
                        </div>
                      );
                    })()}
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold text-gray-600">
                        Dispatcher à (Étiquetage) *
                      </label>
                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                        {OPERATEURS_ETIQUETAGE.map((op) => {
                          const active = form.etiquetage_operateur.trim().toLowerCase() === op.toLowerCase();
                          return (
                            <button
                              key={op}
                              type="button"
                              onClick={() => setForm((f) => ({ ...f, etiquetage_operateur: op }))}
                              className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold ${
                                active ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white text-ink hover:border-brand'
                              }`}
                            >
                              {active ? '✔ ' : ''}{op}
                            </button>
                          );
                        })}
                      </div>
                      <Input
                        placeholder="Ou saisir un nom libre…"
                        value={form.etiquetage_operateur}
                        onChange={(e) => setForm({ ...form, etiquetage_operateur: e.target.value })}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">
                        Destination après étiquetage (décision Manager) *
                      </label>
                      <Select value={form.etiquetage_destination} onChange={(e) => setForm({ ...form, etiquetage_destination: e.target.value })} className="w-full">
                        <option value="">— Choisir la destination —</option>
                        {DESTINATIONS_ETIQUETAGE.map((dest) => (
                          <option key={dest.v} value={dest.v}>{dest.label}</option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles & quantités</label>
                      <Input placeholder="Ex: M:40, L:50, XL:20" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Consignes d'étiquetage</label>
                      <Input placeholder="Ex: Séparer par taille, étiquettes marque…" value={form.consignes_etiquette} onChange={(e) => setForm({ ...form, consignes_etiquette: e.target.value })} className="w-full" />
                    </div>
                    <p className="text-[11px] text-gray-500 sm:col-span-2">
                      La destination choisie ici par le Manager sera visible en lecture seule pour le rôle Étiquetage et dans l'état de la commande.
                    </p>
                  </>
                )}

                {form.role_cible === 'responsable_picage' && (
                  <>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Texte / Nom du logo</label>
                      <Input placeholder="Ex: Logo Tenue Pro" value={form.texte_logo} onChange={(e) => setForm({ ...form, texte_logo: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Dimensions & couleurs de fil</label>
                      <Input placeholder="Ex: Poitrine 8cm, Fil Or & Blanc" value={form.dimensions_logo} onChange={(e) => setForm({ ...form, dimensions_logo: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Consignes fiche technique Wilcom</label>
                      <Input placeholder="Ex: Densité, points, remarques logiciel Wilcom…" value={form.wilcom_fiche_notes} onChange={(e) => setForm({ ...form, wilcom_fiche_notes: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles & quantités</label>
                      <Input placeholder="Ex: M:40, L:50" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="w-full" />
                    </div>
                    <p className="text-[11px] text-gray-500 sm:col-span-2">
                      Le test logo, la validation logo et le fichier Wilcom sont renseignés sur le poste Responsable Picage (puis envoyés à Machine Broderie).
                    </p>
                  </>
                )}

                {form.role_cible === 'responsable_broderie' && (
                  <>
                    <div className={`flex items-center justify-between gap-2 rounded border px-3 py-2 text-xs font-semibold sm:col-span-2 ${resolvedProduitFini ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-blue-200 bg-blue-50 text-blue-900'}`}>
                      <span>
                        {resolvedProduitFini
                          ? '📦 Provenance (auto) : Stock — Produit fini (polo, veste…)'
                          : '🏷 Provenance (auto) : Production — Responsable Étiquetage (depuis coupe)'}
                      </span>
                      <span className="text-[10px] font-normal opacity-75">
                        {form.commande_id ? 'Déterminée par la commande' : 'Choisissez une commande'}
                      </span>
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Texte / Nom du logo</label>
                      <Input placeholder="Ex: Logo client" value={form.texte_logo} onChange={(e) => setForm({ ...form, texte_logo: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Dimensions & couleurs de fil</label>
                      <Input placeholder="Ex: Dos 22cm, Fil Blanc" value={form.dimensions_logo} onChange={(e) => setForm({ ...form, dimensions_logo: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles & quantités</label>
                      <Input placeholder="Ex: M:40, L:50" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="w-full" />
                    </div>
                    <p className="text-[11px] text-gray-500 sm:col-span-2">
                      La durée de broderie est calculée automatiquement entre Démarrer et Terminer sur le poste Machine Broderie.
                    </p>
                  </>
                )}

                {(form.role_cible === 'responsable_impression' || form.role_cible === 'presse_1' || form.role_cible === 'presse_2' || form.role_cible === 'presse_3') && (
                  <>
                    <div className={`flex items-center justify-between gap-2 rounded border px-3 py-2 text-xs font-semibold sm:col-span-2 ${resolvedProduitFini ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-blue-200 bg-blue-50 text-blue-900'}`}>
                      <span>
                        {resolvedProduitFini
                          ? '📦 Provenance (auto) : Stock — Produit fini (Presse produit fini)'
                          : '✂ Provenance (auto) : Production — Semi-fini (Presse après coupe)'}
                      </span>
                      <span className="text-[10px] font-normal opacity-75">
                        {form.commande_id ? 'Déterminée par la commande' : 'Choisissez une commande'}
                      </span>
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Texte / Nom du logo DTF</label>
                      <Input placeholder="Ex: Logo DTF" value={form.texte_logo} onChange={(e) => setForm({ ...form, texte_logo: e.target.value })} className="w-full" />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Dimensions / Couleurs DTF</label>
                      <Input placeholder="Ex: Dos 25cm, Quadri" value={form.dimensions_logo} onChange={(e) => setForm({ ...form, dimensions_logo: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles & quantités</label>
                      <Input placeholder="Ex: M:40, L:50" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="w-full" />
                    </div>
                    <p className="text-[11px] text-gray-500 sm:col-span-2">
                      Les 5 étapes (Test logo, Validation logo, Lancement logo, Presse semi-fini, Presse produit fini) sont validées une par une sur le poste Impression.
                    </p>
                  </>
                )}

                {form.role_cible === 'responsable_stock' && (
                  <>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles & quantités</label>
                      <Input placeholder="Ex: M:40, L:50" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="w-full" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Consignes stock / réservation / livraison</label>
                      <Input placeholder="Ex: Réserver polos en stock, préparer livraison client…" value={form.consignes_transfert} onChange={(e) => setForm({ ...form, consignes_transfert: e.target.value })} className="w-full" />
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Modèle, échéance & instructions (repliable) */}
            <button
              type="button" onClick={() => setShowExtra((v) => !v)}
              className="flex min-h-[42px] items-center justify-between rounded-lg border border-gray-200 bg-surface px-3.5 text-xs font-bold text-ink hover:border-brand"
            >
              <span className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-500 text-[10px] font-bold text-white">5</span>
                <span>{showExtra ? '▾' : '▸'} Modèle, échéance & instructions</span>
              </span>
              <span className="font-normal text-gray-500">optionnel</span>
            </button>

            {showExtra && (
              <div className="flex flex-col gap-2.5 rounded-lg border border-gray-200 bg-white p-3.5">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <ArticlePicker
                      label="Article officiel (Référentiel)"
                      selectedId={null}
                      selectedName={form.modele}
                      categories={['catalogue', 'tep', 'valide', 'composant']}
                      placeholder="Choisir un article officiel…"
                      onSelect={(refArt) =>
                        setForm((prev) => ({
                          ...prev,
                          modele: refArt.nom_officiel,
                          titre: prev.titre || refArt.nom_officiel,
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Échéance</label>
                    <Input type="datetime-local" value={form.echeance} onChange={(e) => setForm({ ...form, echeance: e.target.value })} className="w-full" />
                  </div>
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Instructions pour l'ouvrier</label>
                  <textarea
                    rows={2}
                    placeholder="Instructions particulières…"
                    value={form.instructions}
                    onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                    className="w-full rounded border border-gray-300 bg-white p-2.5 text-sm"
                  />
                </div>
              </div>
            )}
              </div>
            </div>

            {/* Barre d'actions en pied de formulaire */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-surface px-4 py-3">
              <Btn type="button" variant="ghost" onClick={() => saveAsTemplate.mutate(form)} className="!min-h-[40px] bg-white text-xs">
                ★ Enregistrer comme modèle
              </Btn>
              <div className="flex flex-1 justify-end gap-2 sm:flex-none">
                <Btn type="button" variant="ghost" onClick={() => setShowForm(false)} className="!min-h-[40px] bg-white text-xs">
                  Annuler
                </Btn>
                <Btn type="submit" disabled={saveTask.isPending} className="!min-h-[40px] px-5 text-xs">
                  {saveTask.isPending ? 'Enregistrement…' : form.id ? '✔ Enregistrer' : '✔ Ajouter au plan'}
                </Btn>
              </div>
            </div>
          </form>
        </Card>
      )}

      {/* Onglets par rôle */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        <button
          type="button" onClick={() => setRoleTab('all')}
          className={`min-h-[40px] shrink-0 rounded-full border px-3 text-xs font-semibold ${roleTab === 'all' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
        >
          Tous ({tasks.length})
        </button>
        {PRODUCTION_ROLES.map((r) => {
          const cnt = tasks.filter((t) => t.role_cible === r).length;
          return (
            <button
              key={r} type="button" onClick={() => setRoleTab(r)}
              className={`min-h-[40px] shrink-0 rounded-full border px-3 text-xs font-semibold ${roleTab === r ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
            >
              {ROLE_LABELS[r]}{cnt > 0 ? ` (${cnt})` : ''}
            </button>
          );
        })}
      </div>

      {/* Recherche par N° de commande / client / article + filtre personne */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          type="search"
          placeholder="Rechercher par N° commande (ex: 245, CMD-…), tél client, client, article…"
          value={searchCmd}
          onChange={(e) => setSearchCmd(e.target.value)}
          className="!min-h-[42px] flex-1 text-xs"
        />
        <Select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} className="!min-h-[42px] text-xs text-gray-600 sm:w-56">
          <option value="all">Toute l'équipe</option>
          <option value="unassigned">Non assignées (À prendre)</option>
          {activeUsers.map((u) => (
            <option key={u.id} value={u.id}>{u.full_name} · {ROLE_LABELS[u.role]}</option>
          ))}
        </Select>
        <div className="inline-flex shrink-0 rounded-lg border border-gray-200 bg-gray-100 p-0.5 text-xs font-bold">
          <button
            type="button"
            onClick={() => setShowDoneTasks(false)}
            className={`min-h-[36px] rounded-md px-3 transition-colors ${
              !showDoneTasks ? 'bg-ink text-white shadow-sm' : 'text-gray-600 hover:text-ink'
            }`}
          >
            Actives ({activeFilteredCount})
          </button>
          <button
            type="button"
            onClick={() => setShowDoneTasks(true)}
            className={`min-h-[36px] rounded-md px-3 transition-colors ${
              showDoneTasks ? 'bg-emerald-600 text-white shadow-sm' : 'text-emerald-800 hover:text-emerald-950'
            }`}
          >
            📁 Terminées ({doneFilteredCount})
          </button>
        </div>
      </div>

      {/* Liste épurée des tâches (clic pour déplier détails & actions) */}
      {isLoading ? (
        <Spinner />
      ) : !filtered.length ? (
        <Empty
          text={
            showDoneTasks
              ? 'Aucune tâche terminée sur cette sélection.'
              : doneFilteredCount > 0
                ? 'Toutes les tâches sont terminées ✔ — consultez-les dans « 📁 Terminées ».'
                : 'Aucune tâche pour cette date.'
          }
        />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((t, idx) => {
            const open = expandedId === t.id;
            const d = t.tache_details;
            const ex = d?.extras ?? {};
            const cmdRef = ex.commande_ref || t.commandes?.reference || '';
            const ofNum = ex.of_numero || t.ordres_production?.numero || '';
            const candidates = usersForRole(t.role_cible);
            const dispatchList = candidates.length ? candidates : activeUsers;
            const mergedImgs = mergeTaskAndCommandeImages(t.task_images, t.commande_id ? imagesByCmd?.[t.commande_id] : undefined);
            return (
              <div
                key={t.id}
                draggable
                onDragStart={() => setDragId(t.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDrop(t.id)}
                className={`rounded border bg-white transition-colors ${t.statut === 'bloque' || t.statut === 'non_fait' ? 'border-l-4 border-brand' : 'border-gray-200'}`}
              >
                <div className="flex items-center gap-2 p-3">
                  <button
                    type="button"
                    onClick={() => setExpandedId(open ? null : t.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    {mergedImgs[0] && (
                      <img src={mergedImgs[0].url} alt="" className="h-11 w-11 shrink-0 rounded border object-cover" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-semibold text-ink">{t.titre}</span>
                        {t.origine === 'automatique' && <span className="shrink-0 text-[11px] font-bold text-blue-700">⚡</span>}
                        {t.reporte_depuis && <span className="shrink-0 text-[11px] font-bold text-amber-700">↻</span>}
                      </div>
                      <div className="truncate text-xs text-gray-500">
                        {ROLE_LABELS[t.role_cible]} · {ex.etiquetage_operateur ? `👤 ${ex.etiquetage_operateur}` : (t.assigne?.full_name ?? 'À prendre')}
                        {ex.etiquetage_destination ? ` · → ${DESTINATION_LABELS[ex.etiquetage_destination] ?? ex.etiquetage_destination}` : ''}
                        {d?.quantite_prevue ? ` · ${d.quantite_prevue} pcs` : ''}
                        {cmdRef ? ` · ${cmdRef}` : ''}
                        {ofNum ? ` · ${ofNum}` : ''}
                        {t.started_at ? ` · ⏱ ${formatTaskDuration(t.started_at, t.finished_at)}` : ''}
                      </div>
                    </div>
                  </button>
                  {candidates.length > 1 && t.statut !== 'termine' && (
                    <Select
                      value={t.assigne_a ?? ''}
                      onChange={(e) => dispatchTask.mutate({ taskId: t.id, assigneeId: e.target.value || null })}
                      disabled={dispatchTask.isPending}
                      aria-label={`Dispatcher ${t.titre}`}
                      className="!min-h-[36px] max-w-[140px] shrink-0 text-[11px] font-semibold"
                    >
                      <option value="">À prendre</option>
                      {candidates.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name} ({taskCountByUser.get(u.id) ?? 0})
                        </option>
                      ))}
                    </Select>
                  )}
                  <span className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_JOUR_CLASSES[t.statut]}`}>
                    {STATUT_JOUR_LABELS[t.statut]}
                  </span>
                </div>

                {open && (
                  <div className="flex flex-col gap-2.5 border-t border-gray-100 bg-surface/60 px-3 py-3 text-xs">
                    <LastUpdateBadge
                      at={t.last_update_at}
                      by={t.last_update_by}
                      role={t.last_update_role}
                      summary={t.last_update_summary}
                      fallbackAt={t.updated_at}
                    />
                    <HighlightedNotesBlock
                      commandeId={t.commande_id}
                      tacheId={t.id}
                      legacyNote={t.instructions}
                    />
                    {t.statut !== 'termine' && (
                      <div className="flex flex-wrap items-center gap-2 rounded border border-gray-200 bg-white px-2.5 py-2">
                        <span className="font-bold text-ink">👤 Dispatcher à :</span>
                        <Select
                          value={t.assigne_a ?? ''}
                          onChange={(e) => dispatchTask.mutate({ taskId: t.id, assigneeId: e.target.value || null })}
                          disabled={dispatchTask.isPending}
                          className="!min-h-[38px] flex-1 text-xs"
                        >
                          <option value="">À prendre (pool {ROLE_LABELS[t.role_cible]})</option>
                          {dispatchList.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.full_name} ({taskCountByUser.get(u.id) ?? 0} en cours)
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                    {(ex.type_marquage || ex.emplacements) && (
                      <div className="flex flex-wrap gap-1.5">
                        {ex.type_marquage && <span className="rounded bg-white px-2 py-0.5 font-bold text-brand">🧵 {ex.type_marquage}</span>}
                        {ex.emplacements && <span className="rounded bg-white px-2 py-0.5 font-semibold text-ink">📍 {ex.emplacements}</span>}
                      </div>
                    )}
                    {t.started_at && (
                      <div className="font-semibold text-ink">
                        ⏱ Durée : <span className="text-brand">{formatTaskDuration(t.started_at, t.finished_at)}</span>
                      </div>
                    )}
                    {t.origine_note && <div className="font-medium text-blue-700">⚡ {t.origine_note}</div>}
                    {t.instructions && <div className="text-gray-700">{t.instructions}</div>}
                    {d && (d.tissu_ref || d.laize_cm || d.nb_plis || d.fournisseur || ex.conso_estimee || ex.rendement) && (
                      <div className="flex flex-wrap gap-2 text-gray-600">
                        {d.tissu_ref && <span>Tissu : <strong>{d.tissu_ref} {d.tissu_couleur}</strong></span>}
                        {d.laize_cm != null && <span>Laize : <strong>{d.laize_cm} cm</strong></span>}
                        {d.nb_plis != null && <span>Plis : <strong>{d.nb_plis}</strong></span>}
                        {d.fournisseur && <span>Fourn. : <strong>{d.fournisseur}</strong></span>}
                        {ex.conso_estimee && <span>Qté estimée : <strong>{ex.conso_estimee} m</strong></span>}
                        {ex.rendement && <span>Rendement : <strong>{ex.rendement}</strong></span>}
                      </div>
                    )}
                    {(ex.modeliste_nom || ex.travail_modeliste) && (
                      <div className="text-gray-700">
                        <strong>Modéliste{ex.modeliste_nom ? ` (${ex.modeliste_nom})` : ''} :</strong>{' '}
                        {ex.travail_modeliste || 'Travail enregistré'}
                      </div>
                    )}
                    {ex.remarques_trace && (
                      <div className="text-gray-700"><strong>Remarques tracé :</strong> {ex.remarques_trace}</div>
                    )}
                    {ex.coupe_total && (
                      <div className="text-gray-700"><strong>✂ Coupé :</strong> {ex.coupe_total} pcs</div>
                    )}
                    {(ex.etiquetage_operateur || ex.etiquetage_reste_coupe || ex.etiquetage_pret_couture || ex.etiquetage_en_cours || ex.etiquetage_destination) && (
                      <div className="flex flex-wrap gap-2 rounded bg-white p-2 text-gray-700">
                        <strong className="text-brand">🏷 Étiquetage :</strong>
                        {ex.etiquetage_operateur && <span className="font-bold text-ink">👤 {ex.etiquetage_operateur}</span>}
                        {ex.etiquetage_reste_coupe && <span>Reste coupé : <strong>{ex.etiquetage_reste_coupe}</strong></span>}
                        {ex.etiquetage_pret_couture && <span>Prêt couture : <strong>{ex.etiquetage_pret_couture}</strong></span>}
                        {ex.etiquetage_en_cours && <span>En cours : <strong>{ex.etiquetage_en_cours}</strong></span>}
                        {ex.etiquetage_destination && (
                          <span className="font-bold text-green-700">
                            → {DESTINATION_LABELS[ex.etiquetage_destination] ?? ex.etiquetage_destination.replace('_', ' ')}{ex.etiquetage_cest_bon_qte ? ` (${ex.etiquetage_cest_bon_qte})` : ''}
                          </span>
                        )}
                      </div>
                    )}
                    {isRdOrExpress(ex.etiquetage_destination) && (
                      <div className="flex flex-wrap items-center gap-4 rounded border border-emerald-300 bg-emerald-50/70 px-3 py-2 text-xs">
                        <span className="font-bold text-emerald-900">
                          ✔ Validation {DESTINATION_LABELS[ex.etiquetage_destination] ?? ex.etiquetage_destination} :
                        </span>
                        <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-ink">
                          <input
                            type="checkbox"
                            disabled={toggleRdExpressCheck.isPending}
                            checked={ex.rd_express_travail_fait === '1'}
                            onChange={(e) =>
                              toggleRdExpressCheck.mutate({
                                task: t,
                                field: 'rd_express_travail_fait',
                                checked: e.target.checked,
                              })
                            }
                            className="h-4 w-4 accent-emerald-600"
                          />
                          Travail terminé
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-ink">
                          <input
                            type="checkbox"
                            disabled={toggleRdExpressCheck.isPending}
                            checked={ex.rd_express_finition === '1'}
                            onChange={(e) =>
                              toggleRdExpressCheck.mutate({
                                task: t,
                                field: 'rd_express_finition',
                                checked: e.target.checked,
                              })
                            }
                            className="h-4 w-4 accent-emerald-600"
                          />
                          Pièce descendue à la finition
                        </label>
                      </div>
                    )}
                    {(parsePltFiles(ex).length > 0 || ex.fichier_trace_url) && (
                      <div className="flex flex-wrap gap-3">
                        {parsePltFiles(ex).map((pf) => (
                          <a key={pf.url} href={pf.url} target="_blank" rel="noreferrer" download={pf.nom || undefined} className="font-semibold text-blue-700 underline">
                            📎 {pf.nom || 'Fichier .plt (Modéliste)'}
                          </a>
                        ))}
                        {ex.fichier_trace_url && (
                          <a href={ex.fichier_trace_url} target="_blank" rel="noreferrer" download={ex.fichier_trace_nom || undefined} className="font-semibold text-brand underline">
                            📎 {ex.fichier_trace_nom || 'Fichier tracé (Traceur)'}
                          </a>
                        )}
                      </div>
                    )}
                    {!!mergedImgs.length && (
                      <ImageThumbs images={mergedImgs.map((i) => ({ source: i.source, url: i.url, titre: i.titre, produit_url: i.produit_url }))} />
                    )}
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex gap-1">
                        <button type="button" disabled={idx === 0} onClick={() => moveTask(t.id, -1)} className="h-9 w-9 rounded border border-gray-200 bg-white disabled:opacity-30">▲</button>
                        <button type="button" disabled={idx === filtered.length - 1} onClick={() => moveTask(t.id, 1)} className="h-9 w-9 rounded border border-gray-200 bg-white disabled:opacity-30">▼</button>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => { setForm(taskToForm(t)); setShowForm(true); setShowTech(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                          className="min-h-[36px] rounded border border-gray-300 bg-white px-3 font-semibold text-ink"
                        >Modifier</button>
                        <button
                          type="button"
                          onClick={() => { if (confirm('Supprimer cette tâche ?')) deleteTask.mutate(t.id); }}
                          className="min-h-[36px] rounded border border-red-200 bg-white px-3 font-semibold text-brand"
                        >Supprimer</button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {/* Réservation produit existant dans l'Ordre du jour (masqué pour Ordo qui utilise déjà ses propres panneaux dédiés) */}
      {!isOrdo && (
        <Card className="p-3">
          <ReservationsStockPanel dateFilter={date} embedded />
        </Card>
      )}

      {/* Pop-up Manager : Stock Semi-fini disponible & dispatch Étiquetage */}
      {showEtiqPopup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowEtiqPopup(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* En-tête modal Tenue Pro */}
            <div className="border-t-4 border-t-brand bg-ink px-5 py-3.5 text-white">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-lg font-bold tracking-tight">Donner un ordre à l'Étiquetage</h2>
                  <p className="mt-0.5 text-xs text-white/70">
                    Choisissez l'opératrice, la destination et un ou plusieurs lots du stock semi-fini (1 ordre indépendant par article)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEtiqPopup(false)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/20 text-xs font-bold text-white/80 transition-colors hover:bg-white/10 hover:text-white"
                  aria-label="Fermer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Corps du modal */}
            <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 sm:p-5">
              {/* Étapes 1 & 2 : Opératrice + Destination */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-2 rounded-xl border border-gray-200 bg-surface/50 p-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-white">1</span>
                    <span className="text-xs font-bold uppercase tracking-wider text-ink">Opératrice</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {OPERATEURS_ETIQUETAGE.map((op) => {
                      const active = form.etiquetage_operateur.trim().toLowerCase() === op.toLowerCase();
                      return (
                        <button
                          key={op}
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, etiquetage_operateur: op }))}
                          className={`min-h-[34px] rounded-lg border px-3 text-xs font-semibold transition-colors ${
                            active ? 'border-brand bg-brand text-white shadow-sm' : 'border-gray-300 bg-white text-ink hover:border-brand'
                          }`}
                        >
                          {active ? '✔ ' : ''}{op}
                        </button>
                      );
                    })}
                  </div>
                  <Input
                    placeholder="Ou saisir un nom libre…"
                    value={form.etiquetage_operateur}
                    onChange={(e) => setForm((f) => ({ ...f, etiquetage_operateur: e.target.value }))}
                    className="!min-h-[38px] w-full bg-white text-xs"
                  />
                </div>

                <div className="flex flex-col gap-2 rounded-xl border border-gray-200 bg-surface/50 p-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-white">2</span>
                    <span className="text-xs font-bold uppercase tracking-wider text-ink">Destination</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {DESTINATIONS_ETIQUETAGE.map((dest) => {
                      const active = form.etiquetage_destination === dest.v;
                      return (
                        <button
                          key={dest.v}
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, etiquetage_destination: active ? '' : dest.v }))}
                          className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                            active ? 'border-green-600 bg-green-600 text-white shadow-sm' : 'border-gray-300 bg-white text-ink hover:border-green-600'
                          }`}
                        >
                          {active ? '✔ ' : ''}{dest.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Commande concernée (facultatif) + Personnalisation auto-détectée (modifiable) */}
              <div className="grid min-w-0 gap-3 rounded-xl border border-purple-200 bg-purple-50/50 p-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-purple-950">
                    📋 Commande concernée (facultatif)
                  </span>
                  {form.commande_id ? (() => {
                    const selC = commandes.find((c) => c.id === form.commande_id);
                    return (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-purple-300 bg-white px-2.5 py-1.5 text-xs">
                        <div className="min-w-0 truncate">
                          <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                            {selC?.reference || form.commande_ref || 'Commande'}
                          </span>{' '}
                          <strong className="text-ink">{selC?.clients?.nom ?? ''}</strong>
                          {selC?.clients?.telephone && (
                            <span className="ml-1 text-[10px] text-gray-500">({selC.clients.telephone})</span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setShowEtiqCmdPopup(true)}
                            className="text-[11px] font-bold text-purple-800 underline"
                          >
                            Changer
                          </button>
                          <button
                            type="button"
                            onClick={() => setForm((f) => ({ ...f, commande_id: '', commande_ref: '' }))}
                            className="text-[11px] font-bold text-brand"
                            aria-label="Retirer la commande"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    );
                  })() : (
                    <button
                      type="button"
                      onClick={() => setShowEtiqCmdPopup(true)}
                      className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-dashed border-purple-400 bg-white px-3 text-xs font-bold text-purple-900 hover:bg-purple-100/60"
                    >
                      🔍 Choisir une commande (réf / n° client)
                    </button>
                  )}
                </div>

                <div className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-purple-950">
                    🎨 Personnalisation (auto-détectée, modifiable)
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {([
                      { v: 'aucune', label: 'Aucune' },
                      { v: 'broderie', label: '🧵 Broderie' },
                      { v: 'dtf', label: '🖨 DTF' },
                      { v: 'les_deux', label: '🧵+🖨 Les deux' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => {
                          setForm((f) => ({ ...f, etiquetage_perso_cible: opt.v }));
                          setSelectedSfLots((prev) =>
                            prev.map((s) => {
                              const tot = parseInt(s.qte, 10) || s.restant || 0;
                              if (opt.v === 'aucune') {
                                return { ...s, qteBroderie: '0', qteDtf: '0', qteLesDeux: '0', qteStandard: String(tot) };
                              }
                              if (opt.v === 'broderie') {
                                return { ...s, qteBroderie: String(tot), qteDtf: '0', qteLesDeux: '0', qteStandard: '0' };
                              }
                              if (opt.v === 'dtf') {
                                return { ...s, qteBroderie: '0', qteDtf: String(tot), qteLesDeux: '0', qteStandard: '0' };
                              }
                              return { ...s, qteBroderie: String(tot), qteDtf: String(tot), qteLesDeux: String(tot), qteStandard: '0' };
                            }),
                          );
                        }}
                        className={`min-h-[32px] rounded-full border px-2.5 text-[11px] font-bold transition-colors ${
                          form.etiquetage_perso_cible === opt.v
                            ? 'border-purple-700 bg-purple-700 text-white'
                            : 'border-purple-200 bg-white text-purple-950 hover:border-purple-500'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Étape 3 : Stock Semi-fini disponible */}
              <div className="flex min-h-0 flex-1 flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink text-[10px] font-bold text-white">3</span>
                    <span className="text-xs font-bold uppercase tracking-wider text-ink">Stock semi-fini disponible</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {([
                      ['all', 'Tous'],
                      ['coupé', 'Coupé'],
                      ['pret a couture', 'Prêt à couture'],
                      ['en cours', "En cours d'étiquetage"],
                    ] as const).map(([v, lbl]) => {
                      const cnt = v === 'all'
                        ? semiFiniList.filter((r) => {
                            const s = (Array.isArray(r.sorties) ? r.sorties : []).reduce((acc, x) => acc + (Number(x.quantite) || 0), 0);
                            return r.qte_coupe_initial == null || r.qte_coupe_initial - s > 0;
                          }).length
                        : semiFiniList.filter((r) => {
                            const s = (Array.isArray(r.sorties) ? r.sorties : []).reduce((acc, x) => acc + (Number(x.quantite) || 0), 0);
                            return (r.qte_coupe_initial == null || r.qte_coupe_initial - s > 0) && r.etat.toLowerCase() === v;
                          }).length;
                      return (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setSfPopupFilter(v)}
                          className={`min-h-[30px] rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${
                            sfPopupFilter === v
                              ? 'border-brand bg-brand text-white'
                              : 'border-gray-200 bg-surface text-gray-700 hover:border-gray-400'
                          }`}
                        >
                          {lbl} ({cnt})
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Input
                  type="search"
                  placeholder="Rechercher par article, client, couleur ou taille…"
                  value={sfPopupSearch}
                  onChange={(e) => setSfPopupSearch(e.target.value)}
                  className="!min-h-[38px] text-xs"
                />

                <div className="min-h-[200px] max-h-[38vh] flex-1 overflow-y-auto rounded-xl border border-gray-200 bg-white">
                  {semiFiniDispo.length === 0 ? (
                    <div className="p-8 text-center text-xs text-gray-500">Aucun lot semi-fini disponible pour ce filtre.</div>
                  ) : (
                    <div className="divide-y divide-gray-100">
                      {semiFiniDispo.map(({ row, restant }) => {
                        const etatDisplay =
                          row.etat.toLowerCase() === 'pret a couture'
                            ? 'Prêt à couture'
                            : row.etat.toLowerCase() === 'en cours'
                              ? "En cours d'étiquetage"
                              : row.etat || 'Coupé';
                        const etatCls =
                          row.etat.toLowerCase() === 'pret a couture'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : row.etat.toLowerCase() === 'en cours'
                              ? 'bg-orange-50 text-orange-800 border-orange-200'
                              : 'bg-blue-50 text-blue-800 border-blue-200';
                        const selectedItem = selectedSfLots.find((s) => s.row.id === row.id);
                        const selected = Boolean(selectedItem);
                        const makeLotItem = () => {
                          const tot = restant != null ? restant : 0;
                          const pc = form.etiquetage_perso_cible;
                          return {
                            row,
                            restant,
                            etatDisplay,
                            qte: restant != null ? String(restant) : '',
                            qteBroderie: pc === 'broderie' || pc === 'les_deux' ? String(tot) : '0',
                            qteDtf: pc === 'dtf' || pc === 'les_deux' ? String(tot) : '0',
                            qteLesDeux: pc === 'les_deux' ? String(tot) : '0',
                            qteStandard: pc === 'aucune' ? String(tot) : '0',
                          };
                        };
                        const lotTotal = selectedItem ? (parseInt(selectedItem.qte, 10) || 0) : 0;
                        const splitValidation = selectedItem && form.etiquetage_perso_cible !== 'aucune' && lotTotal > 0
                          ? validateEtiquetageSplit(lotTotal, form.etiquetage_perso_cible, {
                              qteBroderie: parseInt(selectedItem.qteBroderie || '0', 10) || 0,
                              qteDtf: parseInt(selectedItem.qteDtf || '0', 10) || 0,
                              qteLesDeux: parseInt(selectedItem.qteLesDeux || '0', 10) || 0,
                              qteStandard: parseInt(selectedItem.qteStandard || '0', 10) || 0,
                            })
                          : null;
                        return (
                          <div
                            key={row.id}
                            className={`border-l-4 transition-colors ${
                              selected
                                ? 'border-l-brand bg-red-50/50'
                                : 'border-l-transparent hover:bg-surface/70'
                            }`}
                          >
                            <div
                              onClick={() => {
                                setSelectedSfLots((prev) =>
                                  prev.some((s) => s.row.id === row.id)
                                    ? prev.filter((s) => s.row.id !== row.id)
                                    : [...prev, makeLotItem()],
                                );
                              }}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedSfLots((prev) =>
                                    prev.some((s) => s.row.id === row.id)
                                      ? prev.filter((s) => s.row.id !== row.id)
                                      : [...prev, makeLotItem()],
                                  );
                                }
                              }}
                              className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-extrabold ${
                                    selected
                                      ? 'border-brand bg-brand text-white'
                                      : 'border-gray-300 bg-white text-transparent'
                                  }`}
                                >
                                  ✓
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="truncate font-semibold text-ink">{row.article}</div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-gray-500">
                                    {row.couleur && <span>{row.couleur}</span>}
                                    {row.taille && <span className="font-medium text-gray-700">T. {row.taille}</span>}
                                    <span>{formatDate(row.date_entree)}</span>
                                  </div>
                                </div>
                              </div>
                              <div
                                className="flex shrink-0 items-center gap-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${etatCls}`}>
                                  {etatDisplay}
                                </span>
                                {selected && selectedItem ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={1}
                                      max={restant ?? undefined}
                                      value={selectedItem.qte}
                                      onChange={(e) => {
                                        const nextQ = e.target.value;
                                        const tot = parseInt(nextQ, 10) || 0;
                                        const pc = form.etiquetage_perso_cible;
                                        setSelectedSfLots((prev) =>
                                          prev.map((s) =>
                                            s.row.id === row.id
                                              ? {
                                                  ...s,
                                                  qte: nextQ,
                                                  qteBroderie: pc === 'broderie' || pc === 'les_deux' ? String(tot) : '0',
                                                  qteDtf: pc === 'dtf' || pc === 'les_deux' ? String(tot) : '0',
                                                  qteLesDeux: pc === 'les_deux' ? String(tot) : '0',
                                                  qteStandard: pc === 'aucune' ? String(tot) : '0',
                                                }
                                              : s,
                                          ),
                                        );
                                      }}
                                      aria-label={`Quantité pour ${row.article}`}
                                      className="h-7 w-16 rounded border border-brand bg-white px-1.5 text-center text-xs font-extrabold text-brand focus:outline-none"
                                    />
                                    <span className="text-[10px] text-gray-500">/{restant ?? '—'}</span>
                                  </div>
                                ) : (
                                  <span className="min-w-[54px] rounded-md bg-surface px-2 py-0.5 text-center font-bold text-brand">
                                    {restant != null ? `${restant} pcs` : '—'}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Répartition des quantités (personnalisées vs standards) quand une perso est sélectionnée */}
                            {selected && selectedItem && form.etiquetage_perso_cible !== 'aucune' && (
                              <div
                                className="mx-3.5 mb-2.5 flex flex-col gap-1.5 rounded-lg border border-purple-200 bg-white p-2 text-[11px]"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-bold text-purple-950">Répartition sur {lotTotal} pcs :</span>
                                  {splitValidation && (
                                    <span className={`font-bold ${splitValidation.ok ? 'text-green-700' : 'text-brand'}`}>
                                      {splitValidation.ok ? `✔ ${splitValidation.computedTotal}/${lotTotal} pcs` : `⚠ ${splitValidation.error}`}
                                    </span>
                                  )}
                                </div>
                                <div className={`grid gap-1.5 ${form.etiquetage_perso_cible === 'les_deux' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
                                  {(form.etiquetage_perso_cible === 'broderie' || form.etiquetage_perso_cible === 'les_deux') && (
                                    <label className="flex flex-col gap-0.5">
                                      <span className="text-[10px] font-semibold text-blue-900">🧵 Qté Broderie</span>
                                      <input
                                        type="number"
                                        min={0}
                                        max={lotTotal}
                                        value={selectedItem.qteBroderie}
                                        onChange={(e) => {
                                          const v = e.target.value;
                                          setSelectedSfLots((prev) =>
                                            prev.map((s) => {
                                              if (s.row.id !== row.id) return s;
                                              if (form.etiquetage_perso_cible === 'broderie') {
                                                const bNum = Math.max(0, Math.min(lotTotal, parseInt(v, 10) || 0));
                                                return { ...s, qteBroderie: v, qteStandard: String(Math.max(0, lotTotal - bNum)) };
                                              }
                                              return { ...s, qteBroderie: v };
                                            }),
                                          );
                                        }}
                                        className="h-7 rounded border border-gray-300 px-1.5 text-center text-xs font-bold"
                                      />
                                    </label>
                                  )}
                                  {(form.etiquetage_perso_cible === 'dtf' || form.etiquetage_perso_cible === 'les_deux') && (
                                    <label className="flex flex-col gap-0.5">
                                      <span className="text-[10px] font-semibold text-purple-900">🖨 Qté DTF</span>
                                      <input
                                        type="number"
                                        min={0}
                                        max={lotTotal}
                                        value={selectedItem.qteDtf}
                                        onChange={(e) => {
                                          const v = e.target.value;
                                          setSelectedSfLots((prev) =>
                                            prev.map((s) => {
                                              if (s.row.id !== row.id) return s;
                                              if (form.etiquetage_perso_cible === 'dtf') {
                                                const dNum = Math.max(0, Math.min(lotTotal, parseInt(v, 10) || 0));
                                                return { ...s, qteDtf: v, qteStandard: String(Math.max(0, lotTotal - dNum)) };
                                              }
                                              return { ...s, qteDtf: v };
                                            }),
                                          );
                                        }}
                                        className="h-7 rounded border border-gray-300 px-1.5 text-center text-xs font-bold"
                                      />
                                    </label>
                                  )}
                                  {form.etiquetage_perso_cible === 'les_deux' && (
                                    <label className="flex flex-col gap-0.5">
                                      <span className="text-[10px] font-semibold text-indigo-900">dont avec les deux</span>
                                      <input
                                        type="number"
                                        min={0}
                                        max={lotTotal}
                                        value={selectedItem.qteLesDeux}
                                        onChange={(e) =>
                                          setSelectedSfLots((prev) =>
                                            prev.map((s) => (s.row.id === row.id ? { ...s, qteLesDeux: e.target.value } : s)),
                                          )
                                        }
                                        className="h-7 rounded border border-gray-300 px-1.5 text-center text-xs font-bold"
                                      />
                                    </label>
                                  )}
                                  <label className="flex flex-col gap-0.5">
                                    <span className="text-[10px] font-semibold text-gray-700">Qté Standard (sans perso)</span>
                                    <input
                                      type="number"
                                      min={0}
                                      max={lotTotal}
                                      value={selectedItem.qteStandard}
                                      onChange={(e) =>
                                        setSelectedSfLots((prev) =>
                                          prev.map((s) => (s.row.id === row.id ? { ...s, qteStandard: e.target.value } : s)),
                                        )
                                      }
                                      className="h-7 rounded border border-gray-300 px-1.5 text-center text-xs font-bold"
                                    />
                                  </label>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Pied du modal avec récapitulatif multi-sélection & création directe d'ordres indépendants */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-surface px-5 py-3">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-600">
                {selectedSfLots.length > 0 ? (
                  <>
                    <span className="rounded bg-ink px-2 py-0.5 font-bold text-white">
                      {selectedSfLots.length} article{selectedSfLots.length > 1 ? 's' : ''} choisi{selectedSfLots.length > 1 ? 's' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSfLots([])}
                      className="text-[11px] font-semibold text-gray-500 underline hover:text-brand"
                    >
                      Effacer
                    </button>
                  </>
                ) : (
                  <span className="italic text-gray-400">Cochez un ou plusieurs articles ci-dessus</span>
                )}
                {form.etiquetage_operateur && (
                  <span className="rounded bg-brand/10 px-2 py-0.5 font-semibold text-brand">
                    {form.etiquetage_operateur}
                  </span>
                )}
                {form.etiquetage_destination && (
                  <span className="rounded bg-green-100 px-2 py-0.5 font-semibold text-green-800">
                    → {DESTINATION_LABELS[form.etiquetage_destination] ?? form.etiquetage_destination}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectedSfLots.length === 1 && (
                  <Btn
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      const { row, restant, etatDisplay, qte, qteBroderie, qteDtf, qteLesDeux, qteStandard } = selectedSfLots[0];
                      const qVal = qte || (restant != null ? String(restant) : '');
                      setForm((f) => ({
                        ...f,
                        titre: `${row.article}${row.couleur ? ` · ${row.couleur}` : ''}`,
                        modele: row.article,
                        tissu_couleur: row.couleur,
                        tailles_txt: row.taille && qVal ? `${row.taille}:${qVal}` : (row.taille || f.tailles_txt),
                        quantite_prevue: qVal || f.quantite_prevue,
                        semi_fini_qte_remise: qVal || f.semi_fini_qte_remise,
                        semi_fini_stock_id: row.id,
                        semi_fini_etat: etatDisplay,
                        etiquetage_qte_broderie: qteBroderie,
                        etiquetage_qte_dtf: qteDtf,
                        etiquetage_qte_les_deux: qteLesDeux,
                        etiquetage_qte_standard: qteStandard,
                      }));
                      setSelectedSfLots([]);
                      setShowEtiqPopup(false);
                    }}
                    className="!min-h-[38px] px-3 text-xs"
                  >
                    Remplir le formulaire
                  </Btn>
                )}
                <Btn
                  type="button"
                  disabled={selectedSfLots.length === 0 || createEtiqOrdersBatch.isPending}
                  onClick={() => createEtiqOrdersBatch.mutate()}
                  className="!min-h-[38px] px-4 text-xs"
                >
                  {createEtiqOrdersBatch.isPending
                    ? 'Création…'
                    : selectedSfLots.length > 1
                      ? `✔ Créer ${selectedSfLots.length} ordres séparés`
                      : "✔ Créer l'ordre"}
                </Btn>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Sous-pop-up : Sélection de la commande concernée (filtre par numéro client ou référence) */}
      {showEtiqCmdPopup && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-3 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowEtiqCmdPopup(false)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-t-4 border-t-purple-700 bg-ink px-4 py-3 text-white">
              <div>
                <h3 className="font-serif text-base font-bold">Sélectionner la commande (facultatif)</h3>
                <p className="text-[11px] text-white/75">
                  Filtrez par numéro de client (téléphone) ou référence commande
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEtiqCmdPopup(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 text-xs font-bold text-white/80 hover:bg-white/10"
              >
                ✕
              </button>
            </div>
            <div className="p-3">
              <Input
                type="search"
                autoFocus
                placeholder="Rechercher par numéro de client, nom ou référence (ex: CMD-...)…"
                value={etiqCmdSearch}
                onChange={(e) => setEtiqCmdSearch(e.target.value)}
                className="!min-h-[40px] w-full text-xs"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto border-t border-gray-100 divide-y divide-gray-100">
              {commandes
                .filter((c) => {
                  const q = etiqCmdSearch.trim();
                  if (!q) return true;
                  return matchesOrderSearch(q, [
                    c.reference,
                    c.clients?.nom,
                    c.clients?.telephone,
                    c.clients?.telephone_secours,
                  ]);
                })
                .slice(0, 60)
                .map((c) => {
                  const detected = detectPersoCibleFromLignes(c.commande_lignes);
                  const detectedLabel =
                    detected === 'les_deux'
                      ? '🧵+🖨 Broderie + DTF'
                      : detected === 'broderie'
                        ? '🧵 Broderie'
                        : detected === 'dtf'
                          ? '🖨 DTF'
                          : 'Aucune';
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setForm((f) => ({
                          ...f,
                          commande_id: c.id,
                          commande_ref: c.reference,
                          etiquetage_perso_cible: detected,
                        }));
                        setSelectedSfLots((prev) =>
                          prev.map((s) => {
                            const tot = parseInt(s.qte, 10) || s.restant || 0;
                            if (detected === 'aucune') {
                              return { ...s, qteBroderie: '0', qteDtf: '0', qteLesDeux: '0', qteStandard: String(tot) };
                            }
                            if (detected === 'broderie') {
                              return { ...s, qteBroderie: String(tot), qteDtf: '0', qteLesDeux: '0', qteStandard: '0' };
                            }
                            if (detected === 'dtf') {
                              return { ...s, qteBroderie: '0', qteDtf: String(tot), qteLesDeux: '0', qteStandard: '0' };
                            }
                            return { ...s, qteBroderie: String(tot), qteDtf: String(tot), qteLesDeux: String(tot), qteStandard: '0' };
                          }),
                        );
                        setShowEtiqCmdPopup(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs hover:bg-purple-50/70"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                            {c.reference}
                          </span>
                          <span className="truncate font-bold text-ink">{c.clients?.nom ?? 'Client'}</span>
                        </div>
                        {c.clients?.telephone && (
                          <div className="mt-0.5 text-[11px] text-gray-500">
                            📞 {c.clients.telephone}
                            {c.clients.telephone_secours ? ` / ${c.clients.telephone_secours}` : ''}
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-900">
                        {detectedLabel}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
