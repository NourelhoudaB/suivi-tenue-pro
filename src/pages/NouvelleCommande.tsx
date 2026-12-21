import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { DESTINATION_LABELS, hasBroderie, hasDTF, ROLE_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS, STATUT_LIGNE_CLASSES, STATUT_LIGNE_LABELS } from '../lib/constants';
import { computeCommandeDetailedProgress, computeCommandeProgress, todayDateStr, useCommandeImages } from '../lib/planJour';
import { formatDate, formatDateTime } from '../lib/format';
import type { ProduitFiniStock, ReservationStock, StatutLigne, TacheJour, TypeLigne } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import ImagePicker, { ImageThumbs, type PickedImage } from '../components/ImagePicker';
import { LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { useToast } from '../components/Toast';

type TypeMarquage = 'DTF' | 'Broderie' | 'Broderie + DTF' | 'Sans marquage';

const TAILLES_RAPIDES = ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'T1', 'T2', 'T3', 'Standard'];
const EMPLACEMENTS = ['Cœur / Poitrine', 'Dos', 'Manche G', 'Manche D', 'Col', 'Poche'];
const LAST_COMMERCIAL_KEY = 'stp_last_commercial_nom';

interface OrderLineDraft {
  taille: string;
  couleur: string;
  quantite: number;
}

interface ArticleDraft {
  key: string;
  typeLigne: TypeLigne;
  modeleNom: string;
  taille: string;
  couleur: string;
  qte: number;
  lines: OrderLineDraft[];
  marquage: TypeMarquage;
  produitFini: boolean;
  emplacements: string[];
  texteLogo: string;
  dimensionsLogo: string;
  notesPerso: string;
  images: PickedImage[];
}

function createEmptyArticle(): ArticleDraft {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    typeLigne: 'personnalise',
    modeleNom: '',
    taille: 'M',
    couleur: 'Noir',
    qte: 5,
    lines: [],
    marquage: 'DTF',
    produitFini: false,
    emplacements: ['Cœur / Poitrine'],
    texteLogo: '',
    dimensionsLogo: '',
    notesPerso: '',
    images: [],
  };
}

function getArticleLines(a: ArticleDraft): OrderLineDraft[] {
  if (a.lines.length > 0) return a.lines;
  return [{ taille: a.taille.trim() || 'U', couleur: a.couleur.trim() || 'Standard', quantite: Math.max(1, a.qte) }];
}

function getArticleTotal(a: ArticleDraft): number {
  return a.lines.length > 0 ? a.lines.reduce((s, l) => s + l.quantite, 0) : Math.max(1, a.qte);
}

function buildArticleResume(a: ArticleDraft): string {
  return [
    a.marquage,
    a.marquage !== 'Sans marquage' && a.emplacements.length ? `Emplacement : ${a.emplacements.join(', ')}` : '',
    a.texteLogo.trim() ? `Texte/Logo : ${a.texteLogo.trim()}` : '',
    a.dimensionsLogo.trim() ? `Dim : ${a.dimensionsLogo.trim()}` : '',
    a.notesPerso.trim() ? a.notesPerso.trim() : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

interface ParsedNoteArticle {
  nom: string;
  marquage?: string;
  emplacement?: string;
  logo?: string;
  dim?: string;
  autres: string[];
}

function parseOrderNotes(notes: string | null): { urgence: string | null; items: ParsedNoteArticle[] } {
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
          item.logo = seg.replace(/^texte\/logo\s*:\s*/i, '').trim();
        } else if (/^dim\s*:/i.test(seg)) {
          item.dim = seg.replace(/^dim\s*:\s*/i, '').trim();
        } else {
          item.autres.push(seg);
        }
      }
    }
    items.push(item);
  }
  return { urgence, items };
}

interface CommandeRow {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  statut: string;
  notes: string | null;
  commercial_nom: string | null;
  created_by?: string | null;
  chaine_production?: string | null;
  last_update_at?: string | null;
  last_update_by?: string | null;
  last_update_role?: string | null;
  last_update_summary?: string | null;
  created_at: string;
  clients?: { nom: string; telephone: string | null };
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    expedie?: boolean;
    type_ligne?: TypeLigne;
    statut_ligne?: StatutLigne;
    qte_reservee?: number;
    qte_manquante?: number;
    modeles?: { nom: string };
  }[];
}

function findMatchingStock(
  produitsFinis: ProduitFiniStock[],
  article: string,
  couleur: string,
  taille: string,
): number | null {
  const a = article.trim().toLowerCase();
  if (!a) return null;
  const c = couleur.trim().toLowerCase();
  const t = taille.trim().toLowerCase();
  const exact = produitsFinis.filter(
    (p) =>
      p.article.trim().toLowerCase() === a &&
      (!c || p.couleur.trim().toLowerCase() === c) &&
      (!t || p.taille.trim().toLowerCase() === t),
  );
  if (exact.length > 0) return exact.reduce((s, p) => s + p.quantite_dispo, 0);
  const partial = produitsFinis.filter(
    (p) =>
      (p.article.trim().toLowerCase().includes(a) || a.includes(p.article.trim().toLowerCase())) &&
      (!c || p.couleur.trim().toLowerCase() === c) &&
      (!t || p.taille.trim().toLowerCase() === t),
  );
  if (partial.length > 0) return partial.reduce((s, p) => s + p.quantite_dispo, 0);
  return 0;
}

