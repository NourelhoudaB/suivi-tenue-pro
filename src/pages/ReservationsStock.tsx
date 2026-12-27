import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { todayDateStr, useCatalogueProduits } from '../lib/planJour';
import { STATUT_LIGNE_CLASSES, STATUT_LIGNE_LABELS } from '../lib/constants';
import { formatDate, matchesOrderSearch } from '../lib/format';
import type { ProduitFiniStock, ReservationStock, StatutLigne, StatutReservation } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import { recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { ArticlePicker } from '../components/ArticlePicker';
import { useToast } from '../components/Toast';

const STATUT_RES_LABELS: Record<StatutReservation, string> = {
  reservee: 'Réservée',
  preparee: 'Préparée',
  livree: 'Livrée',
  annulee: 'Annulée',
};

const STATUT_RES_CLASSES: Record<StatutReservation, string> = {
  reservee: 'bg-amber-50 text-amber-800 border-amber-300',
  preparee: 'bg-blue-50 text-blue-800 border-blue-300',
  livree: 'bg-green-100 text-green-800 border-green-400',
  annulee: 'bg-gray-100 text-gray-500 border-gray-300',
};

const COULEURS_TENUE_PRO = [
  'Noir', 'Blanc', 'Bleu marine', 'Bleu ciel', 'Gris', 'Beige',
  'Bordeaux', 'Burgundy', 'Vert', 'Marron', 'Rose', 'Rouge', 'Kaki',
];

const TAILLES_TENUE_PRO = [
  'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL',
  'T1', 'T2', 'T3', '36', '38', '40', '42', '44', '46', '48', '50', 'Standard',
];

interface SearchOption {
  id: string;
  label: string;
  sub?: string;
  img?: string;
  pfId?: string;
  couleur?: string;
  taille?: string;
  dispo?: number;
}

/** Liste déroulante avec saisie libre et recherche par lettres en temps réel. */
function SearchableCombo({
  label,
  placeholder,
  value,
  options,
  onChangeText,
  onSelect,
}: {
  label: string;
  placeholder: string;
  value: string;
  options: SearchOption[];
  onChangeText: (text: string) => void;
  onSelect: (opt: SearchOption) => void;
}) {
  const [open, setOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return options.slice(0, 60);
    return options
      .filter((o) => `${o.label} ${o.sub ?? ''} ${o.couleur ?? ''}`.toLowerCase().includes(q))
      .slice(0, 80);
  }, [options, value]);

  return (
    <div className="relative">
      <label className="mb-1 block text-xs font-semibold text-gray-700">{label}</label>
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
          className="!min-h-[42px] w-full rounded-r-none text-sm"
        />
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
          className="flex min-h-[42px] w-10 shrink-0 items-center justify-center rounded-r border border-l-0 border-gray-300 bg-surface text-xs font-bold text-ink hover:border-brand"
          aria-label={`Ouvrir la liste ${label}`}
        >
          ▾
        </button>
      </div>
      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-y-auto rounded border border-gray-300 bg-white shadow-lg">
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-xs text-gray-500">
              Aucune correspondance — votre saisie sera enregistrée directement.
            </div>
          ) : (
            filtered.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={opt.dispo !== undefined && opt.dispo <= 0}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(opt);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 border-b border-gray-100 px-3 py-2 text-left text-xs hover:bg-surface disabled:opacity-45 last:border-0"
              >
                {opt.img && (
                  <img src={opt.img} alt="" className="h-8 w-8 shrink-0 rounded border object-cover" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-ink">{opt.label}</div>
                  {opt.sub && <div className="truncate text-[11px] text-gray-500">{opt.sub}</div>}
                </div>
                {opt.dispo !== undefined && (
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${opt.dispo > 0 ? 'bg-green-100 text-green-800' : 'bg-red-50 text-brand'}`}>
                    {opt.dispo} dispo
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

interface CommandeLigneStockRow {
  id: string;
  commande_id: string;
  taille: string;
  couleur: string;
  quantite: number;
  expedie: boolean;
  type_ligne: string;
  statut_ligne: StatutLigne;
  produit_fini_id: string | null;
  reservation_id?: string | null;
  qte_reservee: number;
  qte_manquante: number;
  modeles?: { nom: string } | null;
  commandes?: {
    id: string;
    reference: string;
    date_livraison: string | null;
    clients?: { nom: string; telephone?: string | null; telephone_secours?: string | null } | null;
  } | null;
}

interface ReservationItemDraft {
  key: string;
  produitFiniId: string;
  article: string;
  couleur: string;
  taille: string;
  quantite: string;
  remarque: string;
}

function createEmptyResItem(): ReservationItemDraft {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    produitFiniId: '',
    article: '',
    couleur: '',
    taille: '',
    quantite: '1',
    remarque: '',
  };
}

export function ReservationsStockPanel({
  dateFilter,
  embedded = false,
}: {
  dateFilter?: string;
  embedded?: boolean;
}) {
  const { hasAnyRole } = useAuth();
  const canConfirmStock = hasAnyRole(['responsable_stock', 'ordo', 'responsable']);
  const qc = useQueryClient();
  const toast = useToast();

  const [subTab, setSubTab] = useState<'verif' | 'reservations' | 'manques'>(() =>
    canConfirmStock ? 'verif' : 'reservations',
  );
  const [openCmdId, setOpenCmdId] = useState<string | null>(null);
  const [verifSearch, setVerifSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [search, setSearch] = useState('');
  const [statutFilter, setStatutFilter] = useState<'all' | StatutReservation>('all');
  const [partialLineId, setPartialLineId] = useState<string | null>(null);
  const [partialDispo, setPartialDispo] = useState('');
  const [sendPersoBusyId, setSendPersoBusyId] = useState<string | null>(null);
  const [openMenuLineId, setOpenMenuLineId] = useState<string | null>(null);

  async function sendReservedToPerso(
    ln: {
      id: string;
      commande_id: string;
      taille: string;
      couleur: string;
      quantite: number;
      qte_reservee: number;
      modeles?: { nom: string } | null;
      commandes?: { reference?: string; clients?: { nom?: string } | null } | null;
    },
    target: 'broderie' | 'dtf',
  ) {
    const qte = ln.qte_reservee > 0 ? ln.qte_reservee : ln.quantite;
    const art = ln.modeles?.nom ?? 'Article';
    const cmdRef = ln.commandes?.reference ?? '';
    const clientNom = ln.commandes?.clients?.nom ?? '';
    if (!window.confirm(`Envoyer ${qte} pcs de « ${art} » (${ln.couleur || '—'} · T.${ln.taille || '—'}) depuis le Stock vers ${target === 'broderie' ? 'Broderie' : 'DTF'} ?`)) {
      return;
    }
    setSendPersoBusyId(`${ln.id}-${target}`);
    try {
      const targetRole = target === 'broderie' ? 'responsable_broderie' : 'responsable_impression';
      // Récupérer urgence & date de livraison de la commande pour le tri P2 (urgent puis livraison proche)
      let cmdUrgent = false;
      let cmdDateLivraison: string | null = null;
      if (ln.commande_id) {
        const { data: cmdMeta } = await supabase
          .from('commandes')
          .select('est_urgent, date_livraison')
          .eq('id', ln.commande_id)
          .maybeSingle();
        cmdUrgent = Boolean(cmdMeta?.est_urgent);
        cmdDateLivraison = (cmdMeta?.date_livraison as string | null) ?? null;
      }
      const { data: newT, error: tErr } = await supabase
        .from('taches_jour')
        .insert({
          date: todayDateStr(),
          role_cible: targetRole,
          commande_id: ln.commande_id,
          modele: art,
          titre: clientNom ? `${art} – ${clientNom}` : art,
          instructions: `Circuit Stock (pièces réservées) : ${qte} pcs ${art} ${ln.couleur} T.${ln.taille}`,
          priorite: cmdUrgent ? 'haute' : 'normale',
          statut: 'a_faire',
          origine: 'automatique',
          origine_note: `Circuit Stock → ${target === 'broderie' ? 'Broderie' : 'DTF'}`,
          type_travail: 'fabrication',
          circuit_perso: 'stock',
          etat_perso: 'pret_a_demarrer',
        })
        .select('id')
        .single();
      if (tErr) throw tErr;
      if (newT?.id) {
        const { error: dErr } = await supabase.from('tache_details').insert({
          tache_id: newT.id,
          tissu_couleur: ln.couleur || '',
          tailles: [{ taille: `${ln.taille || 'U'}${ln.couleur ? ` (${ln.couleur})` : ''}`, quantite: qte }],
          quantite_prevue: qte,
          extras: {
            commande_ref: cmdRef,
            commande_ligne_id: ln.id,
            client_nom: clientNom,
            produit_fini: '1',
            broderie_provenance: 'stock',
            dtf_support: 'produit_fini',
            type_marquage: target === 'broderie' ? 'Broderie' : 'DTF',
            ...(cmdDateLivraison ? { date_livraison: cmdDateLivraison } : {}),
          },
        });
        if (dErr) throw dErr;
      }
      try {
        await supabase.rpc('notifier_roles_app', {
          p_roles: [targetRole],
          p_type: 'ordre_stock_perso',
          p_titre: `📦 Ordre Stock → ${target === 'broderie' ? 'Broderie' : 'Impression DTF'} (${cmdRef || art})`,
          p_corps: `${art}${ln.couleur ? ` · ${ln.couleur}` : ''}${ln.taille ? ` · T.${ln.taille}` : ''} — ${qte} pcs envoyées par Responsable Stock.`,
          p_lien: target === 'broderie' ? '/etape/broderie' : '/etape/impression',
        });
      } catch {
        // non bloquant
      }
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(`Stock réservé envoyé en ${target === 'broderie' ? 'Broderie' : 'DTF'} (${qte} pcs) ✔`, 'ok');
    } catch (e) {
      const msg =
        e instanceof Error
          ? e.message
          : typeof e === 'object' && e !== null && 'message' in e && typeof (e as { message?: unknown }).message === 'string'
            ? (e as { message: string }).message
            : 'Erreur envoi personnalisation';
      toast(msg, 'err');
    } finally {
      setSendPersoBusyId(null);
    }
  }

  const [editRuptureLineId, setEditRuptureLineId] = useState<string | null>(null);
  const [ruptureAction, setRuptureAction] = useState<'resolu_production' | 'resolu_fournisseur' | 'resolu_stock' | 'partiel' | 'remettre_a_verifier'>('resolu_production');
  const [ruptureQteDispo, setRuptureQteDispo] = useState('');
  const [ruptureNote, setRuptureNote] = useState('');
  const [commandeId, setCommandeId] = useState('');
  const [commandeSearch, setCommandeSearch] = useState('');
  const [commandeDropdownOpen, setCommandeDropdownOpen] = useState(false);
  const [resItems, setResItems] = useState<ReservationItemDraft[]>(() => [createEmptyResItem()]);

  // Transfert / réaffectation d'une réservation vers une autre commande
  const [transferResId, setTransferResId] = useState<string | null>(null);
  const [transferTargetCmdId, setTransferTargetCmdId] = useState('');
  const [transferNote, setTransferNote] = useState('');

  // Alerte fournisseur / achat (Responsable Stock -> Ordo & Manager)
  const [showSupplierAlert, setShowSupplierAlert] = useState(false);
  const [supArticle, setSupArticle] = useState('');
  const [supCouleur, setSupCouleur] = useState('');
  const [supTaille, setSupTaille] = useState('');
  const [supQte, setSupQte] = useState('');
  const [supCmdRef, setSupCmdRef] = useState('');
  const [supNote, setSupNote] = useState('');
  const [manquesSearch, setManquesSearch] = useState('');
  const [manquesSourceFilter, setManquesSourceFilter] = useState<'all' | 'stock' | 'commandes'>('all');
  const [manquesSort, setManquesSort] = useState<'qty' | 'orders' | 'alpha'>('qty');
  const [manquesUrgentOnly, setManquesUrgentOnly] = useState(false);
  const [openManqueKeys, setOpenManqueKeys] = useState<Record<string, boolean>>({});
  const [expandedCmdKeys, setExpandedCmdKeys] = useState<Record<string, boolean>>({});

  const { data: activeLignes = [] } = useQuery({
    queryKey: ['commande_lignes', 'verification_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commande_lignes')
        .select('id, commande_id, taille, couleur, quantite, expedie, type_ligne, statut_ligne, produit_fini_id, reservation_id, qte_reservee, qte_manquante, modeles(nom), commandes(id, reference, date_livraison, clients(nom, telephone, telephone_secours))')
        .eq('expedie', false)
        .eq('type_ligne', 'standard')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return [] as CommandeLigneStockRow[];
      return (data ?? []) as unknown as CommandeLigneStockRow[];
    },
  });

  const { data: reservations = [], isLoading } = useQuery({
    queryKey: ['reservations_stock', dateFilter ?? 'all'],
    queryFn: async () => {
      let q = supabase
        .from('reservations_stock')
        .select('*, commandes(reference, clients(nom, telephone, telephone_secours))')
        .order('created_at', { ascending: false });
      if (dateFilter) q = q.eq('date_reservation', dateFilter);
      const { data, error } = await q.limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as ReservationStock[];
    },
  });

  const { data: produitsFinis = [] } = useQuery({
    queryKey: ['produits_finis_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('produits_finis_stock')
        .select('*')
        .order('article')
        .order('couleur')
        .order('taille');
      if (error) throw error;
      return (data ?? []) as ProduitFiniStock[];
    },
  });

  const { data: catalogue = [] } = useCatalogueProduits();

  const { data: commandes = [] } = useQuery({
    queryKey: ['commandes', 'mini'],
    queryFn: async () => {
      const { data } = await supabase
        .from('commandes')
        .select('id, reference, clients(nom, telephone, telephone_secours)')
        .order('created_at', { ascending: false })
        .limit(300);
      return (data ?? []) as unknown as {
        id: string;
        reference: string;
        clients?: { nom: string; telephone?: string | null; telephone_secours?: string | null } | null;
      }[];
    },
  });

  const filteredCommandesPicker = useMemo(() => {
    const q = commandeSearch.trim();
    if (!q) return commandes.slice(0, 30);
    return commandes
      .filter((c) =>
        matchesOrderSearch(q, [
          c.reference,
          c.clients?.nom,
          c.clients?.telephone,
          c.clients?.telephone_secours,
        ]),
      )
      .slice(0, 30);
  }, [commandes, commandeSearch]);

  const selectedCommandeObj = useMemo(
    () => (commandeId ? commandes.find((c) => c.id === commandeId) ?? null : null),
    [commandes, commandeId],
  );

  function updateResItem(idx: number, patch: Partial<ReservationItemDraft>) {
    setResItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }

  const produitOptions = useMemo<SearchOption[]>(() => {
    const pfOpts: SearchOption[] = produitsFinis.map((p) => ({
      id: `pf-${p.id}`,
      label: p.article,
      sub: [p.couleur, p.taille ? `T.${p.taille}` : '', p.emplacement ? `📍 ${p.emplacement}` : 'Stock produits finis'].filter(Boolean).join(' · '),
      pfId: p.id,
      couleur: p.couleur,
      taille: p.taille,
      dispo: p.quantite_dispo,
    }));
    const catOpts: SearchOption[] = catalogue.flatMap((c) => {
      const colors = Array.isArray(c.couleurs) && c.couleurs.length > 0 ? c.couleurs : [null];
      return colors.map((col) => ({
        id: `cat-${c.id}-${col ?? 'default'}`,
        label: c.titre,
        sub: [
          col ? `🎨 ${col}` : '',
          c.collection ? `Catalogue Tenue Pro · ${c.collection}` : 'Catalogue Tenue Pro',
        ].filter(Boolean).join(' · '),
        img: ((col && c.couleurs_images?.[col]) || c.image_url) || undefined,
        couleur: col ?? undefined,
      }));
    });
    return [...pfOpts, ...catOpts];
  }, [produitsFinis, catalogue]);

  const couleurOptions = useMemo<SearchOption[]>(() => {
    const set = new Set<string>([
      ...COULEURS_TENUE_PRO,
      ...produitsFinis.map((p) => p.couleur.trim()).filter(Boolean),
    ]);
    return [...set].map((c) => ({ id: `col-${c}`, label: c }));
  }, [produitsFinis]);

  const tailleOptions = useMemo<SearchOption[]>(() => {
    const set = new Set<string>([
      ...TAILLES_TENUE_PRO,
      ...produitsFinis.map((p) => p.taille.trim()).filter(Boolean),
    ]);
    return [...set].map((t) => ({ id: `t-${t}`, label: t }));
  }, [produitsFinis]);

  function findPfForLine(ln: CommandeLigneStockRow): ProduitFiniStock | undefined {
    const a = (ln.modeles?.nom ?? '').trim().toLowerCase();
    const c = ln.couleur.trim().toLowerCase();
    const t = ln.taille.trim().toLowerCase();
    return (
      produitsFinis.find(
        (p) =>
          p.article.trim().toLowerCase() === a &&
          (!c || p.couleur.trim().toLowerCase() === c) &&
          (!t || p.taille.trim().toLowerCase() === t),
      ) ??
      produitsFinis.find(
        (p) =>
          (p.article.trim().toLowerCase().includes(a) || a.includes(p.article.trim().toLowerCase())) &&
          (!c || p.couleur.trim().toLowerCase() === c) &&
          (!t || p.taille.trim().toLowerCase() === t),
      )
    );
  }

  async function sendManqueVersOrdo(ln: CommandeLigneStockRow, qteManquante: number, qteReservee: number) {
    const nomArticle = ln.modeles?.nom ?? 'Article';
    const refCmd = ln.commandes?.reference ?? '';
    const clientNom = ln.commandes?.clients?.nom ?? '';

    const { error } = await supabase.from('demandes_manque_ordo').insert({
      commande_id: ln.commande_id,
      commande_ligne_id: ln.id,
      commande_ref: refCmd,
      client_nom: clientNom,
      article: nomArticle,
      couleur: ln.couleur ?? '',
      taille: ln.taille ?? '',
      qte_commandee: ln.quantite,
      qte_reservee: qteReservee,
      qte_manquante: qteManquante,
      statut: 'en_attente',
    });
    if (error) throw new Error(error.message);
  }

  const confirmerLigneStock = useMutation({
    mutationFn: async ({
      ln,
      mode,
      qteDispoSaisie,
    }: {
      ln: CommandeLigneStockRow;
      mode: 'existe' | 'partiel' | 'rupture';
      qteDispoSaisie?: number;
    }) => {
      const pf = findPfForLine(ln);
      const nomArticle = ln.modeles?.nom ?? 'Article';

      if (mode === 'existe') {
        const usePfId = pf && pf.quantite_dispo >= ln.quantite ? pf.id : null;
        const { data: resRow, error: resErr } = await supabase
          .from('reservations_stock')
          .insert({
            commande_id: ln.commande_id,
            produit_fini_id: usePfId,
            article: pf?.article ?? nomArticle,
            couleur: ln.couleur || pf?.couleur || '',
            taille: ln.taille || pf?.taille || '',
            quantite: ln.quantite,
            statut: 'reservee',
            remarque: `Confirmé en stock · ${ln.commandes?.reference ?? ''}`.trim(),
            date_reservation: dateFilter || todayDateStr(),
          })
          .select('id')
          .single();
        if (resErr) throw new Error(resErr.message);

        const { error: upErr } = await supabase
          .from('commande_lignes')
          .update({
            type_ligne: 'standard',
            statut_ligne: 'reserve',
            produit_fini_id: usePfId,
            reservation_id: resRow.id,
            qte_reservee: ln.quantite,
            qte_manquante: 0,
          })
          .eq('id', ln.id);
        if (upErr) throw new Error(upErr.message);
        return { mode, qteRes: ln.quantite, qteManq: 0, autoDeduit: Boolean(usePfId) };
      }

      if (mode === 'partiel') {
        const qRes = Math.max(1, Math.min(ln.quantite - 1, qteDispoSaisie ?? 0));
        const qManq = Math.max(1, ln.quantite - qRes);
        const usePfId = pf && pf.quantite_dispo >= qRes ? pf.id : null;

        const { data: resRow, error: resErr } = await supabase
          .from('reservations_stock')
          .insert({
            commande_id: ln.commande_id,
            produit_fini_id: usePfId,
            article: pf?.article ?? nomArticle,
            couleur: ln.couleur || pf?.couleur || '',
            taille: ln.taille || pf?.taille || '',
            quantite: qRes,
            statut: 'reservee',
            remarque: `Réservation partielle (${qRes}/${ln.quantite}, manque ${qManq} pcs) · ${ln.commandes?.reference ?? ''}`.trim(),
            date_reservation: dateFilter || todayDateStr(),
          })
          .select('id')
          .single();
        if (resErr) throw new Error(resErr.message);

        const { error: upErr } = await supabase
          .from('commande_lignes')
          .update({
            type_ligne: 'standard',
            statut_ligne: 'en_rupture',
            produit_fini_id: usePfId,
            reservation_id: resRow.id,
            qte_reservee: qRes,
            qte_manquante: qManq,
          })
          .eq('id', ln.id);
        if (upErr) throw new Error(upErr.message);

        await sendManqueVersOrdo(ln, qManq, qRes);
        return { mode, qteRes: qRes, qteManq: qManq, autoDeduit: Boolean(usePfId) };
      }

      // mode === 'rupture' (0 disponible)
      const { error: upErr } = await supabase
        .from('commande_lignes')
        .update({
          type_ligne: 'standard',
          statut_ligne: 'en_rupture',
          qte_reservee: 0,
          qte_manquante: ln.quantite,
        })
        .eq('id', ln.id);
      if (upErr) throw new Error(upErr.message);

      await sendManqueVersOrdo(ln, ln.quantite, 0);
      return { mode, qteRes: 0, qteManq: ln.quantite, autoDeduit: false };
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['commande_lignes'] });
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['demandes_manque_ordo'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      setPartialLineId(null);
      setPartialDispo('');
      if (res.mode === 'existe') {
        toast(
          res.autoDeduit
            ? `✔ ${res.qteRes} pcs réservée(s) et déduite(s) du stock fini`
            : `✔ ${res.qteRes} pcs confirmée(s) et réservée(s)`,
          'ok',
        );
      } else if (res.mode === 'partiel') {
        toast(`⚡ ${res.qteRes} pcs réservée(s) · Manque de ${res.qteManq} pcs envoyé au service Ordo ✔`, 'ok');
      } else {
        toast(`⚠ Rupture confirmée (${res.qteManq} pcs) → Manque envoyé au service Ordo ✔`, 'ok');
      }
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // Permet au Responsable Stock de modifier l'état d'une rupture après l'avoir notée (pièces reçues de production, fournisseur, stock, ou maj partielle)
  const modifierEtatRupture = useMutation({
    mutationFn: async ({
      ln,
      action,
      qteDispo,
      note,
    }: {
      ln: CommandeLigneStockRow;
      action: 'resolu_production' | 'resolu_fournisseur' | 'resolu_stock' | 'partiel' | 'remettre_a_verifier';
      qteDispo?: number;
      note: string;
    }) => {
      const cleanNote = note.trim();
      const artNom = ln.modeles?.nom ?? 'Article';

      if (action === 'resolu_production' || action === 'resolu_fournisseur' || action === 'resolu_stock') {
        const sourceLbl =
          action === 'resolu_production'
            ? 'Reçu de production'
            : action === 'resolu_fournisseur'
              ? 'Reçu du fournisseur'
              : 'Disponible en stock';
        const { error: upErr } = await supabase
          .from('commande_lignes')
          .update({
            statut_ligne: 'reserve',
            qte_reservee: ln.quantite,
            qte_manquante: 0,
          })
          .eq('id', ln.id);
        if (upErr) throw new Error(upErr.message);

        await supabase
          .from('demandes_manque_ordo')
          .update({
            statut: action,
            qte_reservee: ln.quantite,
            decision_note: [sourceLbl, cleanNote].filter(Boolean).join(' — '),
            decided_at: new Date().toISOString(),
          })
          .eq('commande_ligne_id', ln.id);

        await recordLastUpdate(
          ln.commande_id,
          null,
          `Stock : rupture résolue (${sourceLbl}) pour ${artNom}${ln.taille ? ` T.${ln.taille}` : ''} (${ln.quantite} pcs)${cleanNote ? ` · ${cleanNote}` : ''}`,
        );
        return `✔ Rupture résolue (${sourceLbl}) pour « ${artNom} »`;
      }

      if (action === 'partiel') {
        const qRes = Math.max(0, Math.min(ln.quantite - 1, qteDispo ?? 0));
        const qManq = Math.max(1, ln.quantite - qRes);
        const { error: upErr } = await supabase
          .from('commande_lignes')
          .update({
            statut_ligne: 'en_rupture',
            qte_reservee: qRes,
            qte_manquante: qManq,
          })
          .eq('id', ln.id);
        if (upErr) throw new Error(upErr.message);

        await supabase
          .from('demandes_manque_ordo')
          .update({
            qte_reservee: qRes,
            qte_manquante: qManq,
            decision_note: cleanNote || `Maj Stock : ${qRes} pcs dispo, reste ${qManq} manquantes`,
          })
          .eq('commande_ligne_id', ln.id)
          .eq('statut', 'en_attente');

        await recordLastUpdate(
          ln.commande_id,
          null,
          `Stock : rupture mise à jour (${qRes} dispo, manque ${qManq} pcs) pour ${artNom}${cleanNote ? ` · ${cleanNote}` : ''}`,
        );
        return `⚡ État mis à jour : ${qRes} réservé(s), manque ${qManq} pcs`;
      }

      // action === 'remettre_a_verifier'
      const { error: upErr } = await supabase
        .from('commande_lignes')
        .update({
          statut_ligne: 'a_reserver',
          qte_reservee: 0,
          qte_manquante: 0,
        })
        .eq('id', ln.id);
      if (upErr) throw new Error(upErr.message);

      await supabase
        .from('demandes_manque_ordo')
        .update({
          statut: 'resolu_autre',
          decision_note: cleanNote || 'Remis à vérifier par Responsable Stock',
          decided_at: new Date().toISOString(),
        })
        .eq('commande_ligne_id', ln.id)
        .eq('statut', 'en_attente');

      return `↩ Ligne « ${artNom} » remise à vérifier`;
    },
    onSuccess: (msg) => {
      qc.invalidateQueries({ queryKey: ['commande_lignes'] });
      qc.invalidateQueries({ queryKey: ['demandes_manque_ordo'] });
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      setEditRuptureLineId(null);
      setRuptureNote('');
      toast(msg, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const lignesByCommande = useMemo(() => {
    const map = new Map<string, CommandeLigneStockRow[]>();
    for (const ln of activeLignes) {
      if (ln.type_ligne !== 'standard') continue;
      const arr = map.get(ln.commande_id) ?? [];
      arr.push(ln);
      map.set(ln.commande_id, arr);
    }
    return [...map.values()];
  }, [activeLignes]);

  const filtered = useMemo(() => {
    const q = search.trim();
    return reservations.filter((r) => {
      if (statutFilter !== 'all' && r.statut !== statutFilter) return false;
      if (!q) return true;
      return matchesOrderSearch(q, [
        r.commandes?.reference,
        r.commandes?.clients?.nom,
        r.commandes?.clients?.telephone,
        r.commandes?.clients?.telephone_secours,
        r.article,
        r.couleur,
        r.taille,
        r.remarque,
      ]);
    });
  }, [reservations, search, statutFilter]);

  const addReservation = useMutation({
    mutationFn: async () => {
      const valid = resItems.filter((it) => it.article.trim());
      if (valid.length === 0) throw new Error('Ajoutez au moins un article à réserver');
      const groupeId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : null;
      const rowsToInsert = valid.map((it) => {
        const qty = Math.max(1, parseInt(it.quantite, 10) || 1);
        return {
          groupe_id: groupeId,
          commande_id: commandeId || null,
          produit_fini_id: it.produitFiniId || null,
          article: it.article.trim(),
          couleur: it.couleur.trim(),
          taille: it.taille.trim(),
          quantite: qty,
          remarque: it.remarque.trim(),
          statut: 'reservee' as const,
          confirmation_stock: 'en_attente' as const,
          date_reservation: dateFilter || todayDateStr(),
        };
      });
      const { error } = await supabase.from('reservations_stock').insert(rowsToInsert);
      if (error) throw new Error(error.message);
      return valid.length;
    },
    onSuccess: (cnt) => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast(`${cnt} article(s) ajouté(s) en attente de confirmation par le Responsable Stock ✔`, 'ok');
      setResItems([createEmptyResItem()]);
      setCommandeId('');
      setCommandeSearch('');
      setCommandeDropdownOpen(false);
      setShowAdd(false);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const confirmReservationArticle = useMutation({
    mutationFn: async ({ r, decision }: { r: ReservationStock; decision: 'existe' | 'rupture' }) => {
      if (decision === 'existe') {
        const pf = r.produit_fini_id
          ? produitsFinis.find((p) => p.id === r.produit_fini_id)
          : produitsFinis.find(
              (p) =>
                p.article.trim().toLowerCase() === r.article.trim().toLowerCase() &&
                (!r.couleur || p.couleur.trim().toLowerCase() === r.couleur.trim().toLowerCase()) &&
                (!r.taille || p.taille.trim().toLowerCase() === r.taille.trim().toLowerCase()),
            );
        if (pf && r.quantite > pf.quantite_dispo) {
          throw new Error(`Stock insuffisant pour « ${r.article} » : ${pf.quantite_dispo} disponible(s), ${r.quantite} demandé(s)`);
        }
        const { error } = await supabase
          .from('reservations_stock')
          .update({
            confirmation_stock: 'existe',
            statut: 'reservee',
            ...(pf && !r.produit_fini_id ? { produit_fini_id: pf.id } : {}),
          })
          .eq('id', r.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase
          .from('reservations_stock')
          .update({
            confirmation_stock: 'rupture',
            statut: 'annulee',
          })
          .eq('id', r.id);
        if (error) throw new Error(error.message);
      }
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast(
        vars.decision === 'existe'
          ? `✔ « ${vars.r.article} » confirmé en stock (réservé & déduit)`
          : `⚠ « ${vars.r.article} » marqué N'existe pas / Rupture`,
        vars.decision === 'existe' ? 'ok' : 'info',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateStatut = useMutation({
    mutationFn: async ({ id, statut }: { id: string; statut: StatutReservation }) => {
      const { error } = await supabase.from('reservations_stock').update({ statut }).eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast(vars.statut === 'annulee' ? 'Réservation annulée (stock restitué si lié) ✔' : 'Statut mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const removeReservation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('reservations_stock').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      toast('Réservation supprimée', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const reaffecterRes = useMutation({
    mutationFn: async ({ resId, targetCmdId, note }: { resId: string; targetCmdId: string | null; note?: string }) => {
      const { error } = await supabase.rpc('reaffecter_reservation_stock', {
        p_reservation_id: resId,
        p_nouvelle_commande_id: targetCmdId,
        p_note: note?.trim() ?? '',
      });
      if (error) throw new Error(error.message);
      return targetCmdId;
    },
    onSuccess: (targetCmdId) => {
      qc.invalidateQueries({ queryKey: ['reservations_stock'] });
      qc.invalidateQueries({ queryKey: ['commande_lignes'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['stock_dashboard_kpis'] });
      setTransferResId(null);
      setTransferTargetCmdId('');
      setTransferNote('');
      toast(
        targetCmdId
          ? 'Réservation transférée vers la nouvelle commande ✔'
          : 'Réservation retirée et stock restitué ✔',
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const sendSupplierAlert = useMutation({
    mutationFn: async (override?: { article: string; qte?: number | null; cmdRef?: string | null; note?: string }) => {
      const manualFull = [
        supArticle.trim(),
        supCouleur.trim() ? `· ${supCouleur.trim()}` : '',
        supTaille.trim() ? `· T.${supTaille.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      const art = (override?.article ?? manualFull).trim();
      if (!art) throw new Error("Indiquez l'article (ex: PML) à commander chez le fournisseur");
      const qty =
        override !== undefined
          ? override.qte ?? null
          : supQte.trim()
            ? Math.max(1, parseInt(supQte, 10) || 0)
            : null;
      const cmdRef = (override?.cmdRef ?? supCmdRef).trim() || null;
      const note = (override?.note ?? supNote).trim();
      const { error } = await supabase.rpc('envoyer_alerte_fournisseur', {
        p_article: art,
        p_quantite: qty,
        p_commande_ref: cmdRef,
        p_note: note,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast('Alerte appel fournisseur envoyée à Ordo & Manager ✔', 'ok');
      if (!vars) {
        setSupArticle('');
        setSupCouleur('');
        setSupTaille('');
        setSupQte('');
        setSupCmdRef('');
        setSupNote('');
        setShowSupplierAlert(false);
      }
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  function openSupplierAlertFor(articleNom: string, qte?: number, cmdRef?: string) {
    setSupArticle(articleNom);
    setSupQte(qte && qte > 0 ? String(qte) : '');
    setSupCmdRef(cmdRef ?? '');
    setSupNote("Appeler fournisseur pour achat — si pas de réponse, prévoir l'envoi en production");
    setShowSupplierAlert(true);
    setSubTab('manques');
  }

  // Détection automatique des articles en manque / rupture (Stock produits finis + Commandes)
  const missingArticles = useMemo(() => {
    interface MissingEntry {
      key: string;
      article: string;
      couleur: string;
      taille: string;
      qteDemandee: number;
      stockDispo: number;
      qteManquante: number;
      hasStockIssue: boolean;
      hasCommandeIssue: boolean;
      sources: Set<string>;
      commandes: Set<string>;
    }
    const map = new Map<string, MissingEntry>();
    const norm = (s: string) => s.trim().toLowerCase();

    const addMissing = (
      article: string,
      couleur: string,
      taille: string,
      demandee: number,
      dispo: number,
      manquante: number,
      source: string,
      kind: 'stock' | 'commande',
      cmdLabel?: string,
    ) => {
      if (manquante <= 0) return;
      const k = `${norm(article)}|${norm(couleur)}|${norm(taille)}`;
      const cur = map.get(k);
      if (cur) {
        cur.qteDemandee += demandee;
        cur.stockDispo = dispo;
        if (kind === 'commande') {
          cur.qteManquante += manquante;
          cur.hasCommandeIssue = true;
        } else {
          cur.hasStockIssue = true;
        }
        cur.sources.add(source);
        if (cmdLabel) cur.commandes.add(cmdLabel);
      } else {
        map.set(k, {
          key: k,
          article: article.trim(),
          couleur: couleur.trim(),
          taille: taille.trim(),
          qteDemandee: demandee,
          stockDispo: dispo,
          qteManquante: manquante,
          hasStockIssue: kind === 'stock',
          hasCommandeIssue: kind === 'commande',
          sources: new Set([source]),
          commandes: new Set(cmdLabel ? [cmdLabel] : []),
        });
      }
    };

    // 1. Lignes de commandes actives en rupture confirmée ou avec stock fini insuffisant
    for (const ln of activeLignes) {
      if (ln.statut_ligne === 'reserve' || ln.statut_ligne === 'disponible' || ln.statut_ligne === 'livre') continue;
      const artNom = ln.modeles?.nom ?? 'Article';
      const pf = findPfForLine(ln);
      const dispo = pf?.quantite_dispo ?? 0;
      const cmdLabel = ln.commandes?.reference
        ? `${ln.commandes.reference}${ln.commandes.clients?.nom ? ` (${ln.commandes.clients.nom})` : ''}`
        : undefined;

      if (ln.statut_ligne === 'en_rupture' || ln.statut_ligne === 'reassort_en_cours' || ln.qte_manquante > 0) {
        const manq = ln.qte_manquante > 0 ? ln.qte_manquante : ln.quantite;
        addMissing(artNom, ln.couleur, ln.taille, ln.quantite, dispo, manq, 'Rupture commande', 'commande', cmdLabel);
      } else if (ln.type_ligne === 'standard' && dispo < ln.quantite) {
        addMissing(artNom, ln.couleur, ln.taille, ln.quantite, dispo, ln.quantite - dispo, 'Stock insuffisant', 'commande', cmdLabel);
      }
    }

    // 2. Réservations produit existant marquées en rupture
    for (const r of reservations) {
      if (r.confirmation_stock !== 'rupture') continue;
      const pf = r.produit_fini_id ? produitsFinis.find((p) => p.id === r.produit_fini_id) : undefined;
      const cmdLabel = r.commandes?.reference
        ? `${r.commandes.reference}${r.commandes.clients?.nom ? ` (${r.commandes.clients.nom})` : ''}`
        : undefined;
      addMissing(r.article, r.couleur, r.taille, r.quantite, pf?.quantite_dispo ?? 0, r.quantite, 'Réservation en rupture', 'commande', cmdLabel);
    }

    // 3. Produits finis en stock à 0 (rupture stock) ou sous le seuil d'alerte (indépendant des commandes)
    for (const p of produitsFinis) {
      const isZero = p.quantite_dispo <= 0;
      const isLow = p.quantite_dispo <= p.seuil_alerte;
      if (!isZero && !isLow) continue;
      const k = `${norm(p.article)}|${norm(p.couleur)}|${norm(p.taille)}`;
      const srcLabel = isZero ? 'Rupture stock (0)' : 'Stock bas (seuil)';
      const existing = map.get(k);
      if (existing) {
        existing.hasStockIssue = true;
        existing.sources.add(srcLabel);
      } else {
        const manq = Math.max(1, p.seuil_alerte - p.quantite_dispo);
        addMissing(p.article, p.couleur, p.taille, p.seuil_alerte, p.quantite_dispo, manq, srcLabel, 'stock');
      }
    }

    return [...map.values()].sort((a, b) => b.qteManquante - a.qteManquante);
  }, [activeLignes, reservations, produitsFinis]);

  // Regroupement par Article -> Couleur -> Tailles manquantes (vue claire par article, pas uniquement par commande)
  const missingByArticle = useMemo(() => {
    const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', '2XL', 'XXL', '3XL', '4XL', '5XL', 'T1', 'T2', 'T3', 'STANDARD'];
    const sizeRank = (t: string) => {
      const idx = SIZE_ORDER.indexOf(t.trim().toUpperCase());
      return idx === -1 ? 999 : idx;
    };
    const q = manquesSearch.trim().toLowerCase();

    const filtered = missingArticles.filter((m) => {
      if (manquesSourceFilter === 'stock' && !m.hasStockIssue) return false;
      if (manquesSourceFilter === 'commandes' && !m.hasCommandeIssue) return false;
      if (!q) return true;
      return `${m.article} ${m.couleur} ${m.taille} ${[...m.commandes].join(' ')}`.toLowerCase().includes(q);
    });

    interface ColorGroup {
      couleur: string;
      totalManque: number;
      tailles: typeof missingArticles;
    }
    interface ArticleGroup {
      key: string;
      article: string;
      totalManque: number;
      totalVariants: number;
      hasStockIssue: boolean;
      hasCommandeIssue: boolean;
      couleurs: ColorGroup[];
      commandes: string[];
    }

    const artMap = new Map<string, { article: string; items: typeof missingArticles }>();
    for (const m of filtered) {
      const ak = m.article.trim().toLowerCase();
      const cur = artMap.get(ak);
      if (cur) cur.items.push(m);
      else artMap.set(ak, { article: m.article, items: [m] });
    }

    const groups: ArticleGroup[] = [];
    for (const [ak, { article, items }] of artMap.entries()) {
      const colMap = new Map<string, { couleur: string; tailles: typeof missingArticles }>();
      const cmds = new Set<string>();
      let hasStockIssue = false;
      let hasCommandeIssue = false;

      for (const it of items) {
        if (it.hasStockIssue) hasStockIssue = true;
        if (it.hasCommandeIssue) hasCommandeIssue = true;
        for (const c of it.commandes) cmds.add(c);
        const ck = (it.couleur || 'Standard').trim().toLowerCase();
        const ccur = colMap.get(ck);
        if (ccur) ccur.tailles.push(it);
        else colMap.set(ck, { couleur: it.couleur || 'Standard', tailles: [it] });
      }

      const couleurs: ColorGroup[] = [...colMap.values()]
        .map((c) => ({
          couleur: c.couleur,
          totalManque: c.tailles.reduce((s, x) => s + x.qteManquante, 0),
          tailles: [...c.tailles].sort(
            (a, b) => sizeRank(a.taille) - sizeRank(b.taille) || a.taille.localeCompare(b.taille),
          ),
        }))
        .sort((a, b) => b.totalManque - a.totalManque || a.couleur.localeCompare(b.couleur));

      groups.push({
        key: ak,
        article,
        totalManque: items.reduce((s, x) => s + x.qteManquante, 0),
        totalVariants: items.length,
        hasStockIssue,
        hasCommandeIssue,
        couleurs,
        commandes: [...cmds],
      });
    }

    return groups.sort((a, b) => b.totalManque - a.totalManque || a.article.localeCompare(b.article));
  }, [missingArticles, manquesSourceFilter, manquesSearch]);

  const totalMissingPcs = useMemo(
    () => missingArticles.reduce((s, m) => s + m.qteManquante, 0),
    [missingArticles],
  );

  const filteredLignesByCmd = useMemo(() => {
    const q = verifSearch.trim();
    if (!q) return lignesByCommande;
    return lignesByCommande.filter((lines) => {
      const f = lines[0];
      const arts = lines.map((l) => `${l.modeles?.nom ?? ''} ${l.couleur} ${l.taille}`).join(' ');
      return matchesOrderSearch(q, [
        f.commandes?.reference,
        f.commandes?.clients?.nom,
        f.commandes?.clients?.telephone,
        f.commandes?.clients?.telephone_secours,
        arts,
      ]);
    });
  }, [lignesByCommande, verifSearch]);

  return (
    <div className="flex flex-col gap-3.5">
      {/* Sous-onglets propres pour désencombrer la page */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSubTab('verif')}
          className={`min-h-[38px] rounded-full border px-3.5 text-xs font-bold transition ${
            subTab === 'verif'
              ? 'border-ink bg-ink text-white'
              : 'border-gray-200 bg-white text-ink hover:border-ink'
          }`}
        >
          📋 Commandes à vérifier ({lignesByCommande.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('reservations')}
          className={`min-h-[38px] rounded-full border px-3.5 text-xs font-bold transition ${
            subTab === 'reservations'
              ? 'border-ink bg-ink text-white'
              : 'border-gray-200 bg-white text-ink hover:border-ink'
          }`}
        >
          📦 Réservations ({reservations.length})
        </button>
        {canConfirmStock && (
          <button
            type="button"
            onClick={() => setSubTab('manques')}
            className={`min-h-[38px] rounded-full border px-3.5 text-xs font-bold transition ${
              subTab === 'manques'
                ? 'border-brand bg-brand text-white'
                : missingArticles.length > 0
                  ? 'border-brand/50 bg-red-50 text-brand hover:bg-brand hover:text-white'
                  : 'border-gray-200 bg-white text-ink hover:border-ink'
            }`}
          >
            🚨 Manques &amp; Fournisseur ({missingArticles.length})
          </button>
        )}
      </div>

      {/* ONGLET 3 : Détection automatique des articles en manque / rupture -> Alerte Fournisseur vers Ordo & Manager */}
      {canConfirmStock && subTab === 'manques' && (() => {
        const isUrgentGroup = (g: (typeof missingByArticle)[number]) =>
          g.totalManque >= 50 || g.commandes.length >= 3;
        const urgentGroups = missingByArticle.filter(isUrgentGroup);
        const urgentPcs = urgentGroups.reduce((s, g) => s + g.totalManque, 0);
        const uniqueImpactedCmds = new Set(missingByArticle.flatMap((g) => g.commandes)).size;
        const maxManque = Math.max(1, ...missingByArticle.map((g) => g.totalManque));
        const displayedGroups = [...(manquesUrgentOnly ? urgentGroups : missingByArticle)].sort((a, b) => {
          if (manquesSort === 'orders') return b.commandes.length - a.commandes.length || b.totalManque - a.totalManque;
          if (manquesSort === 'alpha') return a.article.localeCompare(b.article, 'fr');
          return b.totalManque - a.totalManque;
        });
        const anyExpanded = displayedGroups.some((g) => openManqueKeys[g.key]);

        return (
          <div className="flex flex-col gap-3">
            {/* Synthèse décisionnelle (3 KPIs clairs) */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 shadow-sm">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  Total à commander
                </div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="font-mono text-xl font-extrabold text-brand">{totalMissingPcs} pcs</span>
                  <span className="text-xs text-gray-500">
                    sur {missingByArticle.length} article{missingByArticle.length > 1 ? 's' : ''}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setManquesUrgentOnly((v) => !v)}
                className={`rounded-xl border px-3.5 py-2.5 text-left shadow-sm transition-colors ${
                  manquesUrgentOnly
                    ? 'border-brand bg-red-50 ring-1 ring-brand'
                    : 'border-gray-200 bg-white hover:border-red-300'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  <span>Prioritaires (≥50 pcs ou ≥3 cmd)</span>
                  <span className="text-[10px] font-bold text-brand">
                    {manquesUrgentOnly ? 'Filtre actif' : 'Filtrer'}
                  </span>
                </div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="font-mono text-xl font-extrabold text-ink">{urgentGroups.length}</span>
                  <span className="text-xs text-gray-500">
                    article{urgentGroups.length > 1 ? 's' : ''} · {urgentPcs} pcs ({totalMissingPcs > 0 ? Math.round((urgentPcs / totalMissingPcs) * 100) : 0}%)
                  </span>
                </div>
              </button>

              <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 shadow-sm">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  Commandes impactées
                </div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="font-mono text-xl font-extrabold text-ink">{uniqueImpactedCmds}</span>
                  <span className="text-xs text-gray-500">
                    {missingArticles.length} déclinaison{missingArticles.length > 1 ? 's' : ''}
                  </span>
                </div>
              </div>
            </div>

            <Card className="overflow-hidden border border-gray-200 p-0 shadow-sm">
              {/* Barre d'actions sobre */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-white px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="search"
                    placeholder="Rechercher un article, couleur, taille ou commande…"
                    value={manquesSearch}
                    onChange={(e) => setManquesSearch(e.target.value)}
                    className="!min-h-[34px] w-64 bg-surface/50 text-xs"
                  />
                  <div className="inline-flex overflow-hidden rounded-lg border border-gray-200 bg-surface/40 p-0.5 text-[11px] font-semibold">
                    {([
                      ['all', 'Tous'],
                      ['commandes', 'Commandes'],
                      ['stock', 'Stock bas'],
                    ] as const).map(([v, lbl]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setManquesSourceFilter(v)}
                        className={`rounded-md px-2.5 py-1 transition-colors ${
                          manquesSourceFilter === v
                            ? 'bg-ink text-white'
                            : 'text-gray-600 hover:text-ink'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <select
                    aria-label="Trier les manques"
                    value={manquesSort}
                    onChange={(e) => setManquesSort(e.target.value as 'qty' | 'orders' | 'alpha')}
                    className="h-[34px] rounded-lg border border-gray-200 bg-white px-2 text-[11px] font-semibold text-ink"
                  >
                    <option value="qty">Tri : Quantité ↓</option>
                    <option value="orders">Tri : Commandes ↓</option>
                    <option value="alpha">Tri : Nom A→Z</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {displayedGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (anyExpanded) {
                          setOpenManqueKeys({});
                        } else {
                          const next: Record<string, boolean> = {};
                          for (const g of displayedGroups) next[g.key] = true;
                          setOpenManqueKeys(next);
                        }
                      }}
                      className="min-h-[32px] rounded-md border border-gray-200 bg-white px-2.5 text-[11px] font-semibold text-gray-600 hover:border-gray-300 hover:text-ink"
                    >
                      {anyExpanded ? 'Tout replier' : 'Tout déplier'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowSupplierAlert((v) => !v)}
                    className="min-h-[32px] rounded-md border border-gray-200 bg-white px-2.5 text-[11px] font-semibold text-ink hover:border-brand hover:text-brand"
                  >
                    {showSupplierAlert ? 'Fermer formulaire' : '+ Hors commande'}
                  </button>
                  {missingArticles.length > 0 && (
                    <button
                      type="button"
                      disabled={sendSupplierAlert.isPending}
                      onClick={() => {
                        const summary = missingArticles
                          .map(
                            (m) =>
                              `${m.article}${m.couleur ? ` ${m.couleur}` : ''}${m.taille ? ` T.${m.taille}` : ''} : manque ${m.qteManquante} pcs (stock ${m.stockDispo})`,
                          )
                          .join(' | ');
                        sendSupplierAlert.mutate({
                          article: `${missingArticles.length} article(s) en manque`,
                          qte: totalMissingPcs,
                          cmdRef: null,
                          note: `Appeler fournisseur pour achat — ${summary}`,
                        });
                      }}
                      className="min-h-[32px] rounded-md bg-brand px-3 text-[11px] font-bold text-white hover:opacity-90 disabled:opacity-40"
                    >
                      Tout alerter ({totalMissingPcs} pcs)
                    </button>
                  )}
                </div>
              </div>

              {/* Formulaire hors commande placé juste sous la barre pour être visible immédiatement */}
              {showSupplierAlert && (
                <div className="flex flex-col gap-2.5 border-b border-amber-200 bg-amber-50/40 p-3.5">
                  <div className="text-xs font-bold text-ink">
                    Signaler un manque d&apos;article (hors commande) — Alerte Ordo &amp; Manager
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                    <Input
                      placeholder="Article * (ex: Jacket Flexi Pro, PML…)"
                      value={supArticle}
                      onChange={(e) => setSupArticle(e.target.value)}
                      className="!min-h-[36px] text-xs lg:col-span-2"
                    />
                    <Input
                      placeholder="Couleur (ex: Bleu Marine)"
                      value={supCouleur}
                      onChange={(e) => setSupCouleur(e.target.value)}
                      className="!min-h-[36px] text-xs"
                    />
                    <Input
                      placeholder="Taille (ex: L, XL, S-2XL)"
                      value={supTaille}
                      onChange={(e) => setSupTaille(e.target.value)}
                      className="!min-h-[36px] text-xs"
                    />
                    <Input
                      type="number"
                      min={1}
                      placeholder="Qté manquante"
                      value={supQte}
                      onChange={(e) => setSupQte(e.target.value)}
                      className="!min-h-[36px] text-xs"
                    />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Input
                      placeholder="Réf. commande (optionnel)"
                      value={supCmdRef}
                      onChange={(e) => setSupCmdRef(e.target.value)}
                      className="!min-h-[36px] text-xs"
                    />
                    <Input
                      placeholder="Note (ex: Rupture stock, réassort atelier ou fournisseur)"
                      value={supNote}
                      onChange={(e) => setSupNote(e.target.value)}
                      className="!min-h-[36px] w-full text-xs sm:col-span-2"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Btn type="button" variant="ghost" onClick={() => setShowSupplierAlert(false)} className="!min-h-[32px] text-xs">
                      Annuler
                    </Btn>
                    <Btn
                      type="button"
                      disabled={sendSupplierAlert.isPending || !supArticle.trim()}
                      onClick={() => sendSupplierAlert.mutate(undefined)}
                      className="!min-h-[32px] text-xs"
                    >
                      {sendSupplierAlert.isPending ? 'Envoi…' : 'Envoyer l’alerte'}
                    </Btn>
                  </div>
                </div>
              )}

              {/* En-tête de colonnes pour lecture tabulaire rapide */}
              {displayedGroups.length > 0 && (
                <div className="hidden items-center justify-between gap-3 border-b border-gray-100 bg-surface/60 px-4 py-1.5 text-[10px] font-bold uppercase tracking-wide text-gray-500 sm:flex">
                  <span className="flex-1">Article &amp; déclinaisons</span>
                  <span className="w-32 text-right">Impact</span>
                  <span className="w-36 text-right">Manque</span>
                  <span className="w-28 text-right">Action</span>
                </div>
              )}

              {/* Liste compacte repliée par défaut (1 ligne lisible par article) */}
              {displayedGroups.length > 0 ? (
                <div className="divide-y divide-gray-100 bg-white">
                  {displayedGroups.map((artGroup) => {
                    const isOpen = Boolean(openManqueKeys[artGroup.key]);
                    const urgent = isUrgentGroup(artGroup);
                    const barPct = Math.max(6, Math.round((artGroup.totalManque / maxManque) * 100));
                    const showAllCmds = Boolean(expandedCmdKeys[artGroup.key]);
                    const visibleCmds = showAllCmds ? artGroup.commandes : artGroup.commandes.slice(0, 4);
                    const summaryByColor = artGroup.couleurs
                      .map(
                        (c) =>
                          `${c.couleur} (${c.tailles.map((t) => `T.${t.taille}: -${t.qteManquante}`).join(', ')})`,
                      )
                      .join(' | ');

                    return (
                      <div key={artGroup.key} className={isOpen ? 'bg-surface/30' : 'bg-white'}>
                        {/* Ligne synthétique cliquable */}
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 transition-colors hover:bg-surface/50">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenManqueKeys((prev) => ({ ...prev, [artGroup.key]: !prev[artGroup.key] }))
                            }
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <span
                              title={urgent ? 'Prioritaire' : artGroup.totalManque >= 10 ? 'Modéré' : 'Faible'}
                              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                                urgent ? 'bg-brand' : artGroup.totalManque >= 10 ? 'bg-amber-400' : 'bg-gray-300'
                              }`}
                            />
                            <div className="min-w-0">
                              <div className="truncate text-sm font-bold capitalize text-ink">
                                {artGroup.article}
                              </div>
                              <div className="text-[11px] text-gray-500">
                                {artGroup.couleurs.length} couleur{artGroup.couleurs.length > 1 ? 's' : ''} · {artGroup.totalVariants} taille{artGroup.totalVariants > 1 ? 's' : ''}
                              </div>
                            </div>
                          </button>

                          {/* Colonne impact */}
                          <div className="flex items-center gap-1.5 sm:w-32 sm:justify-end">
                            {artGroup.commandes.length > 0 ? (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                {artGroup.commandes.length} cmd
                              </span>
                            ) : (
                              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                                Stock bas
                              </span>
                            )}
                          </div>

                          {/* Colonne quantité + barre de proportion */}
                          <div className="flex items-center gap-2 sm:w-36 sm:justify-end">
                            <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-gray-100 sm:block">
                              <div
                                className={`h-full rounded-full ${urgent ? 'bg-brand' : 'bg-amber-400'}`}
                                style={{ width: `${barPct}%` }}
                              />
                            </div>
                            <span className={`font-mono text-sm font-extrabold ${urgent ? 'text-brand' : 'text-ink'}`}>
                              {artGroup.totalManque} <span className="text-[10px] font-semibold text-gray-500">pcs</span>
                            </span>
                          </div>

                          {/* Actions */}
                          <div className="flex items-center gap-1.5 sm:w-28 sm:justify-end">
                            <button
                              type="button"
                              disabled={sendSupplierAlert.isPending}
                              onClick={() =>
                                sendSupplierAlert.mutate({
                                  article: artGroup.article,
                                  qte: artGroup.totalManque,
                                  cmdRef: artGroup.commandes.join(', ') || null,
                                  note: `Tailles & couleurs manquantes : ${summaryByColor}`,
                                })
                              }
                              className="min-h-[28px] rounded-md border border-gray-200 bg-white px-2.5 text-[11px] font-semibold text-ink hover:border-brand hover:bg-brand hover:text-white disabled:opacity-40"
                            >
                              Alerter
                            </button>
                            <button
                              type="button"
                              aria-label={isOpen ? 'Replier' : 'Déplier'}
                              onClick={() =>
                                setOpenManqueKeys((prev) => ({ ...prev, [artGroup.key]: !prev[artGroup.key] }))
                              }
                              className="flex h-[28px] w-[28px] items-center justify-center rounded-md text-xs text-gray-500 hover:bg-gray-100 hover:text-ink"
                            >
                              {isOpen ? '▲' : '▾'}
                            </button>
                          </div>
                        </div>

                        {/* Détail à la demande (couleurs, tailles et commandes) */}
                        {isOpen && (
                          <div className="flex flex-col gap-2.5 border-t border-gray-100 px-4 pb-3.5 pt-2.5 pl-9 text-xs">
                            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
                              {artGroup.couleurs.map((col) => (
                                <div
                                  key={col.couleur}
                                  className="flex flex-wrap items-center gap-2 px-3 py-2"
                                >
                                  <div className="flex min-w-[130px] items-center justify-between gap-2 sm:justify-start">
                                    <span className="font-semibold text-ink">{col.couleur}</span>
                                    <span className="font-mono text-[11px] font-bold text-gray-500">
                                      ({col.totalManque})
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {col.tailles.map((t) => (
                                      <span
                                        key={t.key}
                                        title={`Stock dispo : ${t.stockDispo} · Demandé : ${t.qteDemandee}${t.commandes.size ? ` · Cmd : ${[...t.commandes].join(', ')}` : ''}`}
                                        className="inline-flex items-center gap-1 rounded border border-gray-200 bg-surface/60 px-2 py-0.5 text-[11px] font-semibold text-ink"
                                      >
                                        <span>{t.taille}</span>
                                        <span className="font-mono font-bold text-brand">−{t.qteManquante}</span>
                                        {t.stockDispo > 0 && (
                                          <span className="text-[10px] font-normal text-gray-500">
                                            (stk {t.stockDispo})
                                          </span>
                                        )}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>

                            {artGroup.commandes.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-semibold text-gray-500">Commandes :</span>
                                {visibleCmds.map((c) => (
                                  <span
                                    key={c}
                                    className="rounded bg-gray-100 px-2 py-0.5 text-[11px] text-gray-700"
                                  >
                                    {c}
                                  </span>
                                ))}
                                {artGroup.commandes.length > 4 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedCmdKeys((prev) => ({
                                        ...prev,
                                        [artGroup.key]: !prev[artGroup.key],
                                      }))
                                    }
                                    className="text-[11px] font-semibold text-brand hover:underline"
                                  >
                                    {showAllCmds
                                      ? 'Voir moins'
                                      : `+ ${artGroup.commandes.length - 4} autres`}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="bg-white p-6 text-center text-xs text-gray-500">
                  Aucun manque trouvé pour ce filtre.
                </div>
              )}
            </Card>
          </div>
        );
      })()}

      {/* ONGLET 1 : Vérification stock par commande (cartes compactes dépliables, regroupées par article) */}
      {subTab === 'verif' && (
        <div className="flex flex-col gap-2.5">
          <Input
            type="search"
            placeholder="Rechercher par référence, client, n° téléphone ou article…"
            value={verifSearch}
            onChange={(e) => setVerifSearch(e.target.value)}
            className="!min-h-[40px] w-full text-xs"
          />
          {!filteredLignesByCmd.length ? (
            <Empty text="Aucune commande active à vérifier." />
          ) : (
            filteredLignesByCmd.map((lines) => {
              const first = lines[0];
              const isOpen = openCmdId === first.commande_id;
              const totalPcs = lines.reduce((s, l) => s + l.quantite, 0);
              const resCnt = lines.filter((l) => l.statut_ligne === 'reserve' || l.statut_ligne === 'disponible').length;
              const partCnt = lines.filter((l) => l.qte_reservee > 0 && l.qte_manquante > 0).length;
              const rupCnt = lines.filter((l) => (l.statut_ligne === 'en_rupture' || l.statut_ligne === 'reassort_en_cours') && l.qte_reservee === 0).length;
              const pendingCnt = Math.max(0, lines.length - resCnt - partCnt - rupCnt);
              const stdCnt = lines.filter((l) => l.type_ligne === 'standard').length;
              const persoCnt = lines.length - stdCnt;
              const cmdType = stdCnt > 0 && persoCnt > 0 ? 'Mixte' : stdCnt > 0 ? 'Standard' : 'Personnalisée';

              const byArt = new Map<string, CommandeLigneStockRow[]>();
              for (const l of lines) {
                const k = l.modeles?.nom ?? 'Article';
                byArt.set(k, [...(byArt.get(k) ?? []), l]);
              }

              return (
                <Card key={first.commande_id} className="overflow-hidden border-l-4 border-blue-600 p-0 text-xs">
                  <button
                    type="button"
                    onClick={() => setOpenCmdId(isOpen ? null : first.commande_id)}
                    className="flex w-full flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-3 text-left hover:bg-surface/60"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold capitalize text-ink">{first.commandes?.clients?.nom || 'Client'}</span>
                      <span className="font-mono text-[11px] text-gray-500">{first.commandes?.reference}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${cmdType === 'Mixte' ? 'bg-purple-100 text-purple-900' : cmdType === 'Standard' ? 'bg-blue-100 text-blue-900' : 'bg-amber-100 text-amber-900'}`}>
                        {cmdType}
                      </span>
                      <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-bold text-ink">
                        {totalPcs} pcs · {byArt.size} art.
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                      {pendingCnt > 0 && <span className="rounded bg-gray-100 px-2 py-0.5 text-gray-700">⏳ {pendingCnt} à vérifier</span>}
                      {resCnt > 0 && <span className="rounded bg-green-100 px-2 py-0.5 text-green-800">✔ {resCnt} rés.</span>}
                      {partCnt > 0 && <span className="rounded bg-orange-100 px-2 py-0.5 text-orange-800">⚡ {partCnt} part.</span>}
                      {rupCnt > 0 && <span className="rounded bg-red-50 px-2 py-0.5 text-brand">⚠ {rupCnt} rup.</span>}
                      <span className="ml-1 font-bold text-brand">{isOpen ? '▲ Fermer' : 'Ouvrir ▾'}</span>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="flex flex-col gap-2.5 border-t border-gray-200 bg-surface/40 p-3">
                      {[...byArt.entries()].map(([artName, artLines]) => (
                        <div key={artName} className="rounded-md border border-gray-200 bg-white">
                          <div className="flex items-center justify-between gap-2 rounded-t-md border-b border-gray-100 bg-surface/70 px-3 py-1.5">
                            <span className="font-bold capitalize text-ink">{artName}</span>
                            <span className="text-[11px] font-semibold text-gray-600">
                              {artLines.reduce((s, l) => s + l.quantite, 0)} pcs
                            </span>
                          </div>
                          <div className="divide-y divide-gray-100">
                            {artLines.map((ln) => {
                              const pf = findPfForLine(ln);
                              const dispo = pf?.quantite_dispo ?? 0;
                              const isPerso = ln.type_ligne === 'personnalise';
                              const isPartialOpen = partialLineId === ln.id;
                              const alreadyDone = ln.statut_ligne === 'reserve' || ln.statut_ligne === 'disponible' || ln.statut_ligne === 'en_rupture' || ln.statut_ligne === 'reassort_en_cours';
                              const hasReserved = ln.statut_ligne === 'reserve' || ln.statut_ligne === 'disponible' || ln.qte_reservee > 0;
                              const hasMissing = ln.statut_ligne === 'en_rupture' || ln.statut_ligne === 'reassort_en_cours' || ln.qte_manquante > 0;
                              const qteRes = ln.qte_reservee > 0 ? ln.qte_reservee : ln.quantite;
                              const qteManq = ln.qte_manquante > 0 ? ln.qte_manquante : ln.quantite;
                              const isMenuOpen = openMenuLineId === ln.id;
                              const hasMenuItems =
                                (hasReserved && hasMissing) ||
                                (Boolean(ln.reservation_id) && hasReserved) ||
                                hasMissing;
                              return (
                                <div key={ln.id} className="flex flex-col gap-2 px-3 py-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2 text-xs">
                                      <span className="font-medium text-gray-600">
                                        {ln.couleur || '—'}
                                      </span>
                                      <span className="text-gray-300">·</span>
                                      <span className="font-bold text-ink">
                                        T. {ln.taille}
                                      </span>
                                      <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-ink">
                                        × {ln.quantite}
                                      </span>
                                      {ln.qte_reservee > 0 && ln.qte_manquante > 0 ? (
                                        <span className="rounded-full border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-800">
                                          {ln.qte_reservee} rés. · {ln.qte_manquante} manque
                                        </span>
                                      ) : (
                                        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUT_LIGNE_CLASSES[ln.statut_ligne] ?? ''}`}>
                                          {STATUT_LIGNE_LABELS[ln.statut_ligne] ?? ln.statut_ligne}
                                        </span>
                                      )}
                                      {!isPerso && pf && !alreadyDone && (
                                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${dispo >= ln.quantite ? 'bg-green-50 text-green-700' : 'bg-red-50 text-brand'}`}>
                                          Stock : {dispo}
                                        </span>
                                      )}
                                    </div>

                                    {!alreadyDone && canConfirmStock ? (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={confirmerLigneStock.isPending}
                                          onClick={() => confirmerLigneStock.mutate({ ln, mode: 'existe' })}
                                          className="min-h-[30px] rounded-md bg-green-600 px-2.5 text-[11px] font-semibold text-white hover:bg-green-700 disabled:opacity-40"
                                        >
                                          ✔ Existe ({ln.quantite})
                                        </button>
                                        {ln.quantite > 1 && (
                                          <button
                                            type="button"
                                            disabled={confirmerLigneStock.isPending}
                                            onClick={() => {
                                              setPartialLineId(isPartialOpen ? null : ln.id);
                                              setPartialDispo(String(Math.min(ln.quantite - 1, Math.max(1, dispo))));
                                            }}
                                            className="min-h-[30px] rounded-md border border-orange-300 bg-white px-2.5 text-[11px] font-semibold text-orange-800 hover:bg-orange-50 disabled:opacity-40"
                                          >
                                            Partiel
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          disabled={confirmerLigneStock.isPending}
                                          onClick={() => confirmerLigneStock.mutate({ ln, mode: 'rupture' })}
                                          className="min-h-[30px] rounded-md border border-red-200 bg-white px-2.5 text-[11px] font-semibold text-brand hover:bg-red-50 disabled:opacity-40"
                                        >
                                          Rupture
                                        </button>
                                      </div>
                                    ) : canConfirmStock && (
                                      <div className="relative flex items-center gap-1.5">
                                        {/* Action principale unique selon l'état */}
                                        {hasMissing ? (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenMenuLineId(null);
                                              const opening = editRuptureLineId !== ln.id;
                                              setEditRuptureLineId(opening ? ln.id : null);
                                              if (opening) {
                                                setRuptureAction('resolu_production');
                                                setRuptureQteDispo(String(Math.min(ln.quantite - 1, Math.max(1, ln.qte_reservee || 1))));
                                                setRuptureNote('');
                                              }
                                            }}
                                            className={`min-h-[30px] rounded-md border px-2.5 text-[11px] font-semibold transition-colors ${
                                              editRuptureLineId === ln.id
                                                ? 'border-gray-300 bg-gray-100 text-gray-700'
                                                : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-600 hover:text-white'
                                            }`}
                                          >
                                            {editRuptureLineId === ln.id ? 'Fermer' : 'Mettre à jour'}
                                          </button>
                                        ) : hasReserved ? (
                                          <div className="inline-flex overflow-hidden rounded-md border border-gray-200 bg-white text-[11px] font-semibold">
                                            <button
                                              type="button"
                                              disabled={sendPersoBusyId === `${ln.id}-broderie`}
                                              onClick={() => sendReservedToPerso(ln, 'broderie')}
                                              className="min-h-[28px] px-2.5 text-gray-700 hover:bg-purple-50 hover:text-purple-800 disabled:opacity-40"
                                            >
                                              → Broderie
                                            </button>
                                            <span className="w-px bg-gray-200" />
                                            <button
                                              type="button"
                                              disabled={sendPersoBusyId === `${ln.id}-dtf`}
                                              onClick={() => sendReservedToPerso(ln, 'dtf')}
                                              className="min-h-[28px] px-2.5 text-gray-700 hover:bg-indigo-50 hover:text-indigo-800 disabled:opacity-40"
                                            >
                                              → DTF
                                            </button>
                                          </div>
                                        ) : null}

                                        {/* Menu secondaire regroupé */}
                                        {hasMenuItems && (
                                          <>
                                            <button
                                              type="button"
                                              aria-label="Plus d'actions"
                                              onClick={() => setOpenMenuLineId(isMenuOpen ? null : ln.id)}
                                              className={`flex h-[30px] w-[30px] items-center justify-center rounded-md border text-sm font-bold transition-colors ${
                                                isMenuOpen
                                                  ? 'border-gray-400 bg-gray-100 text-ink'
                                                  : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300 hover:text-ink'
                                              }`}
                                            >
                                              ⋯
                                            </button>
                                            {isMenuOpen && (
                                              <>
                                                <div
                                                  className="fixed inset-0 z-20"
                                                  onClick={() => setOpenMenuLineId(null)}
                                                />
                                                <div className="absolute right-0 top-9 z-30 w-56 rounded-lg border border-gray-200 bg-white py-1.5 shadow-lg">
                                                  {hasReserved && hasMissing && (
                                                    <>
                                                      <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                                                        Pièces réservées ({qteRes} pcs)
                                                      </div>
                                                      <button
                                                        type="button"
                                                        disabled={sendPersoBusyId === `${ln.id}-broderie`}
                                                        onClick={() => {
                                                          setOpenMenuLineId(null);
                                                          sendReservedToPerso(ln, 'broderie');
                                                        }}
                                                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-ink hover:bg-purple-50 hover:text-purple-900 disabled:opacity-40"
                                                      >
                                                        <span>→ Envoyer en Broderie</span>
                                                      </button>
                                                      <button
                                                        type="button"
                                                        disabled={sendPersoBusyId === `${ln.id}-dtf`}
                                                        onClick={() => {
                                                          setOpenMenuLineId(null);
                                                          sendReservedToPerso(ln, 'dtf');
                                                        }}
                                                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-ink hover:bg-indigo-50 hover:text-indigo-900 disabled:opacity-40"
                                                      >
                                                        <span>→ Envoyer en DTF</span>
                                                      </button>
                                                    </>
                                                  )}
                                                  {hasMissing && (
                                                    <>
                                                      {hasReserved && <div className="my-1 border-t border-gray-100" />}
                                                      <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                                                        Pièces manquantes ({qteManq} pcs)
                                                      </div>
                                                      <button
                                                        type="button"
                                                        onClick={() => {
                                                          setOpenMenuLineId(null);
                                                          openSupplierAlertFor(
                                                            `${ln.modeles?.nom ?? 'Article'}${ln.couleur ? ` ${ln.couleur}` : ''}${ln.taille ? ` T.${ln.taille}` : ''}`,
                                                            qteManq,
                                                            ln.commandes?.reference,
                                                          );
                                                        }}
                                                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-brand hover:bg-red-50"
                                                      >
                                                        <span>Alerter le fournisseur</span>
                                                      </button>
                                                    </>
                                                  )}
                                                  {ln.reservation_id && hasReserved && (
                                                    <>
                                                      {(hasMissing || (hasReserved && hasMissing)) && (
                                                        <div className="my-1 border-t border-gray-100" />
                                                      )}
                                                      <button
                                                        type="button"
                                                        disabled={reaffecterRes.isPending}
                                                        onClick={() => {
                                                          setOpenMenuLineId(null);
                                                          if (confirm('Retirer cette réservation et remettre les pièces en stock pour une autre commande ?')) {
                                                            reaffecterRes.mutate({ resId: ln.reservation_id!, targetCmdId: null });
                                                          }
                                                        }}
                                                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-40"
                                                      >
                                                        <span>↩ Retirer la réservation</span>
                                                      </button>
                                                    </>
                                                  )}
                                                </div>
                                              </>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  {editRuptureLineId === ln.id && (
                                    <div className="flex flex-col gap-2 rounded-lg border border-emerald-300 bg-emerald-50/50 p-2.5 text-xs">
                                      <div className="font-bold text-emerald-950">
                                        ✏ Modifier l&apos;état de rupture (pièces reçues de production, fournisseur, stock…)
                                      </div>
                                      <div className="flex flex-wrap gap-1.5">
                                        {([
                                          ['resolu_production', '✔ Reçu de production'],
                                          ['resolu_fournisseur', '✔ Reçu du fournisseur'],
                                          ['resolu_stock', '✔ Disponible en stock'],
                                          ...(ln.quantite > 1 ? [['partiel', '⚡ Maj partielle'] as const] : []),
                                          ['remettre_a_verifier', '↩ Remettre à vérifier'],
                                        ] as const).map(([v, lbl]) => (
                                          <button
                                            key={v}
                                            type="button"
                                            onClick={() => setRuptureAction(v)}
                                            className={`min-h-[30px] rounded-full border px-2.5 text-[11px] font-bold transition-colors ${
                                              ruptureAction === v
                                                ? 'border-emerald-700 bg-emerald-700 text-white'
                                                : 'border-gray-300 bg-white text-ink hover:border-emerald-600'
                                            }`}
                                          >
                                            {lbl}
                                          </button>
                                        ))}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2">
                                        {ruptureAction === 'partiel' && (
                                          <div className="flex items-center gap-1.5">
                                            <span className="text-[11px] font-semibold text-ink">Qté dispo :</span>
                                            <Input
                                              type="number"
                                              min={0}
                                              max={ln.quantite - 1}
                                              value={ruptureQteDispo}
                                              onChange={(e) => setRuptureQteDispo(e.target.value)}
                                              className="!min-h-[32px] w-20 bg-white text-center text-xs font-bold"
                                            />
                                            <span className="text-[11px] font-bold text-brand">
                                              (manque {Math.max(1, ln.quantite - (parseInt(ruptureQteDispo, 10) || 0))})
                                            </span>
                                          </div>
                                        )}
                                        <Input
                                          placeholder="Note (ex: Reçu Chaîne 1, Livraison fournisseur…)"
                                          value={ruptureNote}
                                          onChange={(e) => setRuptureNote(e.target.value)}
                                          className="!min-h-[32px] flex-1 bg-white text-xs"
                                        />
                                        <button
                                          type="button"
                                          disabled={modifierEtatRupture.isPending}
                                          onClick={() =>
                                            modifierEtatRupture.mutate({
                                              ln,
                                              action: ruptureAction,
                                              qteDispo: parseInt(ruptureQteDispo, 10) || 0,
                                              note: ruptureNote,
                                            })
                                          }
                                          className="min-h-[32px] rounded bg-emerald-600 px-3 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
                                        >
                                          {modifierEtatRupture.isPending ? '…' : '✔ Valider'}
                                        </button>
                                      </div>
                                    </div>
                                  )}

                                  {isPartialOpen && (
                                    <div className="flex flex-wrap items-center gap-2 rounded border border-orange-300 bg-orange-50/40 p-2">
                                      <span className="text-[11px] font-semibold text-ink">Qté dispo :</span>
                                      <Input
                                        type="number"
                                        min={1}
                                        max={ln.quantite - 1}
                                        value={partialDispo}
                                        onChange={(e) => setPartialDispo(e.target.value)}
                                        className="!min-h-[32px] w-20 text-center text-xs font-bold"
                                      />
                                      <span className="text-[11px] font-bold text-brand">
                                        → Manque {Math.max(1, ln.quantite - (parseInt(partialDispo, 10) || 0))} pcs (→ Traceur)
                                      </span>
                                      <button
                                        type="button"
                                        disabled={confirmerLigneStock.isPending}
                                        onClick={() =>
                                          confirmerLigneStock.mutate({
                                            ln,
                                            mode: 'partiel',
                                            qteDispoSaisie: parseInt(partialDispo, 10) || 1,
                                          })
                                        }
                                        className="min-h-[32px] rounded bg-orange-600 px-3 text-[11px] font-semibold text-white hover:bg-orange-700"
                                      >
                                        ✔ Valider
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* ONGLET 2 : Réservations produit existant */}
      {subTab === 'reservations' && (
        <>
          {!canConfirmStock && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900">
              👁 Mode consultation seule : vous consultez les produits réservés par commande sans pouvoir créer ou modifier une réservation.
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-serif text-base font-bold text-ink">
              📦 Réservations par commande ({reservations.length})
            </h2>
            {canConfirmStock && (
              <Btn
                type="button"
                variant={showAdd ? 'ghost' : 'primary'}
                onClick={() => setShowAdd((v) => !v)}
                className="!min-h-[40px] text-xs"
              >
                {showAdd ? 'Fermer' : '+ Réserver un produit'}
              </Btn>
            )}
          </div>

      {canConfirmStock && showAdd && (
        <Card className="flex flex-col gap-3 border-2 border-brand p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-serif text-sm font-bold text-ink">
              Nouvelle réservation multi-articles ({resItems.length} article{resItems.length > 1 ? 's' : ''})
            </div>
            <button
              type="button"
              onClick={() => setResItems((prev) => [...prev, createEmptyResItem()])}
              className="min-h-[34px] rounded border border-brand bg-red-50 px-3 text-xs font-bold text-brand hover:bg-brand hover:text-white"
            >
              + Ajouter un autre article
            </button>
          </div>

          <div className="relative">
            <label className="mb-1 block text-xs font-semibold text-gray-700">
              Commande associée (recherche par référence, client ou n° téléphone)
            </label>
            {selectedCommandeObj ? (
              <div className="flex min-h-[42px] items-center justify-between gap-2 rounded-lg border border-brand/40 bg-red-50/50 px-3 py-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-ink px-1.5 py-0.5 font-mono font-bold text-white">
                    {selectedCommandeObj.reference}
                  </span>
                  {selectedCommandeObj.clients?.nom && (
                    <span className="font-bold text-ink">{selectedCommandeObj.clients.nom}</span>
                  )}
                  {(selectedCommandeObj.clients?.telephone || selectedCommandeObj.clients?.telephone_secours) && (
                    <span className="text-gray-600">
                      · 📞 {[selectedCommandeObj.clients?.telephone, selectedCommandeObj.clients?.telephone_secours].filter(Boolean).join(' / ')}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCommandeId('');
                    setCommandeSearch('');
                    setCommandeDropdownOpen(true);
                  }}
                  className="rounded px-2 py-0.5 text-xs font-bold text-brand hover:bg-red-100"
                  title="Changer de commande"
                >
                  ✕
                </button>
              </div>
            ) : (
              <div className="relative">
                <Input
                  type="search"
                  value={commandeSearch}
                  onFocus={() => setCommandeDropdownOpen(true)}
                  onBlur={() => setTimeout(() => setCommandeDropdownOpen(false), 180)}
                  onChange={(e) => {
                    setCommandeSearch(e.target.value);
                    setCommandeDropdownOpen(true);
                  }}
                  placeholder="Taper N° commande (ex: 911), nom client ou téléphone…"
                  className="!min-h-[42px] w-full text-sm"
                />
                {commandeDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-300 bg-white shadow-lg">
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setCommandeId('');
                        setCommandeSearch('');
                        setCommandeDropdownOpen(false);
                      }}
                      className="flex w-full items-center px-3 py-2 text-left text-xs text-gray-500 hover:bg-surface"
                    >
                      — Sans commande liée —
                    </button>
                    {filteredCommandesPicker.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-gray-500">
                        Aucune commande trouvée pour « {commandeSearch} »
                      </div>
                    ) : (
                      filteredCommandesPicker.map((c) => {
                        const tels = [c.clients?.telephone, c.clients?.telephone_secours].filter(Boolean).join(' / ');
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setCommandeId(c.id);
                              setCommandeSearch('');
                              setCommandeDropdownOpen(false);
                            }}
                            className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-3 py-2 text-left text-xs hover:bg-red-50/60"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-ink">{c.reference}</span>
                              {c.clients?.nom && <span className="font-semibold text-gray-800">· {c.clients.nom}</span>}
                            </div>
                            {tels && <span className="text-[11px] text-gray-500">📞 {tels}</span>}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3">
            {resItems.map((it, idx) => {
              const pfSel = produitsFinis.find((p) => p.id === it.produitFiniId);
              return (
                <div key={it.key} className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-surface/50 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-brand">Article #{idx + 1}</span>
                    {resItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setResItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-xs font-semibold text-gray-500 hover:text-brand"
                      >
                        ✕ Retirer
                      </button>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <ArticlePicker
                        label="Article officiel (Référentiel) *"
                        selectedId={null}
                        selectedName={it.article}
                        categories={['catalogue', 'tep', 'valide']}
                        placeholder="Choisir un article officiel…"
                        onSelect={(refArt) => {
                          const pfMatch = produitsFinis.find(
                            (p) => p.article.trim().toLowerCase() === refArt.nom_officiel.toLowerCase(),
                          );
                          updateResItem(idx, {
                            article: refArt.nom_officiel,
                            couleur: refArt.couleurs?.[0] || pfMatch?.couleur || it.couleur,
                            taille: refArt.tailles?.[0] || pfMatch?.taille || it.taille,
                            produitFiniId: pfMatch?.id || '',
                          });
                        }}
                      />
                      {pfSel && (
                        <p className="mt-1 text-[11px] font-semibold text-blue-800">
                          ✔ Stock lié : <strong>{pfSel.quantite_dispo} dispo</strong>
                        </p>
                      )}
                    </div>
                    <SearchableCombo
                      label="Couleur"
                      placeholder="Ex: Noir, Blanc…"
                      value={it.couleur}
                      options={couleurOptions}
                      onChangeText={(txt) => updateResItem(idx, { couleur: txt })}
                      onSelect={(opt) => updateResItem(idx, { couleur: opt.label })}
                    />
                    <SearchableCombo
                      label="Taille(s)"
                      placeholder="Ex: M, L, XL…"
                      value={it.taille}
                      options={tailleOptions}
                      onChangeText={(txt) => updateResItem(idx, { taille: txt })}
                      onSelect={(opt) => updateResItem(idx, { taille: opt.label })}
                    />
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-gray-700">Quantité</label>
                      <Input
                        type="number"
                        min={1}
                        value={it.quantite}
                        onChange={(e) => updateResItem(idx, { quantite: e.target.value })}
                        className="!min-h-[42px] w-full text-center text-sm font-bold"
                      />
                    </div>
                  </div>
                  <Input
                    placeholder="Remarque pour cet article (emplacement, broderie/DTF…)"
                    value={it.remarque}
                    onChange={(e) => updateResItem(idx, { remarque: e.target.value })}
                    className="!min-h-[38px] w-full text-xs"
                  />
                </div>
              );
            })}
          </div>

          <Btn disabled={addReservation.isPending} onClick={() => addReservation.mutate()} block>
            {addReservation.isPending
              ? 'Enregistrement…'
              : `✔ Enregistrer la réservation (${resItems.filter((i) => i.article.trim()).length} article(s))`}
          </Btn>
        </Card>
      )}

      {(!embedded || reservations.length > 0) && (
        <div className="flex flex-col gap-2">
          <Input
            type="search"
            placeholder="Rechercher par référence, client, n° téléphone ou produit…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!min-h-[40px] w-full text-xs"
          />
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {([
              ['all', `Toutes (${reservations.length})`],
              ['reservee', `Réservées (${reservations.filter((r) => r.statut === 'reservee').length})`],
              ['preparee', `Préparées (${reservations.filter((r) => r.statut === 'preparee').length})`],
              ['livree', `Livrées (${reservations.filter((r) => r.statut === 'livree').length})`],
              ['annulee', `Annulées (${reservations.filter((r) => r.statut === 'annulee').length})`],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setStatutFilter(v)}
                className={`min-h-[34px] shrink-0 rounded-full border px-3 text-xs font-semibold ${
                  statutFilter === v ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}

      {isLoading ? (
        <Spinner />
      ) : !filtered.length ? (
        <Empty text="Aucune réservation de produit existant." />
      ) : (
        <div className="flex flex-col gap-2.5">
          {filtered.map((r) => (
            <Card key={r.id} className="flex flex-col gap-2.5 p-3.5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 font-bold text-ink">
                    <span className="capitalize">{r.article}</span>
                    {r.couleur && <span className="font-normal text-gray-600">· {r.couleur}</span>}
                    {r.taille && <span className="rounded bg-surface px-2 py-0.5 text-xs font-semibold text-ink">T. {r.taille}</span>}
                    <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-bold text-brand">{r.quantite} pcs</span>
                    {r.produit_fini_id && (
                      <span className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">Stock lié</span>
                    )}
                    {r.confirmation_stock === 'en_attente' && (
                      <span className="rounded border border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                        ⏳ À confirmer par Stock
                      </span>
                    )}
                    {r.confirmation_stock === 'existe' && (
                      <span className="rounded border border-green-400 bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">
                        ✔ Existe (déduit)
                      </span>
                    )}
                    {r.confirmation_stock === 'rupture' && (
                      <span className="rounded border border-brand bg-red-50 px-2 py-0.5 text-[11px] font-bold text-brand">
                        ⚠ N&apos;existe pas / Rupture
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                    <span>
                      {r.commandes?.reference ? `Cmd : ${r.commandes.reference}` : 'Sans commande liée'}
                      {r.commandes?.clients?.nom ? ` (${r.commandes.clients.nom})` : ''}
                    </span>
                    <span>· 📅 {formatDate(r.date_reservation)}</span>
                  </div>
                  {r.remarque && (
                    <p className="mt-1.5 rounded border-l-2 border-gray-300 bg-surface/60 px-2.5 py-1 text-xs text-gray-700">
                      {r.remarque}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {canConfirmStock && r.confirmation_stock === 'en_attente' && (
                    <>
                      <button
                        type="button"
                        disabled={confirmReservationArticle.isPending}
                        onClick={() => confirmReservationArticle.mutate({ r, decision: 'existe' })}
                        className="min-h-[34px] rounded bg-green-600 px-2.5 text-xs font-bold text-white hover:bg-green-700 disabled:opacity-40"
                      >
                        ✔ Existe
                      </button>
                      <button
                        type="button"
                        disabled={confirmReservationArticle.isPending}
                        onClick={() => confirmReservationArticle.mutate({ r, decision: 'rupture' })}
                        className="min-h-[34px] rounded border border-brand bg-red-50 px-2.5 text-xs font-bold text-brand hover:bg-brand hover:text-white disabled:opacity-40"
                      >
                        ⚠ N&apos;existe pas / Rupture
                      </button>
                    </>
                  )}
                  {canConfirmStock && r.confirmation_stock === 'rupture' && (
                    <button
                      type="button"
                      disabled={confirmReservationArticle.isPending}
                      onClick={() => confirmReservationArticle.mutate({ r, decision: 'existe' })}
                      className="min-h-[34px] rounded bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
                      title="Modifier l'état de rupture (pièces reçues de production ou fournisseur)"
                    >
                      ✔ Pièces reçues (Disponible)
                    </button>
                  )}
                  {r.statut === 'reservee' && r.confirmation_stock !== 'en_attente' && (
                    <button
                      type="button"
                      onClick={() => updateStatut.mutate({ id: r.id, statut: 'preparee' })}
                      className="min-h-[34px] rounded bg-blue-600 px-2.5 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      → Préparée
                    </button>
                  )}
                  {r.statut === 'preparee' && (
                    <button
                      type="button"
                      onClick={() => updateStatut.mutate({ id: r.id, statut: 'livree' })}
                      className="min-h-[34px] rounded bg-green-600 px-2.5 text-xs font-semibold text-white hover:bg-green-700"
                    >
                      ✔ Livrée
                    </button>
                  )}
                  {canConfirmStock && (r.statut === 'reservee' || r.statut === 'preparee') && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setTransferResId(transferResId === r.id ? null : r.id);
                          setTransferTargetCmdId('');
                          setTransferNote('');
                        }}
                        className="min-h-[34px] rounded border border-blue-300 bg-blue-50 px-2.5 text-xs font-semibold text-blue-900 hover:bg-blue-100"
                        title="Réaffecter cette réservation à une autre commande"
                      >
                        🔁 Transférer
                      </button>
                      <button
                        type="button"
                        disabled={reaffecterRes.isPending}
                        onClick={() => {
                          if (confirm('Retirer cette réservation et remettre le produit en stock disponible ?')) {
                            reaffecterRes.mutate({ resId: r.id, targetCmdId: null });
                          }
                        }}
                        className="min-h-[34px] rounded border border-amber-400 bg-amber-50 px-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                        title="Retirer de cette commande et remettre en stock"
                      >
                        ↩ Retirer
                      </button>
                    </>
                  )}
                  <Select
                    value={r.statut}
                    onChange={(e) => updateStatut.mutate({ id: r.id, statut: e.target.value as StatutReservation })}
                    className={`!min-h-[34px] text-xs font-semibold ${STATUT_RES_CLASSES[r.statut]}`}
                    aria-label="Statut réservation"
                  >
                    {(Object.keys(STATUT_RES_LABELS) as StatutReservation[]).map((st) => (
                      <option key={st} value={st}>{STATUT_RES_LABELS[st]}</option>
                    ))}
                  </Select>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm('Supprimer cette réservation ?')) removeReservation.mutate(r.id);
                    }}
                    className="min-h-[34px] rounded border border-gray-200 px-2.5 text-xs text-gray-500 hover:border-brand hover:text-brand"
                    title="Supprimer"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {canConfirmStock && transferResId === r.id && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50/50 p-2.5 text-xs">
                  <span className="font-bold text-blue-950">🔁 Donner à une autre commande :</span>
                  <Select
                    value={transferTargetCmdId}
                    onChange={(e) => setTransferTargetCmdId(e.target.value)}
                    className="!min-h-[36px] min-w-[200px] flex-1 text-xs"
                  >
                    <option value="">— Choisir la nouvelle commande —</option>
                    {commandes
                      .filter((c) => c.id !== r.commande_id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.reference}{c.clients?.nom ? ` · ${c.clients.nom}` : ''}
                        </option>
                      ))}
                  </Select>
                  <Input
                    placeholder="Motif (optionnel)"
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    className="!min-h-[36px] w-44 text-xs"
                  />
                  <Btn
                    type="button"
                    disabled={reaffecterRes.isPending || !transferTargetCmdId}
                    onClick={() =>
                      reaffecterRes.mutate({
                        resId: r.id,
                        targetCmdId: transferTargetCmdId,
                        note: transferNote,
                      })
                    }
                    className="!min-h-[36px] px-3 text-xs"
                  >
                    ✓ Transférer
                  </Btn>
                  <button
                    type="button"
                    onClick={() => setTransferResId(null)}
                    className="min-h-[36px] px-2 text-xs text-gray-500 hover:text-ink"
                  >
                    Annuler
                  </button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
        </>
      )}
    </div>
  );
}

function CatalogueProduitsFinis() {
  const { hasAnyRole } = useAuth();
  const isManager = hasAnyRole(['admin', 'responsable', 'ordo']);
  const canEditStock = hasAnyRole(['admin', 'responsable', 'ordo', 'responsable_stock']);
  const qc = useQueryClient();
  const toast = useToast();
  const { data: catalogue = [] } = useCatalogueProduits();
  const [syncing, setSyncing] = useState(false);
  const [searchStock, setSearchStock] = useState('');
  const [article, setArticle] = useState('');
  const [couleur, setCouleur] = useState('');
  const [taille, setTaille] = useState('');
  const [quantite, setQuantite] = useState('10');
  const [seuil, setSeuil] = useState('5');
  const [emplacement, setEmplacement] = useState('');

  const newCatCount = catalogue.filter((c) => c.is_new).length;
  const missingCatCount = catalogue.filter((c) => c.statut_site === 'introuvable').length;

  async function syncTenuePro() {
    setSyncing(true);
    try {
      const { data, error } = await supabase.functions.invoke('fetch-catalog', { body: {} });
      if (error) throw new Error(error.message);
      if (data?.error) throw new Error(data.error);
      qc.invalidateQueries({ queryKey: ['catalogue_produits'] });
      toast(
        `Synchro tenuepro.tn ✔ (${data?.count ?? 0} articles, +${data?.added ?? 0} nouveau(x), ${data?.new_colors_count ?? 0} nouvelle(s) couleur(s), ${data?.not_found_count ?? 0} introuvable(s))`,
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur synchronisation tenuepro.tn', 'err');
    } finally {
      setSyncing(false);
    }
  }

  const matchedCat = useMemo(
    () => catalogue.find((c) => c.titre.trim().toLowerCase() === article.trim().toLowerCase()),
    [catalogue, article],
  );

  const catOptions = useMemo<SearchOption[]>(
    () =>
      catalogue.flatMap((c) => {
        const colors = Array.isArray(c.couleurs) && c.couleurs.length > 0 ? c.couleurs : [null];
        return colors.map((col) => ({
          id: `${c.id}-${col ?? 'default'}`,
          label: c.titre,
          sub: [
            col ? `🎨 ${col}` : '',
            c.collection || 'Tenue Pro',
            c.is_new ? '★ Nouveau' : '',
            c.statut_site === 'introuvable' ? '⚠ Introuvable sur le site' : '',
          ].filter(Boolean).join(' · '),
          img: ((col && c.couleurs_images?.[col]) || c.image_url) || undefined,
          couleur: col ?? undefined,
        }));
      }),
    [catalogue],
  );
  const colOptions = useMemo<SearchOption[]>(() => {
    const catCols = Array.isArray(matchedCat?.couleurs) ? matchedCat!.couleurs! : [];
    const set = new Set<string>([...catCols, ...COULEURS_TENUE_PRO]);
    return [...set].map((c) => ({ id: c, label: c }));
  }, [matchedCat]);
  const tOptions = useMemo<SearchOption[]>(() => {
    const catSizes = Array.isArray(matchedCat?.tailles) ? matchedCat!.tailles! : [];
    const set = new Set<string>([...catSizes, ...TAILLES_TENUE_PRO]);
    return [...set].map((t) => ({ id: t, label: t }));
  }, [matchedCat]);

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['produits_finis_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('produits_finis_stock')
        .select('*')
        .order('article')
        .order('couleur')
        .order('taille');
      if (error) throw error;
      return (data ?? []) as ProduitFiniStock[];
    },
  });

  const addItem = useMutation({
    mutationFn: async () => {
      if (!article.trim()) throw new Error('Indiquez le nom du produit fini');
      const qty = Math.max(0, parseInt(quantite, 10) || 0);
      const s = Math.max(0, parseInt(seuil, 10) || 0);
      const { error } = await supabase.from('produits_finis_stock').insert({
        article: article.trim(),
        couleur: couleur.trim(),
        taille: taille.trim(),
        quantite_dispo: qty,
        seuil_alerte: s,
        emplacement: emplacement.trim(),
      });
      if (error) throw new Error(error.message);
      if (qty > 0) {
        await supabase.from('mouvements_stock').insert({
          type_stock: 'produit_fini',
          type_mouvement: 'entree',
          article: [article.trim(), couleur.trim(), taille.trim() ? `(${taille.trim()})` : ''].filter(Boolean).join(' '),
          unite: 'pcs',
          quantite: qty,
          stock_apres: qty,
          note: 'Entrée stock produit fini',
        });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      toast('Produit fini ajouté au stock ✔', 'ok');
      setArticle('');
      setCouleur('');
      setTaille('');
      setQuantite('10');
      setEmplacement('');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const adjustQty = useMutation({
    mutationFn: async ({ item, delta }: { item: ProduitFiniStock; delta: number }) => {
      const next = Math.max(0, item.quantite_dispo + delta);
      const { error } = await supabase.from('produits_finis_stock').update({ quantite_dispo: next }).eq('id', item.id);
      if (error) throw new Error(error.message);
      const actualDelta = next - item.quantite_dispo;
      if (actualDelta !== 0) {
        await supabase.from('mouvements_stock').insert({
          type_stock: 'produit_fini',
          type_mouvement: actualDelta > 0 ? 'entree' : 'sortie',
          article: [item.article, item.couleur, item.taille ? `(${item.taille})` : ''].filter(Boolean).join(' '),
          unite: 'pcs',
          quantite: Math.abs(actualDelta),
          stock_apres: next,
          note: 'Ajustement manuel produit fini',
        });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteItem = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('produits_finis_stock').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      toast('Produit supprimé du catalogue', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center justify-between gap-2 bg-surface/60 p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-ink">🌐 Catalogue tenuepro.tn : {catalogue.length} article(s)</span>
          {newCatCount > 0 && (
            <span className="rounded bg-green-100 px-2 py-0.5 font-bold text-green-800">★ {newCatCount} Nouveau(x)</span>
          )}
          {missingCatCount > 0 && (
            <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-900">⚠ {missingCatCount} Introuvable(s) sur le site</span>
          )}
        </div>
        {isManager && (
          <Btn type="button" variant="ghost" disabled={syncing} onClick={syncTenuePro} className="!min-h-[36px] text-xs">
            {syncing ? 'Synchronisation…' : '↻ Synchroniser'}
          </Btn>
        )}
      </Card>

      {!canEditStock && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900">
          👁 Mode consultation seule : vous pouvez consulter et rechercher le stock produits finis disponible.
        </div>
      )}

      {canEditStock && (
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="font-serif text-base font-bold text-ink">+ Ajouter un produit fini en stock</h2>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <SearchableCombo
              label="Produit (Tenue Pro) *"
              placeholder="Rechercher ou saisir…"
              value={article}
              options={catOptions}
              onChangeText={setArticle}
              onSelect={(opt) => {
                setArticle(opt.label);
                if (opt.couleur) setCouleur(opt.couleur);
              }}
            />
            <SearchableCombo
              label="Couleur"
              placeholder="Ex: Noir, Blanc…"
              value={couleur}
              options={colOptions}
              onChangeText={setCouleur}
              onSelect={(opt) => setCouleur(opt.label)}
            />
            <SearchableCombo
              label="Taille"
              placeholder="Ex: M, L, XL…"
              value={taille}
              options={tOptions}
              onChangeText={setTaille}
              onSelect={(opt) => setTaille(opt.label)}
            />
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Quantité dispo</label>
              <Input type="number" min={0} value={quantite} onChange={(e) => setQuantite(e.target.value)} className="!min-h-[42px] w-full text-sm font-bold" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Seuil alerte</label>
              <Input type="number" min={0} value={seuil} onChange={(e) => setSeuil(e.target.value)} className="!min-h-[42px] w-full text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Emplacement</label>
              <Input placeholder="Ex: Rayon A2" value={emplacement} onChange={(e) => setEmplacement(e.target.value)} className="!min-h-[42px] w-full text-sm" />
            </div>
          </div>
          <Btn disabled={addItem.isPending} onClick={() => addItem.mutate()} block>
            {addItem.isPending ? 'Enregistrement…' : '✔ Ajouter au stock produits finis'}
          </Btn>
        </Card>
      )}

      <Input
        value={searchStock}
        onChange={(e) => setSearchStock(e.target.value)}
        placeholder="Rechercher un produit fini par article, couleur, taille ou emplacement…"
        className="!min-h-[42px] w-full text-sm"
      />

      {isLoading ? (
        <Spinner />
      ) : !items.length ? (
        <Empty text="Aucun produit fini enregistré dans le catalogue stock." />
      ) : (
        <div className="flex flex-col gap-2">
          {items
            .filter((it) => {
              const q = searchStock.trim().toLowerCase();
              if (!q) return true;
              return `${it.article} ${it.couleur ?? ''} ${it.taille ?? ''} ${it.emplacement ?? ''}`
                .toLowerCase()
                .includes(q);
            })
            .map((it) => {
              const low = it.quantite_dispo <= it.seuil_alerte;
              return (
                <Card key={it.id} className={`flex flex-wrap items-center justify-between gap-2 p-3.5 text-sm ${low ? 'border-2 border-brand' : ''}`}>
                  <div>
                    <div className="font-bold text-ink">
                      <span className="capitalize">{it.article}</span>
                      {it.couleur ? ` · ${it.couleur}` : ''}
                      {it.taille ? ` · T. ${it.taille}` : ''}
                    </div>
                    <div className="mt-0.5 text-xs text-gray-500">
                      {it.emplacement ? `📍 ${it.emplacement} · ` : ''}
                      Seuil alerte : {it.seuil_alerte} pcs
                      {low && <span className="ml-2 font-bold text-brand">⚠ Stock bas</span>}
                    </div>
                  </div>
                  {canEditStock ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => adjustQty.mutate({ item: it, delta: -1 })}
                        className="h-9 w-9 rounded border border-gray-300 bg-white font-bold hover:border-brand"
                      >
                        −
                      </button>
                      <span className={`min-w-[54px] text-center text-base font-bold ${low ? 'text-brand' : 'text-ink'}`}>
                        {it.quantite_dispo}
                      </span>
                      <button
                        type="button"
                        onClick={() => adjustQty.mutate({ item: it, delta: 1 })}
                        className="h-9 w-9 rounded border border-gray-300 bg-white font-bold hover:border-brand"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (confirm('Supprimer ce produit fini du stock ?')) deleteItem.mutate(it.id);
                        }}
                        className="ml-1 h-9 rounded border border-gray-200 px-2.5 text-xs text-gray-500 hover:border-brand hover:text-brand"
                      >
                        ✕
                      </button>
                    </div>
                  ) : (
                    <span className={`rounded-full px-3 py-1 text-sm font-bold ${low ? 'bg-red-50 text-brand' : 'bg-green-100 text-green-800'}`}>
                      {it.quantite_dispo} pcs
                    </span>
                  )}
                </Card>
              );
            })}
        </div>
      )}
    </div>
  );
}

export default function ReservationsStock() {
  const { hasAnyRole } = useAuth();
  const canEditStock = hasAnyRole(['admin', 'responsable', 'ordo', 'responsable_stock']);
  const [tab, setTab] = useState<'reservations' | 'catalogue'>(() => (canEditStock ? 'reservations' : 'catalogue'));
  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          !canEditStock ? (
            <Link
              to="/etape/semi_fini"
              className="flex min-h-[36px] items-center rounded-md border border-gray-300 bg-white px-3 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
            >
              Stock Semi-fini →
            </Link>
          ) : undefined
        }
      >
        {canEditStock ? 'Produits finis & Réservations' : 'Stock Produits Finis & Réservations (lecture seule)'}
      </PageTitle>
      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'catalogue', label: 'Stock Produits Finis' },
          { v: 'reservations', label: 'Réservations par commande' },
        ]}
      />
      {tab === 'reservations' ? <ReservationsStockPanel /> : <CatalogueProduitsFinis />}
    </div>
  );
}