export default function NouvelleCommande() {
  const { hasAnyRole, hasRole } = useAuth();
  const canMarkStock = hasAnyRole(['admin', 'responsable', 'responsable_stock']);
  const isCommercial = hasRole('commercial');
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'form' | 'liste'>('form');

  // 1. Client, Commercial & délai
  const [clientNom, setClientNom] = useState('');
  const [clientTel, setClientTel] = useState('');
  const [commercialNom, setCommercialNom] = useState(() => localStorage.getItem(LAST_COMMERCIAL_KEY) ?? '');
  const [dateLivraison, setDateLivraison] = useState('');
  const [noteUrgence, setNoteUrgence] = useState('');

  // 2. Articles multiples (chacun avec ses propres tailles/couleurs/personnalisation/photos)
  const [articles, setArticles] = useState<ArticleDraft[]>(() => [createEmptyArticle()]);

  // Filtres onglet Liste
  const [search, setSearch] = useState('');
  const [commercialFilter, setCommercialFilter] = useState<string>('all');

  // Édition d'une commande par le Commercial (si non dispatchée et aucune étape démarrée)
  const [editingCmdId, setEditingCmdId] = useState<string | null>(null);
  const [editDateLivraison, setEditDateLivraison] = useState('');
  const [editCommercialNom, setEditCommercialNom] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editLines, setEditLines] = useState<{ id: string; article: string; taille: string; couleur: string; quantite: number }[]>([]);
  const [openHistoryCmdId, setOpenHistoryCmdId] = useState<string | null>(null);

  const { data: clients = [] } = useQuery({
    queryKey: ['clients', 'list'],
    queryFn: async () => {
      const { data } = await supabase.from('clients').select('id, nom, telephone').order('nom');
      return (data ?? []) as { id: string; nom: string; telephone: string | null }[];
    },
  });

  const { data: orders = [], isLoading: loadingOrders } = useQuery({
    queryKey: ['commandes', 'personnalisees'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, statut, notes, commercial_nom, created_by, chaine_production, last_update_at, last_update_by, last_update_role, last_update_summary, created_at, clients(nom, telephone), commande_lignes(id, taille, couleur, quantite, expedie, type_ligne, statut_ligne, qte_reservee, qte_manquante, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as CommandeRow[];
    },
  });

  const { data: produitsFinis = [] } = useQuery({
    queryKey: ['produits_finis_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('produits_finis_stock')
        .select('*');
      if (error) return [] as ProduitFiniStock[];
      return (data ?? []) as ProduitFiniStock[];
    },
  });

  const orderIds = useMemo(() => orders.map((o) => o.id), [orders]);
  const { data: imagesByCmd } = useCommandeImages(orderIds);

  const { data: reservationsByCmd = {} } = useQuery({
    queryKey: ['reservations_stock', 'by_cmd', orderIds.join(',')],
    enabled: orderIds.length > 0 && tab === 'liste',
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reservations_stock')
        .select('id, commande_id, article, couleur, taille, quantite, statut, confirmation_stock, remarque, date_reservation')
        .in('commande_id', orderIds)
        .order('created_at', { ascending: false });
      if (error) return {} as Record<string, ReservationStock[]>;
      const map: Record<string, ReservationStock[]> = {};
      for (const r of (data ?? []) as unknown as ReservationStock[]) {
        if (!r.commande_id) continue;
        (map[r.commande_id] ??= []).push(r);
      }
      return map;
    },
  });

  const { data: tasksByCmd = {} } = useQuery({
    queryKey: ['commandes', 'tasks_lock_check', orderIds.join(',')],
    enabled: orderIds.length > 0 && tab === 'liste',
    queryFn: async () => {
      type MiniTask = Pick<
        TacheJour,
        'id' | 'commande_id' | 'role_cible' | 'assigne_a' | 'statut' | 'started_at' | 'modele' | 'tache_details' | 'last_update_at' | 'last_update_by' | 'last_update_role' | 'last_update_summary' | 'updated_at'
      >;
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, commande_id, role_cible, assigne_a, statut, started_at, modele, last_update_at, last_update_by, last_update_role, last_update_summary, updated_at, tache_details(extras)')
        .in('commande_id', orderIds)
        .order('created_at', { ascending: true });
      if (error) return {} as Record<string, MiniTask[]>;
      const map: Record<string, MiniTask[]> = {};
      for (const t of (data ?? []) as unknown as MiniTask[]) {
        if (!t.commande_id) continue;
        (map[t.commande_id] ??= []).push(t);
      }
      return map;
    },
  });

  const { data: cmdHistory = [], isLoading: loadingHistory } = useQuery({
    queryKey: ['commande_historique', openHistoryCmdId],
    enabled: !!openHistoryCmdId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('historique')
        .select('id, action, champ, ancienne_valeur, nouvelle_valeur, created_at, auteur:profiles!historique_user_id_fkey(full_name)')
        .eq('entite', 'commande')
        .eq('entite_id', openHistoryCmdId!)
        .order('created_at', { ascending: false })
        .limit(40);
      if (error) return [];
      return (data ?? []) as unknown as {
        id: string;
        action: string;
        champ: string | null;
        ancienne_valeur: string | null;
        nouvelle_valeur: string | null;
        created_at: string;
        auteur?: { full_name: string } | null;
      }[];
    },
  });

  function getCommercialEditStatus(c: CommandeRow): { editable: boolean; reason: string | null } {
    const tasks = tasksByCmd[c.id] ?? [];
    if (c.chaine_production || tasks.some((t) => t.assigne_a != null)) {
      return { editable: false, reason: 'Commande déjà dispatchée' };
    }
    const lines = c.commande_lignes ?? [];
    const anyLineStarted = lines.some(
      (l) => l.expedie || (l.statut_ligne != null && ['reserve', 'disponible', 'livre'].includes(l.statut_ligne)),
    );
    const anyTaskStarted = tasks.some((t) => t.statut !== 'a_faire' || t.started_at != null);
    if (c.statut !== 'a_faire' || anyTaskStarted || anyLineStarted) {
      return { editable: false, reason: 'Étape déjà démarrée' };
    }
    return { editable: true, reason: null };
  }

  function startEditCommande(c: CommandeRow) {
    setEditingCmdId(c.id);
    setEditDateLivraison(c.date_livraison ?? '');
    setEditCommercialNom(c.commercial_nom ?? '');
    setEditNotes(c.notes ?? '');
    setEditLines(
      (c.commande_lignes ?? []).map((l) => ({
        id: l.id,
        article: l.modeles?.nom ?? 'Article',
        taille: l.taille,
        couleur: l.couleur,
        quantite: l.quantite,
      })),
    );
  }

  const saveCommandeEdit = useMutation({
    mutationFn: async (c: CommandeRow) => {
      const { error: cmdErr } = await supabase
        .from('commandes')
        .update({
          date_livraison: editDateLivraison || null,
          commercial_nom: editCommercialNom.trim() || null,
          notes: editNotes.trim() || null,
        })
        .eq('id', c.id);
      if (cmdErr) throw cmdErr;

      const origById = new Map((c.commande_lignes ?? []).map((l) => [l.id, l]));
      for (const el of editLines) {
        const orig = origById.get(el.id);
        const cleanQte = Math.max(1, Math.floor(Number(el.quantite) || 1));
        const cleanTaille = el.taille.trim() || 'U';
        const cleanCouleur = el.couleur.trim() || 'Standard';
        if (
          !orig ||
          orig.taille !== cleanTaille ||
          orig.couleur !== cleanCouleur ||
          orig.quantite !== cleanQte
        ) {
          const { error: lErr } = await supabase
            .from('commande_lignes')
            .update({ taille: cleanTaille, couleur: cleanCouleur, quantite: cleanQte })
            .eq('id', el.id);
          if (lErr) throw lErr;
        }
      }

      await recordLastUpdate(c.id, null, `Commercial : commande ${c.reference} modifiée`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['commande_historique'] });
      setEditingCmdId(null);
      toast('Commande modifiée et enregistrée dans l’historique ✔', 'ok');
    },
    onError: (e: Error) => {
      toast(
        e.message.includes('row-level security') || e.message.includes('policy')
          ? 'Modification bloquée : cette commande est déjà dispatchée ou démarrée.'
          : e.message,
        'err',
      );
    },
  });

  const commerciauxList = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) {
      const name = (o.commercial_nom ?? '').trim();
      if (name) set.add(name);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      const comm = (o.commercial_nom ?? '').trim();
      if (commercialFilter !== 'all' && comm.toLowerCase() !== commercialFilter.toLowerCase()) return false;
      if (!q) return true;
      const articlesTxt = (o.commande_lignes ?? []).map((l) => `${l.modeles?.nom ?? ''} ${l.taille} ${l.couleur}`).join(' ');
      return `${o.reference} ${o.clients?.nom ?? ''} ${comm} ${o.notes ?? ''} ${articlesTxt}`.toLowerCase().includes(q);
    });
  }, [orders, search, commercialFilter]);

  function updateArticle(idx: number, patch: Partial<ArticleDraft>) {
    setArticles((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  }

  function toggleArticleEmplacement(idx: number, emp: string) {
    setArticles((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        const exists = a.emplacements.includes(emp);
        return { ...a, emplacements: exists ? a.emplacements.filter((x) => x !== emp) : [...a.emplacements, emp] };
      }),
    );
  }

  function addArticleLine(idx: number) {
    setArticles((prev) =>
      prev.map((a, i) => {
        if (i !== idx || !a.taille.trim()) return a;
        return {
          ...a,
          lines: [...a.lines, { taille: a.taille.trim(), couleur: a.couleur.trim() || 'Standard', quantite: Math.max(1, a.qte) }],
        };
      }),
    );
  }

  function removeArticleLine(idx: number, lineIdx: number) {
    setArticles((prev) =>
      prev.map((a, i) => (i === idx ? { ...a, lines: a.lines.filter((_, li) => li !== lineIdx) } : a)),
    );
  }

  const submit = useMutation({
    mutationFn: async () => {
      if (!clientNom.trim()) throw new Error('Indiquez le nom du client');
      if (clientNom.trim().toLowerCase() === 'stock') throw new Error('« Stock » n\'est pas un client valide');
      if (!commercialNom.trim()) throw new Error('Indiquez le nom du commercial');
      if (articles.length === 0) throw new Error('Ajoutez au moins un article');
      for (let i = 0; i < articles.length; i++) {
        if (!articles[i].modeleNom.trim()) {
          throw new Error(`Indiquez le modèle / article pour l'article #${i + 1}`);
        }
      }

      const commName = commercialNom.trim();
      localStorage.setItem(LAST_COMMERCIAL_KEY, commName);

      // 1. Client (existant ou nouveau)
      let clientId = clients.find((c) => c.nom.toLowerCase() === clientNom.trim().toLowerCase())?.id;
      if (!clientId) {
        const { data: cIns, error: cErr } = await supabase
          .from('clients')
          .insert({ nom: clientNom.trim(), telephone: clientTel.trim() || null })
          .select('id')
          .single();
        if (cErr) throw cErr;
        clientId = cIns.id;
      } else if (clientTel.trim()) {
        await supabase.from('clients').update({ telephone: clientTel.trim() }).eq('id', clientId);
      }

      // 2. Résumé global de la commande (regroupant tous les articles et leurs détails)
      const orderNotesParts = articles.map((a) => {
        const r = buildArticleResume(a);
        return `${a.modeleNom.trim()}${r ? ` (${r})` : ''}`;
      });
      if (noteUrgence.trim()) orderNotesParts.push(`Urgence : ${noteUrgence.trim()}`);
      const orderNotes = orderNotesParts.join(' | ');

      const today = todayDateStr();
      const ref = `CMD-${today.replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;

      // 3. Créer la commande
      const { data: cmd, error: cmdErr } = await supabase
        .from('commandes')
        .insert({
          reference: ref,
          client_id: clientId,
          date_commande: today,
          date_livraison: dateLivraison || null,
          statut: 'a_faire',
          notes: orderNotes,
          commercial_nom: commName,
        })
        .select('id')
        .single();
      if (cmdErr) throw cmdErr;

      // Collecter toutes les images de la commande pour qu'elles soient visibles partout (Manager + tous les rôles)
      const allCommandeImages: PickedImage[] = [];
      const seenImgUrls = new Set<string>();
      for (const a of articles) {
        for (const im of a.images) {
          if (im.url && !seenImgUrls.has(im.url)) {
            seenImgUrls.add(im.url);
            allCommandeImages.push(im);
          }
        }
      }
      if (allCommandeImages.length > 0) {
        const { error: cmdImgErr } = await supabase.from('task_images').insert(
          allCommandeImages.map((im) => ({
            tache_id: null,
            commande_id: cmd.id,
            source: im.source,
            url: im.url,
            titre: im.titre,
            produit_url: im.produit_url ?? null,
          })),
        );
        if (cmdImgErr) throw cmdImgErr;
      }

      // 4. Pour chaque article : modèle + lignes commande + tâche production + détails + photos
      for (const a of articles) {
        const nomArticle = a.modeleNom.trim();
        const finalLines = getArticleLines(a);
        const isStandard = a.typeLigne === 'standard';
        const code =
          nomArticle
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 24) || 'MOD';

        let modeleId: string;
        const { data: existingMod } = await supabase.from('modeles').select('id').eq('code', code).maybeSingle();
        if (existingMod?.id) {
          modeleId = existingMod.id;
        } else {
          const { data: mIns, error: mErr } = await supabase
            .from('modeles')
            .insert({ code, nom: nomArticle })
            .select('id')
            .single();
          if (mErr) throw mErr;
          modeleId = mIns.id;
        }

        const { data: insertedLignes, error: lErr } = await supabase
          .from('commande_lignes')
          .insert(
            finalLines.map((l) => ({
              commande_id: cmd.id,
              modele_id: modeleId,
              taille: l.taille,
              couleur: l.couleur,
              quantite: l.quantite,
              type_ligne: a.typeLigne,
              statut_ligne: isStandard ? 'a_reserver' : 'en_production',
            })),
          )
          .select('id');
        if (lErr) throw lErr;

        const articleResume = [buildArticleResume(a), noteUrgence.trim() ? `Urgence : ${noteUrgence.trim()}` : '']
          .filter(Boolean)
          .join(' · ');
        const totalQte = finalLines.reduce((s, l) => s + l.quantite, 0);
        const couleurs = [...new Set(finalLines.map((l) => l.couleur))].join(' / ');

        // Déterminer les rôles initiaux selon le type de ligne (Standard vs Personnalisé) et le marquage
        const targetRoles: ('modeliste' | 'responsable_picage' | 'responsable_impression')[] = [];
        if (!isStandard && !a.produitFini) targetRoles.push('modeliste');
        if (hasBroderie(a.marquage)) targetRoles.push('responsable_picage');
        if (hasDTF(a.marquage)) targetRoles.push('responsable_impression');

        // Attacher uniquement les images propres à cet article (ne pas mélanger les images d'autres articles)
        const imagesToAttach = a.images;
        const firstLigneId = insertedLignes?.[0]?.id ?? '';

        for (const targetRole of targetRoles) {
          const { data: tache, error: tErr } = await supabase
            .from('taches_jour')
            .insert({
              date: today,
              role_cible: targetRole,
              commande_id: cmd.id,
              modele: nomArticle,
              titre: `${nomArticle} – ${clientNom.trim()}`,
              instructions: articleResume,
              priorite: noteUrgence.trim() ? 'haute' : 'normale',
              statut: 'a_faire',
              origine: 'manuelle',
              type_travail: 'fabrication',
            })
            .select('id')
            .single();
          if (tErr) throw tErr;

          if (tache?.id) {
            const { error: detErr } = await supabase.from('tache_details').insert({
              tache_id: tache.id,
              tissu_couleur: couleurs,
              tailles: finalLines.map((l) => ({ taille: `${l.taille} (${l.couleur})`, quantite: l.quantite })),
              quantite_prevue: totalQte,
              extras: {
                client_nom: clientNom.trim(),
                client_tel: clientTel.trim(),
                commercial_nom: commName,
                commande_ref: ref,
                ...(firstLigneId ? { commande_ligne_id: firstLigneId } : {}),
                type_ligne: a.typeLigne,
                type_marquage: a.marquage,
                produit_fini: canMarkStock && a.produitFini ? '1' : '',
                broderie_provenance: canMarkStock && a.produitFini ? 'stock' : 'etiquetage',
                emplacements: a.marquage !== 'Sans marquage' ? a.emplacements.join(', ') : '',
                texte_logo: a.texteLogo.trim(),
                dimensions_logo: a.dimensionsLogo.trim(),
                date_max: noteUrgence.trim() || (dateLivraison ? `Livraison ${dateLivraison.split('-').reverse().join('/')}` : ''),
                rque: a.notesPerso.trim(),
              },
            });
            if (detErr) throw detErr;

            if (imagesToAttach.length) {
              const { error: imgErr } = await supabase.from('task_images').insert(
                imagesToAttach.map((im) => ({
                  tache_id: tache.id,
                  commande_id: cmd.id,
                  source: im.source,
                  url: im.url,
                  titre: im.titre,
                  produit_url: im.produit_url ?? null,
                })),
              );
              if (imgErr) throw imgErr;
            }
          }
        }
      }

      return { ref, nbArticles: articles.length };
    },
    onSuccess: ({ ref, nbArticles }) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['a_expedier'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['clients'] });
      toast(`Commande ${ref} (${nbArticles} article${nbArticles > 1 ? 's' : ''}) enregistrée ✔`, 'ok');
      setClientNom('');
      setClientTel('');
      setDateLivraison('');
      setNoteUrgence('');
      setArticles([createEmptyArticle()]);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const totalCommandeQte = articles.reduce((s, a) => s + getArticleTotal(a), 0);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Commandes personnalisées</PageTitle>

      <div className="grid grid-cols-2 gap-1.5 rounded bg-surface p-1">
        <button
          type="button"
          onClick={() => setTab('form')}
          className={`min-h-[44px] rounded px-2 text-xs font-semibold transition-colors sm:text-sm ${
            tab === 'form' ? 'bg-brand text-white shadow-sm' : 'text-ink hover:bg-white'
          }`}
        >
          + Nouvelle commande
        </button>
        <button
          type="button"
          onClick={() => setTab('liste')}
          className={`min-h-[44px] rounded px-2 text-xs font-semibold transition-colors sm:text-sm ${
            tab === 'liste' ? 'bg-brand text-white shadow-sm' : 'text-ink hover:bg-white'
          }`}
        >
          Liste ({orders.length})
        </button>
      </div>

      {tab === 'form' ? (
        <div className="flex flex-col gap-5">
          {/* Étape 1 : Client, Commercial & Délais */}
          <Card className="flex flex-col gap-4 p-5">
            <div className="flex items-center justify-between gap-2 border-b border-gray-200 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">1</span>
                <h2 className="font-serif text-base font-bold text-ink">Informations commande</h2>
              </div>
              <span className="text-xs text-gray-500">* champs obligatoires</span>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">Nom du client *</label>
                <Input
                  list="clients-datalist"
                  placeholder="Ex: Hôtel Atlas…"
                  value={clientNom}
                  onChange={(e) => {
                    const val = e.target.value;
                    setClientNom(val);
                    const found = clients.find((c) => c.nom.toLowerCase() === val.trim().toLowerCase());
                    if (found?.telephone && !clientTel) setClientTel(found.telephone);
                  }}
                  className="!min-h-[44px] w-full text-sm"
                />
                <datalist id="clients-datalist">
                  {clients.filter((c) => c.nom.trim().toLowerCase() !== 'stock').map((c) => <option key={c.id} value={c.nom} />)}
                </datalist>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">Téléphone client</label>
                <Input placeholder="Ex: 98 000 000" value={clientTel} onChange={(e) => setClientTel(e.target.value)} className="!min-h-[44px] w-full text-sm" />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">Commercial responsable *</label>
                <Input
                  list="commerciaux-datalist"
                  placeholder="Nom du commercial"
                  value={commercialNom}
                  onChange={(e) => setCommercialNom(e.target.value)}
                  className="!min-h-[44px] w-full text-sm"
                />
                <datalist id="commerciaux-datalist">
                  {commerciauxList.map((name) => <option key={name} value={name} />)}
                </datalist>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">Date de livraison prévue</label>
                <Input type="date" value={dateLivraison} onChange={(e) => setDateLivraison(e.target.value)} className="!min-h-[44px] w-full text-sm" />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">Note délai / urgence</label>
                <Input placeholder="Ex: Date max 14 déc." value={noteUrgence} onChange={(e) => setNoteUrgence(e.target.value)} className="!min-h-[44px] w-full text-sm" />
              </div>
            </div>
          </Card>

          {/* Étape 2 : Articles & Personnalisation */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">2</span>
                <h2 className="font-serif text-sm font-bold text-ink">
                  Articles de la commande ({articles.length})
                </h2>
              </div>
              <span className="text-xs font-semibold text-gray-500">Total : {totalCommandeQte} pcs</span>
            </div>

            {articles.map((art, idx) => {
              const artTotal = art.lines.reduce((s, l) => s + l.quantite, 0);
              return (
                <Card key={art.key} className="overflow-hidden border-l-4 border-brand p-0">
                  {/* En-tête de l'article */}
                  <div className="flex items-center justify-between gap-2 border-b border-gray-200 bg-surface px-4 py-2.5">
                    <div className="min-w-0 font-serif text-sm font-bold text-ink">
                      Article #{idx + 1}
                      {art.modeleNom.trim() ? <span className="font-sans font-normal text-gray-600"> · {art.modeleNom.trim()}</span> : ''}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-bold text-brand">
                        {getArticleTotal(art)} pcs
                      </span>
                      {articles.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setArticles((p) => p.filter((_, i) => i !== idx))}
                          className="rounded border border-red-200 bg-white px-2 py-0.5 text-xs font-semibold text-brand hover:bg-red-50"
                        >
                          Supprimer
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-4 p-4">
                    {/* Type de ligne : Standard (stock fini) vs Personnalisé (Modélisation) */}
                    <div className="flex flex-col gap-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                        Type d'article
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 rounded bg-surface p-1">
                        <button
                          type="button"
                          onClick={() => updateArticle(idx, { typeLigne: 'standard', produitFini: false })}
                          className={`min-h-[40px] rounded px-2 text-xs font-semibold transition-colors ${
                            art.typeLigne === 'standard' ? 'bg-blue-700 text-white shadow-sm' : 'bg-white text-ink hover:bg-gray-50'
                          }`}
                        >
                          📦 Standard
                        </button>
                        <button
                          type="button"
                          onClick={() => updateArticle(idx, { typeLigne: 'personnalise', produitFini: false })}
                          className={`min-h-[40px] rounded px-2 text-xs font-semibold transition-colors ${
                            art.typeLigne === 'personnalise' ? 'bg-brand text-white shadow-sm' : 'bg-white text-ink hover:bg-gray-50'
                          }`}
                        >
                          ✂ Personnalisé (Modélisation)
                        </button>
                      </div>
                    </div>

                    {/* Photo / Produit catalogue en haut (auto-remplissage ou saisie manuelle ci-dessous) */}
                    <div className="rounded-lg border border-gray-200 bg-surface/40 p-3">
                      <ImagePicker
                        key={`${art.key}-${art.typeLigne}`}
                        defaultTab={art.typeLigne === 'standard' ? 'catalogue' : 'upload'}
                        images={art.images}
                        onChange={(imgs) => updateArticle(idx, { images: imgs })}
                        onSelectProductTitle={(title) =>
                          updateArticle(idx, { modeleNom: art.modeleNom || title })
                        }
                        onSelectCatalogueProduct={(prod, chosenColor) =>
                          updateArticle(idx, {
                            modeleNom: prod.titre,
                            couleur: chosenColor || prod.couleurs?.[0] || art.couleur,
                            taille: prod.tailles?.[0] || art.taille,
                          })
                        }
                      />
                    </div>

                    {/* A. Modèle & Quantités */}
                    <div className="flex flex-col gap-2.5">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-gray-600">Modèle / Article *</label>
                        <Input
                          placeholder="Ex: Hoodie, Veste, Polo…"
                          value={art.modeleNom}
                          onChange={(e) => updateArticle(idx, { modeleNom: e.target.value })}
                          className="w-full"
                        />
                      </div>

                      <div className="rounded border border-gray-200 bg-surface/70 p-3">
                        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                          Tailles, couleurs & quantités
                        </div>
                        <div className="mb-3 flex flex-wrap gap-1.5">
                          {TAILLES_RAPIDES.map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => updateArticle(idx, { taille: t })}
                              className={`min-h-[36px] min-w-[40px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                                art.taille === t ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white text-ink hover:border-brand'
                              }`}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[88px_1fr_auto_auto] sm:items-center">
                          <Input
                            value={art.taille}
                            onChange={(e) => updateArticle(idx, { taille: e.target.value })}
                            placeholder="Taille"
                            className="!min-h-[40px] w-full text-xs"
                          />
                          <Input
                            value={art.couleur}
                            onChange={(e) => updateArticle(idx, { couleur: e.target.value })}
                            placeholder="Couleur"
                            className="!min-h-[40px] w-full text-xs"
                          />
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateArticle(idx, { qte: Math.max(1, art.qte - 1) })}
                              className="h-10 w-10 rounded border border-gray-300 bg-white text-base font-bold text-ink hover:border-brand"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min={1}
                              value={art.qte}
                              onChange={(e) => updateArticle(idx, { qte: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                              className="h-10 w-14 rounded border border-gray-300 bg-white text-center text-sm font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            />
                            <button
                              type="button"
                              onClick={() => updateArticle(idx, { qte: art.qte + 1 })}
                              className="h-10 w-10 rounded border border-gray-300 bg-white text-base font-bold text-ink hover:border-brand"
                            >
                              +
                            </button>
                          </div>
                          <Btn type="button" variant="ghost" onClick={() => addArticleLine(idx)} className="!min-h-[40px] w-full text-xs sm:w-auto">
                            + Ligne
                          </Btn>
                        </div>

                        {art.lines.length > 0 && (
                          <div className="mt-2.5 flex flex-col gap-1 border-t border-gray-200 pt-2">
                            {art.lines.map((l, li) => {
                              const dispo = art.typeLigne === 'standard'
                                ? findMatchingStock(produitsFinis, art.modeleNom, l.couleur, l.taille)
                                : null;
                              const rupture = dispo !== null && dispo < l.quantite;
                              return (
                                <div key={li} className="flex items-center justify-between gap-2 rounded border border-gray-100 bg-white px-2.5 py-1.5 text-xs">
                                  <span className="flex flex-wrap items-center gap-1.5">
                                    <strong>{l.quantite} × {l.taille}</strong> — {l.couleur}
                                    {art.typeLigne === 'standard' && dispo !== null && (
                                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${rupture ? 'bg-red-50 text-brand' : 'bg-green-100 text-green-800'}`}>
                                        {rupture ? `⚠ En rupture (stock : ${dispo})` : `Stock dispo : ${dispo}`}
                                      </span>
                                    )}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => removeArticleLine(idx, li)}
                                    className="font-bold text-brand"
                                  >
                                    ✕
                                  </button>
                                </div>
                              );
                            })}
                            <div className="pt-1 text-right text-xs font-bold text-ink">Sous-total : {artTotal} pièce(s)</div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* B. Personnalisation */}
                    <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                        Personnalisation & provenance
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 rounded bg-surface p-1 sm:grid-cols-4">
                        {(['DTF', 'Broderie', 'Broderie + DTF', 'Sans marquage'] as TypeMarquage[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => updateArticle(idx, { marquage: m })}
                            className={`min-h-[40px] rounded px-2 text-xs font-semibold transition-colors ${
                              art.marquage === m ? 'bg-brand text-white shadow-sm' : 'bg-white text-ink hover:bg-gray-50'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>

                      {canMarkStock && (
                        <label className="flex items-center gap-2 rounded border border-gray-200 bg-surface/60 px-3 py-2 text-xs font-semibold text-ink">
                          <input
                            type="checkbox"
                            checked={art.produitFini}
                            onChange={(e) => updateArticle(idx, { produitFini: e.target.checked })}
                            className="h-4 w-4 accent-red-600"
                          />
                          Produit fini depuis stock (ex: polo, veste — sans passage par coupe)
                        </label>
                      )}

                      {art.marquage !== 'Sans marquage' && (
                        <>
                          <div>
                            <div className="mb-1 text-[11px] font-semibold text-gray-600">Emplacement(s)</div>
                            <div className="flex flex-wrap gap-1.5">
                              {EMPLACEMENTS.map((emp) => {
                                const active = art.emplacements.includes(emp);
                                return (
                                  <button
                                    key={emp}
                                    type="button"
                                    onClick={() => toggleArticleEmplacement(idx, emp)}
                                    className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                                      active ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink hover:border-ink'
                                    }`}
                                  >
                                    {active ? '✔ ' : ''}
                                    {emp}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid gap-2.5 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-gray-600">Texte / Nom du logo</label>
                              <Input
                                placeholder="Nom ou texte à personnaliser"
                                value={art.texteLogo}
                                onChange={(e) => updateArticle(idx, { texteLogo: e.target.value })}
                                className="w-full"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-gray-600">Dimensions / Couleurs fil</label>
                              <Input
                                placeholder="Ex: Dos 25cm, Or"
                                value={art.dimensionsLogo}
                                onChange={(e) => updateArticle(idx, { dimensionsLogo: e.target.value })}
                                className="w-full"
                              />
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    {/* C. Notes & Photos */}
                    <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-gray-600">Détails & remarques spécifiques</label>
                        <textarea
                          rows={2}
                          placeholder="Tissu spécial, coupe, finitions, emballage…"
                          value={art.notesPerso}
                          onChange={(e) => updateArticle(idx, { notesPerso: e.target.value })}
                          className="w-full rounded border border-gray-300 p-2.5 text-sm"
                        />
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}

            <Btn
              type="button"
              variant="ghost"
              onClick={() => setArticles((p) => [...p, createEmptyArticle()])}
              className="border-dashed border-brand text-brand"
              block
            >
              + Ajouter un autre article à cette commande
            </Btn>
          </div>

          {/* Étape 3 : Récapitulatif & Enregistrement */}
          <Card className="flex flex-col gap-3 border-2 border-gray-200 bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-xs font-bold text-white">3</span>
                <span className="font-semibold text-ink">
                  Récapitulatif : <strong>{articles.length}</strong> article{articles.length > 1 ? 's' : ''}
                  {clientNom.trim() ? ` · ${clientNom.trim()}` : ''}
                </span>
              </div>
              <span className="rounded-full bg-brand px-3 py-1 text-xs font-bold text-white">
                Total : {totalCommandeQte} pièce(s)
              </span>
            </div>
            <Btn disabled={submit.isPending} onClick={() => submit.mutate()} block>
              {submit.isPending ? 'Enregistrement…' : '✔ Enregistrer la commande personnalisée'}
            </Btn>
          </Card>
        </div>
      ) : (
        /* Onglet 2 : Liste organisée des commandes personnalisées */
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-3 p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                type="search"
                placeholder="Rechercher client, commercial, référence…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="!min-h-[42px] w-full flex-1 text-xs"
              />
              <div className="flex shrink-0 items-center justify-center gap-2 rounded bg-surface px-3 py-2 text-xs font-semibold text-ink">
                <span>{filteredOrders.length} cmd</span>
                <span className="text-gray-300">|</span>
                <span className="text-brand">
                  {filteredOrders.reduce((sum, o) => sum + (o.commande_lignes ?? []).reduce((s, l) => s + l.quantite, 0), 0)} pcs
                </span>
              </div>
            </div>

            {commerciauxList.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setCommercialFilter('all')}
                  className={`min-h-[34px] shrink-0 rounded-full border px-3 text-xs font-semibold ${
                    commercialFilter === 'all' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                  }`}
                >
                  Tous ({orders.length})
                </button>
                {commerciauxList.map((name) => {
                  const cnt = orders.filter((o) => (o.commercial_nom ?? '').trim().toLowerCase() === name.toLowerCase()).length;
                  const active = commercialFilter.toLowerCase() === name.toLowerCase();
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setCommercialFilter(name)}
                      className={`min-h-[34px] shrink-0 rounded-full border px-3 text-xs font-semibold ${
                        active ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                      }`}
                    >
                      👤 {name} ({cnt})
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {loadingOrders ? (
            <Spinner />
          ) : !filteredOrders.length ? (
            <Empty text="Aucune commande personnalisée enregistrée." />
          ) : (
            <div className="flex flex-col gap-3.5">
              {filteredOrders.map((c) => {
                const linesList = c.commande_lignes ?? [];
                const total = linesList.reduce((s, l) => s + l.quantite, 0);
                const stdCount = linesList.filter((l) => l.type_ligne === 'standard').length;
                const persoCount = linesList.length - stdCount;
                const cmdTypeLabel =
                  stdCount > 0 && persoCount > 0 ? 'Mixte' : stdCount > 0 ? 'Standard' : 'Personnalisée';
                const cmdTypeCls =
                  stdCount > 0 && persoCount > 0
                    ? 'bg-purple-100 text-purple-900'
                    : stdCount > 0
                      ? 'bg-blue-100 text-blue-900'
                      : 'bg-amber-100 text-amber-900';
                const cmdImages = imagesByCmd?.[c.id] ?? [];

                const byArticle = new Map<string, NonNullable<CommandeRow['commande_lignes']>>();
                for (const l of linesList) {
                  const key = l.modeles?.nom ?? 'Article';
                  byArticle.set(key, [...(byArticle.get(key) ?? []), l]);
                }
                const parsedNotes = parseOrderNotes(c.notes);
                const editStatus = getCommercialEditStatus(c);
                const cmdTasks = tasksByCmd[c.id] ?? [];
                const progress = computeCommandeProgress(cmdTasks, linesList);
                const detailed = computeCommandeDetailedProgress(cmdTasks, linesList, c.chaine_production);
                const isPendingDispatch =
                  !c.chaine_production &&
                  c.statut === 'a_faire' &&
                  cmdTasks.length === 0;
                const latestTaskUpdate = [...cmdTasks]
                  .filter((t) => t.last_update_at || t.updated_at)
                  .sort((a, b) => (b.last_update_at || b.updated_at).localeCompare(a.last_update_at || a.updated_at))[0];
                const useTaskUpd = Boolean(
                  latestTaskUpdate &&
                  (!c.last_update_at || (latestTaskUpdate.last_update_at || latestTaskUpdate.updated_at) > c.last_update_at),
                );
                const effectiveUpdAt = useTaskUpd ? (latestTaskUpdate!.last_update_at || latestTaskUpdate!.updated_at) : c.last_update_at;
                const effectiveUpdBy = useTaskUpd ? latestTaskUpdate!.last_update_by : c.last_update_by;
                const effectiveUpdRole = useTaskUpd ? latestTaskUpdate!.last_update_role : c.last_update_role;
                const effectiveUpdSummary = useTaskUpd ? latestTaskUpdate!.last_update_summary : c.last_update_summary;
                const isEditingThis = editingCmdId === c.id;
                const isHistoryOpen = openHistoryCmdId === c.id;
                const cmdRes = reservationsByCmd[c.id] ?? [];
                const totalReservePcs = linesList.reduce(
                  (s, l) =>
                    s +
                    (l.qte_reservee && l.qte_reservee > 0
                      ? l.qte_reservee
                      : l.statut_ligne === 'reserve' || l.statut_ligne === 'disponible'
                        ? l.quantite
                        : 0),
                  0,
                );
                const totalRupturePcs = linesList.reduce(
                  (s, l) =>
                    s +
                    (l.qte_manquante && l.qte_manquante > 0
                      ? l.qte_manquante
                      : l.statut_ligne === 'en_rupture' || l.statut_ligne === 'reassort_en_cours'
                        ? l.quantite
                        : 0),
                  0,
                );
                const totalNonReservePcs = Math.max(0, total - totalReservePcs - totalRupturePcs);

                return (
                  <Card key={c.id} className="overflow-hidden border border-gray-200 p-0 text-sm shadow-sm">
                    {/* Bandeau d'en-tête : Client, Référence, Type, Total */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-ink px-4 py-3 text-white">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-serif text-lg font-bold capitalize leading-tight">
                            {c.clients?.nom ?? 'Client'}
                          </span>
                          <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${cmdTypeCls}`}>
                            {cmdTypeLabel}
                          </span>
                          {c.chaine_production && (
                            <span className="rounded bg-white/15 px-2 py-0.5 text-[11px] font-bold text-white ring-1 ring-white/25">
                              {DESTINATION_LABELS[c.chaine_production] ?? c.chaine_production}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-gray-300">
                          Référence : <span className="font-semibold text-white">{c.reference}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap shrink-0 items-center gap-2">
                        {parsedNotes.urgence && (
                          <span className="rounded bg-amber-400 px-2.5 py-1 text-xs font-bold text-ink">
                            ⚡ {parsedNotes.urgence}
                          </span>
                        )}
                        <span className="rounded-full bg-brand px-3.5 py-1 text-sm font-bold text-white">
                          {total} pcs
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                            progress.livree
                              ? 'border-green-400 bg-green-100 text-green-900'
                              : detailed.bloqueesCount > 0
                                ? 'border-red-300 bg-red-50 text-brand'
                                : isPendingDispatch
                                  ? 'border-gray-300 bg-gray-100 text-gray-700'
                                  : 'border-blue-300 bg-blue-50 text-blue-900'
                          }`}
                        >
                          {isPendingDispatch ? '⏳ En attente Ordo' : `📍 ${detailed.resume}`}
                        </span>
                        {isCommercial && editStatus.editable && (
                          <button
                            type="button"
                            onClick={() => (isEditingThis ? setEditingCmdId(null) : startEditCommande(c))}
                            className="rounded border border-white/40 bg-white px-2.5 py-1 text-xs font-bold text-ink hover:bg-amber-100"
                          >
                            {isEditingThis ? '✕ Fermer' : '✎ Modifier'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setOpenHistoryCmdId(isHistoryOpen ? null : c.id)}
                          className="rounded border border-white/25 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white hover:bg-white/20"
                        >
                          📜 Historique
                        </button>
                      </div>
                    </div>

                    {isCommercial && !editStatus.editable && editStatus.reason && (
                      <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-900">
                        🔒 Lecture seule — modification impossible : {editStatus.reason}.
                      </div>
                    )}

                    {/* Formulaire d'édition inline pour le Commercial (si éligible) */}
                    {isCommercial && editStatus.editable && isEditingThis && (
                      <div className="border-b border-brand/30 bg-brand/5 p-4">
                        <div className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">
                          Modifier la commande {c.reference}
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-gray-700">Commercial</label>
                            <Input
                              value={editCommercialNom}
                              onChange={(e) => setEditCommercialNom(e.target.value)}
                              className="!min-h-[38px] w-full text-sm"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-gray-700">Livraison prévue</label>
                            <Input
                              type="date"
                              value={editDateLivraison}
                              onChange={(e) => setEditDateLivraison(e.target.value)}
                              className="!min-h-[38px] w-full text-sm"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="mb-1 block text-xs font-semibold text-gray-700">Notes & détails</label>
                            <textarea
                              rows={2}
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              className="w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm text-ink"
                            />
                          </div>
                        </div>

                        {editLines.length > 0 && (
                          <div className="mt-3 flex flex-col gap-2">
                            <div className="text-xs font-semibold text-gray-700">Lignes articles (taille, couleur, quantité)</div>
                            <datalist id="edit-tailles-datalist">
                              {TAILLES_RAPIDES.map((t) => <option key={t} value={t} />)}
                            </datalist>
                            {editLines.map((el, li) => (
                              <div key={el.id} className="grid grid-cols-1 gap-2 rounded border border-gray-200 bg-white p-2 sm:grid-cols-12 sm:items-center">
                                <div className="text-xs font-bold capitalize text-ink sm:col-span-4">{el.article}</div>
                                <div className="sm:col-span-3">
                                  <Input
                                    list="edit-tailles-datalist"
                                    value={el.taille}
                                    onChange={(e) =>
                                      setEditLines((prev) =>
                                        prev.map((x, idx) => (idx === li ? { ...x, taille: e.target.value } : x)),
                                      )
                                    }
                                    placeholder="Taille"
                                    className="!min-h-[34px] w-full text-xs"
                                  />
                                </div>
                                <div className="sm:col-span-3">
                                  <Input
                                    value={el.couleur}
                                    onChange={(e) =>
                                      setEditLines((prev) =>
                                        prev.map((x, idx) => (idx === li ? { ...x, couleur: e.target.value } : x)),
                                      )
                                    }
                                    placeholder="Couleur"
                                    className="!min-h-[34px] w-full text-xs"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <Input
                                    type="number"
                                    min={1}
                                    value={el.quantite}
                                    onChange={(e) =>
                                      setEditLines((prev) =>
                                        prev.map((x, idx) => (idx === li ? { ...x, quantite: Number(e.target.value) } : x)),
                                      )
                                    }
                                    className="!min-h-[34px] w-full text-xs"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <Btn variant="ghost" onClick={() => setEditingCmdId(null)}>
                            Annuler
                          </Btn>
                          <Btn
                            disabled={saveCommandeEdit.isPending}
                            onClick={() => saveCommandeEdit.mutate(c)}
                          >
                            {saveCommandeEdit.isPending ? 'Enregistrement...' : '✓ Enregistrer les modifications'}
                          </Btn>
                        </div>
                      </div>
                    )}

                    {/* Historique des modifications de la commande */}
                    {isHistoryOpen && (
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
                                    <span className="line-through text-red-700">{h.ancienne_valeur || '—'}</span>
                                    {' → '}
                                    <span className="font-semibold text-green-800">{h.nouvelle_valeur || '—'}</span>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Grille d'informations clés clairement libellées */}
                    <div className="grid grid-cols-2 gap-3 border-b border-gray-200 bg-surface px-4 py-3 sm:grid-cols-4">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Commercial</div>
                        <div className="mt-0.5 text-sm font-bold capitalize text-ink">{c.commercial_nom?.trim() || 'Non précisé'}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Téléphone</div>
                        <div className="mt-0.5 text-sm font-semibold text-ink">{c.clients?.telephone || '—'}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Date commande</div>
                        <div className="mt-0.5 text-sm font-semibold text-ink">{formatDate(c.date_commande)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Livraison prévue</div>
                        <div className={`mt-0.5 text-sm font-bold ${c.date_livraison ? 'text-amber-800' : 'text-gray-400'}`}>
                          {c.date_livraison ? formatDate(c.date_livraison) : 'Non définie'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col gap-3 p-4">
                      <LastUpdateBadge
                        at={effectiveUpdAt}
                        by={effectiveUpdBy}
                        role={effectiveUpdRole}
                        summary={effectiveUpdSummary}
                        fallbackAt={c.created_at}
                      />

                      {/* État actuel de la commande & étapes atelier en direct */}
                      <div className="flex flex-col gap-1.5 rounded-md border border-blue-200 bg-blue-50/40 px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-bold text-blue-950">
                            📍 État actuel : {isPendingDispatch ? 'En attente Ordo' : detailed.resume}
                          </span>
                          {c.chaine_production && (
                            <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-900">
                              🏭 {DESTINATION_LABELS[c.chaine_production] ?? c.chaine_production}
                            </span>
                          )}
                        </div>
                        {cmdTasks.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {cmdTasks.map((t) => (
                              <span
                                key={t.id}
                                className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_JOUR_CLASSES[t.statut]}`}
                              >
                                {ROLE_LABELS[t.role_cible]} : {STATUT_JOUR_LABELS[t.statut]}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      {/* Synthèse Réservation / Rupture visible par le Commercial */}
                      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-gray-200 bg-surface/60 px-3 py-2 text-xs">
                        <span className="font-bold text-gray-600">📦 État Stock / Réservation :</span>
                        {totalReservePcs > 0 && (
                          <span className="rounded bg-green-100 px-2 py-0.5 font-bold text-green-800">
                            ✔ Accordé / Réservé : {totalReservePcs} pcs
                          </span>
                        )}
                        {totalRupturePcs > 0 && (
                          <span className="rounded bg-red-50 px-2 py-0.5 font-bold text-brand">
                            ⚠ Rupture / Manquant : {totalRupturePcs} pcs
                          </span>
                        )}
                        {totalNonReservePcs > 0 && (
                          <span className="rounded bg-gray-100 px-2 py-0.5 font-semibold text-gray-700">
                            {isPendingDispatch
                              ? `⏳ En attente Ordo : ${totalNonReservePcs} pcs`
                              : `⏳ Non réservé / Production : ${totalNonReservePcs} pcs`}
                          </span>
                        )}
                      </div>

                      {/* Images enregistrées avec la commande (en haut si présentes) */}
                      {cmdImages.length > 0 && (
                        <div className="flex flex-col gap-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">
                            Images ({cmdImages.length})
                          </div>
                          <ImageThumbs
                            images={cmdImages.map((im) => ({
                              source: im.source,
                              url: im.url,
                              titre: im.titre,
                              produit_url: im.produit_url,
                            }))}
                          />
                        </div>
                      )}

                      {/* Articles & quantités (organisés par article, puis par couleur & tailles en ligne) */}
                      {byArticle.size > 0 && (() => {
                        const matchedNoteIdx = new Set<number>();
                        const findNoteForArticle = (artName: string) => {
                          const norm = artName.trim().toLowerCase();
                          const idx = parsedNotes.items.findIndex(
                            (it, i) => !matchedNoteIdx.has(i) && it.nom.trim().toLowerCase() === norm,
                          );
                          if (idx >= 0) {
                            matchedNoteIdx.add(idx);
                            return parsedNotes.items[idx];
                          }
                          return null;
                        };

                        const articleCards = [...byArticle.entries()].map(([artName, artLines]) => {
                          const subTotal = artLines.reduce((s, l) => s + l.quantite, 0);
                          const types = new Set(artLines.map((l) => (l.type_ligne === 'standard' ? 'standard' : 'personnalise')));
                          const singleType = types.size === 1 ? [...types][0] : null;
                          const statuses = new Set(
                            artLines.map((l) => l.expedie ? 'livre' : (l.statut_ligne ?? (l.type_ligne === 'standard' ? 'a_reserver' : 'en_production'))),
                          );
                          const singleStatus = statuses.size === 1 ? [...statuses][0] : null;

                          const byColor = new Map<string, typeof artLines>();
                          for (const l of artLines) {
                            const col = l.couleur?.trim() || 'Standard';
                            byColor.set(col, [...(byColor.get(col) ?? []), l]);
                          }

                          const noteItem = findNoteForArticle(artName);

                          return (
                            <div key={artName} className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                              {/* En-tête de l'article : nom complet + badges communs + sous-total */}
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 bg-surface/70 px-3.5 py-2">
                                <span className="text-sm font-bold capitalize text-ink">{artName}</span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {singleType && (
                                    <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${singleType === 'standard' ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-900'}`}>
                                      {singleType === 'standard' ? 'Standard' : 'Personnalisé'}
                                    </span>
                                  )}
                                  {singleStatus && (
                                    <span
                                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                        singleStatus === 'en_production' && isPendingDispatch
                                          ? 'border-gray-300 bg-gray-100 text-gray-700'
                                          : (STATUT_LIGNE_CLASSES[singleStatus] ?? 'bg-gray-100 text-gray-700 border-gray-300')
                                      }`}
                                    >
                                      {singleStatus === 'en_production' && isPendingDispatch
                                        ? 'En attente Ordo'
                                        : (STATUT_LIGNE_LABELS[singleStatus] ?? singleStatus)}
                                    </span>
                                  )}
                                  <span className="rounded-full bg-ink px-2.5 py-0.5 text-xs font-bold text-white">
                                    {subTotal} pcs
                                  </span>
                                </div>
                              </div>

                              {/* Tailles regroupées par couleur en grille compacte */}
                              <div className="flex flex-col gap-2 px-3.5 py-2.5">
                                {[...byColor.entries()].map(([col, colLines]) => (
                                  <div key={col} className="flex flex-wrap items-center gap-2">
                                    <span className="min-w-[70px] rounded bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-700">
                                      🎨 {col}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {colLines.map((l, i) => {
                                        const isStd = l.type_ligne === 'standard';
                                        const dispo = isStd ? findMatchingStock(produitsFinis, artName, l.couleur, l.taille) : null;
                                        const rupture = dispo !== null && dispo < l.quantite;
                                        const st = l.expedie ? 'livre' : (l.statut_ligne ?? (isStd ? 'a_reserver' : 'en_production'));
                                        return (
                                          <span
                                            key={l.id || i}
                                            className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-surface/50 px-2.5 py-1 text-xs text-ink"
                                          >
                                            <span className="font-bold text-ink">{l.taille}</span>
                                            <span className="text-gray-400">×</span>
                                            <strong className="text-brand">{l.quantite}</strong>
                                            {!singleType && (
                                              <span className={`rounded px-1 py-0.5 text-[10px] font-bold ${isStd ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-900'}`}>
                                                {isStd ? 'Std' : 'Perso'}
                                              </span>
                                            )}
                                            {!singleStatus && (
                                              <span
                                                className={`rounded border px-1 py-0.5 text-[10px] font-semibold ${
                                                  st === 'en_production' && isPendingDispatch
                                                    ? 'border-gray-300 bg-gray-100 text-gray-700'
                                                    : (STATUT_LIGNE_CLASSES[st] ?? 'bg-gray-100 text-gray-700 border-gray-300')
                                                }`}
                                              >
                                                {st === 'en_production' && isPendingDispatch
                                                  ? 'En attente Ordo'
                                                  : (STATUT_LIGNE_LABELS[st] ?? st)}
                                              </span>
                                            )}
                                            {l.qte_reservee != null && l.qte_reservee > 0 && l.qte_manquante != null && l.qte_manquante > 0 ? (
                                              <span className="rounded border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-900">
                                                ⚡ Accordé {l.qte_reservee}/{l.quantite}
                                              </span>
                                            ) : l.qte_reservee != null && l.qte_reservee >= l.quantite ? (
                                              <span className="rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-bold text-green-800">
                                                ✔ Accordé {l.qte_reservee}/{l.quantite}
                                              </span>
                                            ) : null}
                                            {isStd && dispo !== null && st === 'a_reserver' && (
                                              <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${rupture ? 'bg-red-50 text-brand' : 'bg-green-100 text-green-800'}`}>
                                                {rupture ? `⚠ Rupture (${dispo})` : `Stock : ${dispo}`}
                                              </span>
                                            )}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ))}

                                {/* Personnalisation rattachée directement à cet article */}
                                {noteItem && (noteItem.marquage || noteItem.emplacement || noteItem.logo || noteItem.dim || noteItem.autres.length > 0) && (
                                  <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-dashed border-gray-200 pt-2 text-xs">
                                    {noteItem.marquage && (
                                      <span className="rounded bg-brand/10 px-2 py-0.5 font-bold text-brand">
                                        🧵 {noteItem.marquage}
                                      </span>
                                    )}
                                    {noteItem.emplacement && (
                                      <span className="rounded border border-gray-200 bg-white px-2 py-0.5 font-semibold text-ink">
                                        📍 {noteItem.emplacement}
                                      </span>
                                    )}
                                    {noteItem.logo && <span className="text-gray-700"><strong className="text-ink">Logo :</strong> {noteItem.logo}</span>}
                                    {noteItem.dim && <span className="text-gray-700"><strong className="text-ink">Dim :</strong> {noteItem.dim}</span>}
                                    {noteItem.autres.length > 0 && <span className="text-gray-700"><strong className="text-ink">Remarque :</strong> {noteItem.autres.join(' · ')}</span>}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        });

                        const remainingNotes = parsedNotes.items.filter((_, i) => !matchedNoteIdx.has(i));

                        return (
                          <>
                            <div className="flex flex-col gap-2.5">
                              <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">
                                Articles & quantités ({byArticle.size})
                              </div>
                              {articleCards}
                            </div>

                            {cmdRes.length > 0 && (
                              <div className="flex flex-col gap-1.5">
                                <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">
                                  Réservations Stock liées ({cmdRes.length})
                                </div>
                                <div className="flex flex-col gap-1">
                                  {cmdRes.map((r) => (
                                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-surface/50 px-3 py-1.5 text-xs">
                                      <span className="font-semibold text-ink">
                                        {r.quantite} × <span className="capitalize">{r.article}</span>
                                        {r.couleur ? ` · ${r.couleur}` : ''}
                                        {r.taille ? ` · T.${r.taille}` : ''}
                                      </span>
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {r.confirmation_stock === 'existe' && r.statut !== 'annulee' && (
                                          <span className="rounded bg-green-100 px-2 py-0.5 text-[10px] font-bold text-green-800">✔ Réservé</span>
                                        )}
                                        {r.confirmation_stock === 'en_attente' && r.statut !== 'annulee' && (
                                          <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">⏳ En attente Stock</span>
                                        )}
                                        {r.confirmation_stock === 'rupture' && (
                                          <span className="rounded bg-red-50 px-2 py-0.5 text-[10px] font-bold text-brand">⚠ Rupture</span>
                                        )}
                                        {r.statut === 'annulee' && r.confirmation_stock !== 'rupture' && (
                                          <span className="rounded bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-600">↩ Retirée / Annulée</span>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {remainingNotes.length > 0 && (
                              <div className="flex flex-col gap-1.5">
                                <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">
                                  Autres détails & personnalisation
                                </div>
                                {remainingNotes.map((it, ii) => (
                                  <div key={ii} className="flex flex-wrap items-center gap-2 rounded border border-gray-200 bg-surface/50 px-3 py-2 text-xs">
                                    <span className="font-bold capitalize text-ink">{it.nom}</span>
                                    {it.marquage && <span className="rounded bg-brand/10 px-2 py-0.5 font-bold text-brand">🧵 {it.marquage}</span>}
                                    {it.emplacement && <span className="rounded border border-gray-200 bg-white px-2 py-0.5 font-semibold text-ink">📍 {it.emplacement}</span>}
                                    {it.logo && <span className="text-gray-700"><strong className="text-ink">Logo :</strong> {it.logo}</span>}
                                    {it.dim && <span className="text-gray-700"><strong className="text-ink">Dim :</strong> {it.dim}</span>}
                                    {it.autres.length > 0 && <span className="text-gray-700"><strong className="text-ink">Remarque :</strong> {it.autres.join(' · ')}</span>}
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
