import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { hasBroderie, hasDTF, parseProvenances } from '../lib/constants';
import { todayDateStr, useCatalogueProduits } from '../lib/planJour';
import type { ArticleSpecs, ClientRecord, LogoTailleQty, ProduitFiniStock, TypeLigne } from '../lib/types';
import type { SmartOption } from '../lib/fuzzyMatch';
import {
  cleanPhoneDigits,
  findClientsByPhone,
  formatPhone,
  getActiveClientPhone,
  isValidPhone8,
} from '../lib/phone';
import {
  BANDE_FLUO_LIST,
  COL_LIST,
  COULEURS_LIST,
  FERMETURE_LIST,
  POCHES_LIST,
  TISSUS_LIST,
  useArticlesReferentiel,
} from '../lib/articleSpecs';
import { Btn, Card, Input, PageTitle, Select } from '../components/ui';
import ImagePicker, { uploadLogoFile, type PickedImage } from '../components/ImagePicker';
import { LOGO_TAILLES_RAPIDES } from '../components/ConceptionsLogoBlock';
import { SmartCombobox } from '../components/SmartCombobox';
import { ArticlePicker } from '../components/ArticlePicker';
import { ProvenancePickerModal } from '../components/ProvenancePickerModal';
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

interface LogoEntryDraft {
  id: string;
  emplacement: string;
  files: File[];
  tailles: LogoTailleQty[];
  customTaille: string;
}

function createEmptyLogoEntry(defaultEmplacement = 'Cœur / Poitrine'): LogoEntryDraft {
  return {
    id: `logo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    emplacement: defaultEmplacement,
    files: [],
    tailles: [{ taille: '10 cm', quantite: 1 }],
    customTaille: '',
  };
}

interface ArticleDraft {
  key: string;
  typeLigne: TypeLigne;
  articleId: string | null;
  modeleNom: string;
  descriptionPerso: string;
  tissu: string;
  bandeFluo: string;
  poches: string;
  col: string;
  fermeture: string;
  taille: string;
  couleur: string;
  qte: number;
  lines: OrderLineDraft[];
  marquage: TypeMarquage;
  produitFini: boolean;
  emplacements: string[];
  logoEntries: LogoEntryDraft[];
  texteLogo: string;
  dimensionsLogo: string;
  notesPerso: string;
  images: PickedImage[];
}

function createEmptyArticle(): ArticleDraft {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    typeLigne: 'personnalise',
    articleId: null,
    modeleNom: '',
    descriptionPerso: '',
    tissu: '',
    bandeFluo: '',
    poches: '',
    col: '',
    fermeture: '',
    taille: 'M',
    couleur: 'Noir',
    qte: 1,
    lines: [],
    marquage: 'DTF',
    produitFini: false,
    emplacements: ['Cœur / Poitrine'],
    logoEntries: [createEmptyLogoEntry('Cœur / Poitrine')],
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
  const { session, profile, hasAnyRole } = useAuth();
  const canMarkStock = hasAnyRole(['admin', 'responsable', 'responsable_stock']);
  const qc = useQueryClient();
  const toast = useToast();

  // 1. Client, Commercial, Suivi par & délai
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [clientNom, setClientNom] = useState('');
  const [clientTel, setClientTel] = useState('');
  const [clientTelSecours, setClientTelSecours] = useState('');
  const [commercialNom, setCommercialNom] = useState(() => localStorage.getItem(LAST_COMMERCIAL_KEY) ?? '');
  const [suiviPar, setSuiviPar] = useState('');
  const [estUrgent, setEstUrgent] = useState(false);
  const [dateLivraison, setDateLivraison] = useState('');
  const [noteUrgence, setNoteUrgence] = useState('');
  const [provenance, setProvenance] = useState('');
  const [showProvenanceModal, setShowProvenanceModal] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  // 2. Articles multiples (chacun avec ses propres tailles/couleurs/personnalisation/photos)
  const [articles, setArticles] = useState<ArticleDraft[]>(() => [createEmptyArticle()]);

  const { data: clients = [] } = useQuery({
    queryKey: ['clients', 'list'],
    queryFn: async () => {
      const { data } = await supabase
        .from('clients')
        .select('id, nom, telephone, telephone_secours, telephone_hors_service, telephone_secours_hors_service, contact_partage_note')
        .order('nom');
      return (data ?? []) as ClientRecord[];
    },
  });

  const { data: modeles = [] } = useQuery({
    queryKey: ['modeles', 'list'],
    queryFn: async () => {
      const { data } = await supabase.from('modeles').select('id, code, nom').order('nom');
      return (data ?? []) as { id: string; code: string; nom: string }[];
    },
  });

  const { data: catalogue = [] } = useCatalogueProduits();
  const { data: referentielArticles = [] } = useArticlesReferentiel();

  function resolveReferentielArticle(catalogueProdId?: string | null, title?: string | null) {
    if (catalogueProdId) {
      const byCat = referentielArticles.find((r) => r.catalogue_produit_id === catalogueProdId);
      if (byCat) return byCat;
    }
    const clean = (title ?? '').trim().toLowerCase();
    if (!clean) return undefined;
    return (
      referentielArticles.find((r) => r.nom_officiel.trim().toLowerCase() === clean) ??
      referentielArticles.find((r) => (r.alias ?? []).some((al) => al.trim().toLowerCase() === clean))
    );
  }

  const clientOptions = useMemo<SmartOption[]>(
    () =>
      clients
        .filter((c) => c.nom.trim().toLowerCase() !== 'stock')
        .map((c) => ({
          id: c.id,
          label: c.nom,
          sub: [
            c.telephone ? `📞 ${formatPhone(c.telephone)}${c.telephone_hors_service ? ' (HS)' : ''}` : '',
            c.telephone_secours ? `Secours : ${formatPhone(c.telephone_secours)}${c.telephone_secours_hors_service ? ' (HS)' : ''}` : '',
            c.contact_partage_note ? '⚠ Contact partagé' : '',
          ]
            .filter(Boolean)
            .join(' · '),
        })),
    [clients],
  );

  const selectedClientObj = useMemo(
    () =>
      (selectedClientId ? clients.find((c) => c.id === selectedClientId) : null) ??
      clients.find((c) => c.nom.trim().toLowerCase() === clientNom.trim().toLowerCase()) ??
      null,
    [clients, selectedClientId, clientNom],
  );

  const phoneDuplicateClients = useMemo(() => {
    const excludeId = selectedClientObj?.id ?? null;
    const m1 = findClientsByPhone(clients, clientTel, excludeId);
    const m2 = findClientsByPhone(clients, clientTelSecours, excludeId);
    const seen = new Map<string, ClientRecord>();
    for (const c of [...m1, ...m2]) seen.set(c.id, c);
    return [...seen.values()];
  }, [clients, clientTel, clientTelSecours, selectedClientObj]);

  const selectedClientActivePhone = useMemo(
    () => (selectedClientObj ? getActiveClientPhone(selectedClientObj) : null),
    [selectedClientObj],
  );

  const articleOptions = useMemo<SmartOption[]>(() => {
    const seen = new Set<string>();
    const opts: SmartOption[] = [];
    for (const c of catalogue) {
      const k = c.titre.trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      opts.push({
        id: `cat-${c.id}`,
        label: c.titre,
        sub: c.collection || 'Catalogue Tenue Pro',
        img: c.image_url || undefined,
        badge: 'Catalogue',
      });
    }
    for (const m of modeles) {
      const k = m.nom.trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      opts.push({
        id: `mod-${m.id}`,
        label: m.nom,
        badge: 'Modèle',
      });
    }
    return opts;
  }, [catalogue, modeles]);

  const { data: ordersMeta = { count: 0, commerciaux: [] as string[] } } = useQuery({
    queryKey: ['commandes', 'count_mini'],
    queryFn: async () => {
      const { data, count } = await supabase
        .from('commandes')
        .select('commercial_nom', { count: 'exact' })
        .order('created_at', { ascending: false })
        .limit(120);
      const set = new Set<string>();
      for (const row of (data ?? []) as { commercial_nom: string | null }[]) {
        const n = (row.commercial_nom ?? '').trim();
        if (n) set.add(n);
      }
      return { count: count ?? 0, commerciaux: [...set].sort((a, b) => a.localeCompare(b)) };
    },
  });
  const ordersCount = ordersMeta.count;
  const commerciauxList = ordersMeta.commerciaux;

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

  function validateBeforeConfirm(): string | null {
    if (!clientNom.trim()) return 'Indiquez le nom du client';
    if (clientNom.trim().toLowerCase() === 'stock') return '« Stock » n\'est pas un client valide';
    const cleanP = cleanPhoneDigits(clientTel);
    const cleanS = cleanPhoneDigits(clientTelSecours);
    if (!selectedClientObj && !isValidPhone8(cleanP)) {
      return 'Pour un nouveau client, le téléphone principal est obligatoire (exactement 8 chiffres)';
    }
    if (cleanP && !isValidPhone8(cleanP)) {
      return 'Le téléphone principal doit contenir exactement 8 chiffres';
    }
    if (cleanS && !isValidPhone8(cleanS)) {
      return 'Le téléphone de secours doit contenir exactement 8 chiffres';
    }
    if (cleanP && cleanS && cleanP === cleanS) {
      return 'Le téléphone de secours doit être différent du téléphone principal';
    }
    if (!commercialNom.trim()) return 'Indiquez le nom du commercial';
    if (articles.length === 0) return 'Ajoutez au moins un article';
    for (let i = 0; i < articles.length; i++) {
      const a = articles[i];
      const effectiveArticleId = a.articleId ?? resolveReferentielArticle(null, a.modeleNom)?.id ?? null;
      if (a.typeLigne === 'standard' && !effectiveArticleId) {
        return `Choisissez un article officiel dans le référentiel pour l'article #${i + 1}`;
      }
      if (!a.modeleNom.trim() && !a.descriptionPerso.trim()) {
        return `Choisissez un article officiel ou précisez la description pour l'article #${i + 1}`;
      }
    }
    return null;
  }

  const submit = useMutation({
    mutationFn: async () => {
      const errMsg = validateBeforeConfirm();
      if (errMsg) throw new Error(errMsg);

      const cleanP = cleanPhoneDigits(clientTel);
      const cleanS = cleanPhoneDigits(clientTelSecours);
      const commName = commercialNom.trim();
      localStorage.setItem(LAST_COMMERCIAL_KEY, commName);

      // 1. Client (priorité à l'ID sélectionné dans la liste pour éviter tout doublon)
      const cleanClientNom = clientNom.trim();
      let clientId =
        (selectedClientId && clients.some((c) => c.id === selectedClientId && c.nom.trim().toLowerCase() === cleanClientNom.toLowerCase())
          ? selectedClientId
          : undefined) ??
        clients.find((c) => c.nom.trim().toLowerCase() === cleanClientNom.toLowerCase())?.id;
      if (!clientId) {
        const { data: existingClient } = await supabase
          .from('clients')
          .select('id')
          .ilike('nom', cleanClientNom)
          .limit(1)
          .maybeSingle();
        if (existingClient?.id) {
          clientId = existingClient.id;
        }
      }
      if (!clientId) {
        const { data: cIns, error: cErr } = await supabase
          .from('clients')
          .insert({
            nom: cleanClientNom,
            telephone: cleanP || null,
            telephone_secours: cleanS || null,
          })
          .select('id')
          .single();
        if (cErr) {
          if (cErr.code === '23505') {
            const { data: retryClient } = await supabase
              .from('clients')
              .select('id')
              .ilike('nom', cleanClientNom)
              .limit(1)
              .maybeSingle();
            if (retryClient?.id) {
              clientId = retryClient.id;
            } else {
              throw cErr;
            }
          } else {
            throw cErr;
          }
        } else {
          clientId = cIns.id;
        }
      } else if (cleanP || cleanS) {
        // Met à jour/ajoute les téléphones sur la fiche existante (tracé dans client_telephones_historique)
        const existing = clients.find((c) => c.id === clientId);
        const curP = cleanPhoneDigits(existing?.telephone);
        const curS = cleanPhoneDigits(existing?.telephone_secours);
        if (curP !== cleanP || curS !== cleanS) {
          await supabase.rpc('maj_telephones_client', {
            p_client_id: clientId,
            p_telephone: cleanP || curP || null,
            p_telephone_secours: cleanS || curS || null,
            p_motif: 'Mise à jour depuis Nouvelle commande',
          });
        }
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
          suivi_par: suiviPar.trim(),
          est_urgent: estUrgent,
          provenance: provenance.trim() || null,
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

      // 4. Pour chaque article : modèle + lignes commande + specs + tâche production + détails + photos
      for (const a of articles) {
        const resolvedRef = a.articleId ? null : resolveReferentielArticle(null, a.modeleNom);
        const effectiveArticleId = a.articleId ?? resolvedRef?.id ?? null;
        const nomArticle = a.modeleNom.trim() || resolvedRef?.nom_officiel || a.descriptionPerso.trim() || 'Article personnalisé';
        const finalLines = getArticleLines(a);
        const isStandard = a.typeLigne === 'standard';
        const mergedEmplacements = [
          ...new Set([
            ...a.emplacements,
            ...a.logoEntries.map((le) => le.emplacement.trim()).filter(Boolean),
          ]),
        ];
        const lineSpecs: ArticleSpecs = {
          ...(a.tissu ? { tissu: a.tissu } : {}),
          ...(a.bandeFluo ? { bande_fluo: a.bandeFluo } : {}),
          ...(a.poches ? { poches: a.poches } : {}),
          ...(a.col ? { col: a.col } : {}),
          ...(a.fermeture ? { fermeture: a.fermeture } : {}),
          ...(a.marquage ? { marquage: a.marquage } : {}),
          ...(a.marquage !== 'Sans marquage' && mergedEmplacements.length ? { emplacement: mergedEmplacements.join(', ') } : {}),
          ...(a.notesPerso.trim() || a.descriptionPerso.trim()
            ? { note_exceptionnelle: [a.descriptionPerso.trim(), a.notesPerso.trim()].filter(Boolean).join(' · ') }
            : {}),
        };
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
            .insert({ code, nom: nomArticle, article_id: effectiveArticleId })
            .select('id')
            .single();
          if (mErr) {
            if (mErr.code === '23505') {
              const { data: retryMod } = await supabase.from('modeles').select('id').eq('code', code).maybeSingle();
              if (retryMod?.id) {
                modeleId = retryMod.id;
              } else {
                throw mErr;
              }
            } else {
              throw mErr;
            }
          } else {
            modeleId = mIns.id;
          }
        }

        const { data: insertedLignes, error: lErr } = await supabase
          .from('commande_lignes')
          .insert(
            finalLines.map((l) => ({
              commande_id: cmd.id,
              modele_id: modeleId,
              article_id: effectiveArticleId,
              specs: lineSpecs,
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

        // Insérer les détails logos multi-emplacements (chaque emplacement avec ses propres fichiers & quantités par taille)
        if (a.marquage !== 'Sans marquage') {
          const destLogo =
            hasBroderie(a.marquage) && hasDTF(a.marquage)
              ? 'tous'
              : hasBroderie(a.marquage)
                ? 'broderie'
                : 'impression';
          const logoRows = [];
          for (const entry of a.logoEntries) {
            if (!entry.files.length) continue;
            const cleanLogoTailles = entry.tailles.filter((t) => t.taille.trim() && Number(t.quantite) > 0);
            const empLabel = entry.emplacement.trim() || a.emplacements.join(', ');
            for (const lf of entry.files) {
              const up = await uploadLogoFile(lf, `logos/${cmd.id}`);
              logoRows.push({
                commande_id: cmd.id,
                titre: a.texteLogo.trim() || up.fileName.replace(/\.[^.]+$/, ''),
                emplacement: empLabel,
                notes: a.dimensionsLogo.trim() || a.notesPerso.trim(),
                destination: destLogo,
                file_url: up.url,
                file_name: up.fileName,
                file_ext: up.fileExt,
                mime_type: up.mimeType,
                tailles_logo: cleanLogoTailles,
                created_by: session?.user.id ?? null,
                created_by_name: profile?.full_name || commName,
              });
            }
          }
          if (logoRows.length > 0) {
            const { error: logoErr } = await supabase.from('conceptions_logo').insert(logoRows);
            if (logoErr) throw logoErr;
          }
        }

        // Circuit B (Production) : les tâches Picage / DTF ne sont PLUS créées à la saisie de la commande.
        // Elles apparaîtront automatiquement en statut "À venir" dès que le Traceur marque "Tracé terminé".
        // Seul le Circuit C (Produit fini en Stock marqué explicitement) crée immédiatement sa tâche perso.
        const isStockPersoCircuit = Boolean(canMarkStock && a.produitFini);
        const targetRoles: ('responsable_picage' | 'responsable_impression')[] = [];
        if (isStockPersoCircuit) {
          if (hasBroderie(a.marquage)) targetRoles.push('responsable_picage');
          if (hasDTF(a.marquage)) targetRoles.push('responsable_impression');
        }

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
                client_tel:
                  selectedClientActivePhone?.numero ||
                  cleanPhoneDigits(clientTel) ||
                  cleanPhoneDigits(clientTelSecours),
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
      setShowConfirmModal(false);
      setSelectedClientId(null);
      setClientNom('');
      setClientTel('');
      setClientTelSecours('');
      setSuiviPar('');
      setEstUrgent(false);
      setDateLivraison('');
      setNoteUrgence('');
      setProvenance('');
      setArticles([createEmptyArticle()]);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const totalCommandeQte = articles.reduce((s, a) => s + getArticleTotal(a), 0);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <Link
            to="/suivi-commandes"
            className="flex min-h-[38px] items-center rounded-md border border-gray-200 bg-white px-3 text-xs font-semibold text-ink transition-colors hover:border-brand hover:text-brand"
          >
            Suivi commandes ({ordersCount}) →
          </Link>
        }
      >
        Nouvelle commande
      </PageTitle>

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
                <SmartCombobox
                  label="Nom du client *"
                  placeholder="Rechercher ou saisir un client…"
                  value={clientNom}
                  options={clientOptions}
                  entityLabel="client"
                  onChangeText={(val) => {
                    setClientNom(val);
                    const found = clients.find((c) => c.nom.trim().toLowerCase() === val.trim().toLowerCase());
                    setSelectedClientId(found?.id ?? null);
                    if (found) {
                      setClientTel(cleanPhoneDigits(found.telephone));
                      setClientTelSecours(cleanPhoneDigits(found.telephone_secours));
                    }
                  }}
                  onSelect={(opt) => {
                    setClientNom(opt.label);
                    setSelectedClientId(opt.id);
                    const found = clients.find((c) => c.id === opt.id);
                    if (found) {
                      setClientTel(cleanPhoneDigits(found.telephone));
                      setClientTelSecours(cleanPhoneDigits(found.telephone_secours));
                    }
                  }}
                />
                {selectedClientObj?.contact_partage_note && (
                  <p className="mt-1 rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-900">
                    ℹ {selectedClientObj.contact_partage_note}
                  </p>
                )}
                {selectedClientObj?.telephone_hors_service && (
                  <p className="mt-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-brand">
                    ⚠ Téléphone principal marqué HORS SERVICE
                    {selectedClientActivePhone?.estSecours
                      ? ` — utiliser le secours : ${formatPhone(selectedClientActivePhone.numero)}`
                      : ' — ajoutez un téléphone de secours ci-contre'}
                  </p>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                    Téléphone principal {!selectedClientObj ? '*' : ''} (8 chiffres)
                  </label>
                  <Input
                    inputMode="numeric"
                    maxLength={8}
                    placeholder="Ex: 23028321"
                    value={clientTel}
                    onChange={(e) => setClientTel(cleanPhoneDigits(e.target.value).slice(0, 8))}
                    className="!min-h-[44px] w-full text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                    Téléphone de secours (facultatif)
                  </label>
                  <Input
                    inputMode="numeric"
                    maxLength={8}
                    placeholder="Ex: 52903947"
                    value={clientTelSecours}
                    onChange={(e) => setClientTelSecours(cleanPhoneDigits(e.target.value).slice(0, 8))}
                    className="!min-h-[44px] w-full text-sm"
                  />
                </div>
              </div>
              {phoneDuplicateClients.length > 0 && (
                <div className="sm:col-span-2 rounded-lg border-2 border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                  <div className="font-bold">⚠ Ce numéro appartient déjà à un client existant :</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {phoneDuplicateClients.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedClientId(c.id);
                          setClientNom(c.nom);
                          setClientTel(cleanPhoneDigits(c.telephone));
                          setClientTelSecours(cleanPhoneDigits(c.telephone_secours));
                        }}
                        className="rounded-full border border-amber-500 bg-white px-3 py-1 text-xs font-bold text-ink hover:bg-brand hover:text-white"
                      >
                        ✓ Utiliser « {c.nom} » ({formatPhone(c.telephone)}
                        {c.telephone_secours ? ` / ${formatPhone(c.telephone_secours)}` : ''})
                      </button>
                    ))}
                  </div>
                </div>
              )}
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
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">Suivi par (optionnel)</label>
                <Input
                  list="commerciaux-datalist"
                  placeholder="Ex: Yosr, Marwa…"
                  value={suiviPar}
                  onChange={(e) => setSuiviPar(e.target.value)}
                  className="!min-h-[44px] w-full text-sm"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">Date de livraison prévue</label>
                <Input type="date" value={dateLivraison} onChange={(e) => setDateLivraison(e.target.value)} className="!min-h-[44px] w-full text-sm" />
              </div>
              <div className="flex flex-col justify-between gap-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">Note délai / urgence</label>
                  <Input placeholder="Ex: Date max 14 déc." value={noteUrgence} onChange={(e) => setNoteUrgence(e.target.value)} className="!min-h-[44px] w-full text-sm" />
                </div>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-red-200 bg-red-50/60 px-3 py-2 text-xs font-bold text-brand">
                  <input
                    type="checkbox"
                    checked={estUrgent}
                    onChange={(e) => setEstUrgent(e.target.checked)}
                    className="h-4 w-4 accent-brand"
                  />
                  🔥 Marquer cette commande comme URGENTE
                </label>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                  Provenance de la commande
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowProvenanceModal(true)}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-gray-300 bg-white px-3.5 text-xs font-bold text-ink transition-colors hover:border-brand hover:text-brand"
                  >
                    <span>📍 {provenance ? 'Modifier la provenance' : 'Choisir la provenance…'}</span>
                  </button>
                  {parseProvenances(provenance).map((p) => (
                    <span
                      key={p}
                      className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-900"
                    >
                      {p}
                    </span>
                  ))}
                </div>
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
                        defaultTab="upload"
                        images={art.images}
                        onChange={(imgs) => updateArticle(idx, { images: imgs })}
                        onSelectProductTitle={(title) => {
                          const ref = resolveReferentielArticle(null, title);
                          updateArticle(idx, {
                            articleId: art.articleId ?? ref?.id ?? null,
                            modeleNom: art.modeleNom || ref?.nom_officiel || title,
                          });
                        }}
                        onSelectCatalogueProduct={(prod, chosenColor) => {
                          const ref = resolveReferentielArticle(prod.id, prod.titre);
                          updateArticle(idx, {
                            articleId: ref?.id ?? art.articleId,
                            modeleNom: ref?.nom_officiel || prod.titre,
                            couleur: chosenColor || prod.couleurs?.[0] || art.couleur,
                            taille: prod.tailles?.[0] || art.taille,
                          });
                        }}
                      />
                    </div>

                    {/* A. Modèle officiel (référentiel unique — pas de saisie libre) & caractéristiques structurées */}
                    <div className="flex flex-col gap-3">
                      <ArticlePicker
                        label={art.typeLigne === 'standard' ? 'Article officiel (Référentiel) *' : 'Article de base (Référentiel)'}
                        selectedId={art.articleId}
                        selectedName={art.modeleNom}
                        categories={['catalogue', 'tep', 'valide']}
                        onSelect={(refArt) =>
                          updateArticle(idx, {
                            articleId: refArt.id,
                            modeleNom: refArt.nom_officiel,
                            ...(refArt.couleurs?.[0] ? { couleur: refArt.couleurs[0] } : {}),
                            ...(refArt.tailles?.[0] ? { taille: refArt.tailles[0] } : {}),
                          })
                        }
                      />

                      {art.typeLigne === 'personnalise' && (
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-gray-700">
                            Description de la personnalisation (circuit Personnalisé, hors « À réserver »)
                          </label>
                          <Input
                            placeholder="Ex: Coupe spéciale, combinaison sur-mesure…"
                            value={art.descriptionPerso}
                            onChange={(e) => updateArticle(idx, { descriptionPerso: e.target.value })}
                            className="!min-h-[42px] w-full text-sm"
                          />
                        </div>
                      )}

                      {/* Détails structurés visibles (Tissu, Bande fluo, Poches, Col, Fermeture) */}
                      <div className="rounded-lg border border-gray-200 bg-surface/60 p-3">
                        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                          Caractéristiques détaillées (affichées sous l&apos;article)
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                          <div>
                            <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Tissu</label>
                            <Select value={art.tissu} onChange={(e) => updateArticle(idx, { tissu: e.target.value })} className="!min-h-[38px] w-full bg-white text-xs">
                              <option value="">— Standard —</option>
                              {TISSUS_LIST.map((v) => <option key={v} value={v}>{v}</option>)}
                            </Select>
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Bande fluo</label>
                            <Select value={art.bandeFluo} onChange={(e) => updateArticle(idx, { bandeFluo: e.target.value })} className="!min-h-[38px] w-full bg-white text-xs">
                              <option value="">— Par défaut —</option>
                              {BANDE_FLUO_LIST.map((v) => <option key={v} value={v}>{v}</option>)}
                            </Select>
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Poches</label>
                            <Select value={art.poches} onChange={(e) => updateArticle(idx, { poches: e.target.value })} className="!min-h-[38px] w-full bg-white text-xs">
                              <option value="">— Standard —</option>
                              {POCHES_LIST.map((v) => <option key={v} value={v}>{v}</option>)}
                            </Select>
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Col</label>
                            <Select value={art.col} onChange={(e) => updateArticle(idx, { col: e.target.value })} className="!min-h-[38px] w-full bg-white text-xs">
                              <option value="">— Standard —</option>
                              {COL_LIST.map((v) => <option key={v} value={v}>{v}</option>)}
                            </Select>
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Fermeture</label>
                            <Select value={art.fermeture} onChange={(e) => updateArticle(idx, { fermeture: e.target.value })} className="!min-h-[38px] w-full bg-white text-xs">
                              <option value="">— Standard —</option>
                              {FERMETURE_LIST.map((v) => <option key={v} value={v}>{v}</option>)}
                            </Select>
                          </div>
                        </div>
                        <datalist id="couleurs-ref-datalist">
                          {COULEURS_LIST.map((c) => <option key={c} value={c} />)}
                        </datalist>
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

                          {/* Détails logos multi-emplacements : chaque emplacement a son fichier & ses quantités par taille */}
                          <div className="flex flex-col gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-bold text-indigo-950">
                                🎨 Emplacements, fichiers logo &amp; quantités par taille ({art.logoEntries.length})
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  updateArticle(idx, {
                                    logoEntries: [...art.logoEntries, createEmptyLogoEntry('Dos')],
                                  })
                                }
                                className="min-h-[30px] rounded-md border border-indigo-400 bg-white px-2.5 text-[11px] font-bold text-indigo-900 hover:bg-indigo-700 hover:text-white"
                              >
                                + Ajouter un emplacement / logo
                              </button>
                            </div>

                            {art.logoEntries.map((entry, ei) => {
                              const updateEntry = (patch: Partial<LogoEntryDraft>) =>
                                updateArticle(idx, {
                                  logoEntries: art.logoEntries.map((x, xi) => (xi === ei ? { ...x, ...patch } : x)),
                                });
                              return (
                                <div key={entry.id} className="flex flex-col gap-2 rounded-lg border border-indigo-200 bg-white p-2.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-extrabold uppercase text-indigo-900">
                                      Emplacement #{ei + 1}
                                    </span>
                                    {art.logoEntries.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateArticle(idx, {
                                            logoEntries: art.logoEntries.filter((_, xi) => xi !== ei),
                                          })
                                        }
                                        className="text-[11px] font-bold text-brand hover:underline"
                                      >
                                        ✕ Retirer
                                      </button>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap gap-1">
                                    {EMPLACEMENTS.map((emp) => (
                                      <button
                                        key={emp}
                                        type="button"
                                        onClick={() => updateEntry({ emplacement: emp })}
                                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                          entry.emplacement === emp
                                            ? 'border-brand bg-brand text-white'
                                            : 'border-gray-300 bg-surface text-ink hover:border-brand'
                                        }`}
                                      >
                                        {emp}
                                      </button>
                                    ))}
                                    <input
                                      type="text"
                                      value={entry.emplacement}
                                      onChange={(e) => updateEntry({ emplacement: e.target.value })}
                                      placeholder="Autre emplacement…"
                                      className="w-40 rounded border border-gray-300 px-2 py-0.5 text-[11px]"
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-semibold text-gray-700">
                                      Fichier(s) logo pour « {entry.emplacement || `Emplacement #${ei + 1}`} »
                                    </label>
                                    <input
                                      type="file"
                                      multiple
                                      accept=".ai,.AI,.pdf,.PDF,.svg,.SVG,.png,.PNG,.jpg,.JPG,.jpeg,.JPEG,.webp,.WEBP,.eps,.EPS,.psd,.PSD,image/*,application/pdf"
                                      onChange={(e) => {
                                        const files = Array.from(e.target.files ?? []);
                                        if (files.length > 0) updateEntry({ files: [...entry.files, ...files] });
                                        e.target.value = '';
                                      }}
                                      className="block w-full text-xs text-gray-700 file:mr-2 file:rounded file:border-0 file:bg-ink file:px-2.5 file:py-1 file:text-xs file:font-bold file:text-white"
                                    />
                                    {entry.files.length > 0 && (
                                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                                        {entry.files.map((lf, lfi) => (
                                          <span
                                            key={`${lf.name}-${lfi}`}
                                            className="inline-flex items-center gap-1.5 rounded border border-indigo-200 bg-indigo-50/50 px-2 py-0.5 text-[11px] font-semibold text-ink"
                                          >
                                            <span>📎 {lf.name}</span>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateEntry({ files: entry.files.filter((_, i) => i !== lfi) })
                                              }
                                              className="font-bold text-brand"
                                            >
                                              ✕
                                            </button>
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-semibold text-gray-700">
                                      Quantité par taille de logo
                                    </label>
                                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                                      {LOGO_TAILLES_RAPIDES.map((sz) => {
                                        const active = entry.tailles.some((t) => t.taille === sz);
                                        return (
                                          <button
                                            key={sz}
                                            type="button"
                                            onClick={() => {
                                              const next = active
                                                ? entry.tailles.filter((t) => t.taille !== sz)
                                                : [...entry.tailles, { taille: sz, quantite: 1 }];
                                              updateEntry({ tailles: next });
                                            }}
                                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                                              active
                                                ? 'border-indigo-700 bg-indigo-700 text-white'
                                                : 'border-gray-300 bg-white text-ink hover:border-indigo-500'
                                            }`}
                                          >
                                            {active ? '✔ ' : '+ '}
                                            {sz}
                                          </button>
                                        );
                                      })}
                                      <div className="flex items-center gap-1">
                                        <input
                                          type="text"
                                          value={entry.customTaille}
                                          onChange={(e) => updateEntry({ customTaille: e.target.value })}
                                          placeholder="Autre (ex: 30 cm)"
                                          className="w-32 rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px]"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const clean = entry.customTaille.trim();
                                            if (!clean) return;
                                            if (!entry.tailles.some((t) => t.taille.toLowerCase() === clean.toLowerCase())) {
                                              updateEntry({
                                                tailles: [...entry.tailles, { taille: clean, quantite: 1 }],
                                                customTaille: '',
                                              });
                                            } else {
                                              updateEntry({ customTaille: '' });
                                            }
                                          }}
                                          className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] font-bold text-ink hover:border-ink"
                                        >
                                          +
                                        </button>
                                      </div>
                                    </div>
                                    {entry.tailles.length > 0 && (
                                      <div className="flex flex-wrap gap-2">
                                        {entry.tailles.map((lt, lti) => (
                                          <div
                                            key={lti}
                                            className="flex items-center gap-1.5 rounded border border-indigo-200 bg-indigo-50/40 px-2 py-1"
                                          >
                                            <span className="font-bold text-indigo-950">{lt.taille}</span>
                                            <input
                                              type="number"
                                              min={1}
                                              value={lt.quantite}
                                              onChange={(e) =>
                                                updateEntry({
                                                  tailles: entry.tailles.map((x, xi) =>
                                                    xi === lti
                                                      ? { ...x, quantite: Math.max(1, parseInt(e.target.value, 10) || 1) }
                                                      : x,
                                                  ),
                                                })
                                              }
                                              className="w-14 rounded border border-gray-300 bg-white px-1.5 py-0.5 text-center text-xs font-bold"
                                            />
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateEntry({
                                                  tailles: entry.tailles.filter((_, xi) => xi !== lti),
                                                })
                                              }
                                              className="text-gray-400 hover:text-brand"
                                            >
                                              ✕
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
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
            <Btn
              disabled={submit.isPending}
              onClick={() => {
                const err = validateBeforeConfirm();
                if (err) {
                  toast(err, 'err');
                  return;
                }
                setShowConfirmModal(true);
              }}
              block
            >
              {submit.isPending ? 'Enregistrement…' : '👁 Vérifier le récapitulatif avant validation'}
            </Btn>
          </Card>

          {/* Modale Provenance */}
          <ProvenancePickerModal
            open={showProvenanceModal}
            value={provenance}
            onClose={() => setShowProvenanceModal(false)}
            onSave={(val) => {
              setProvenance(val);
              setShowProvenanceModal(false);
            }}
          />

          {/* Modale Récapitulatif avant validation */}
          {showConfirmModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <Card className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-3 overflow-y-auto p-5 shadow-2xl">
                <div className="flex items-center justify-between border-b border-gray-200 pb-3">
                  <div>
                    <h3 className="font-serif text-lg font-bold text-ink">Récapitulatif avant validation</h3>
                    <p className="text-xs text-gray-500">Vérifiez les informations ci-dessous avant d&apos;enregistrer la commande.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowConfirmModal(false)}
                    className="rounded border border-gray-200 px-2.5 py-1 text-xs font-bold text-gray-600 hover:bg-gray-100"
                  >
                    ✕
                  </button>
                </div>

                <div className="grid gap-2 rounded-lg border border-gray-200 bg-surface/60 p-3 text-xs sm:grid-cols-2">
                  <div>
                    <span className="text-gray-500">Client :</span>{' '}
                    <strong className="text-ink">{clientNom.trim()}</strong>
                    {!selectedClientObj && (
                      <span className="ml-1.5 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-900">
                        Nouveau client
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-gray-500">Téléphones :</span>{' '}
                    <strong className="font-mono text-ink">{clientTel ? formatPhone(clientTel) : '—'}</strong>
                    {clientTelSecours && (
                      <span className="ml-1 text-gray-600">(Secours : {formatPhone(clientTelSecours)})</span>
                    )}
                  </div>
                  <div>
                    <span className="text-gray-500">Commercial :</span>{' '}
                    <strong className="text-ink">{commercialNom.trim()}</strong>
                    {suiviPar.trim() && <span className="text-gray-600"> · Suivi : {suiviPar.trim()}</span>}
                  </div>
                  <div>
                    <span className="text-gray-500">Provenance :</span>{' '}
                    <strong className="text-ink">{provenance.trim() || 'Non précisée'}</strong>
                  </div>
                  <div>
                    <span className="text-gray-500">Livraison :</span>{' '}
                    <strong className="text-ink">
                      {dateLivraison ? dateLivraison.split('-').reverse().join('/') : 'Non précisée'}
                    </strong>
                    {estUrgent && (
                      <span className="ml-1.5 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        🔥 URGENT
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  {articles.map((a, i) => {
                    const lines = getArticleLines(a);
                    const total = getArticleTotal(a);
                    const specsSummary = [
                      a.tissu && `Tissu: ${a.tissu}`,
                      a.bandeFluo && `Fluo: ${a.bandeFluo}`,
                      a.poches && `Poches: ${a.poches}`,
                      a.col && `Col: ${a.col}`,
                      a.fermeture && `Fermeture: ${a.fermeture}`,
                      a.marquage,
                      a.marquage !== 'Sans marquage' && a.emplacements.length ? a.emplacements.join(', ') : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <div key={a.key} className="rounded-lg border border-gray-200 bg-white p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-bold text-ink">
                            #{i + 1} · {a.modeleNom.trim() || a.descriptionPerso.trim()}
                            <span className="ml-1.5 rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-gray-600">
                              {a.typeLigne === 'standard' ? 'Standard' : 'Personnalisé'}
                            </span>
                          </div>
                          <span className="rounded-full bg-brand/10 px-2 py-0.5 font-bold text-brand">
                            {total} pcs
                          </span>
                        </div>
                        {specsSummary && <div className="mt-1 text-[11px] text-gray-600">{specsSummary}</div>}
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {lines.map((l, li) => (
                            <span key={li} className="rounded border border-gray-200 bg-surface px-2 py-0.5 text-[11px]">
                              <strong>{l.quantite} × {l.taille}</strong> ({l.couleur})
                            </span>
                          ))}
                        </div>
                        {(a.notesPerso.trim() || a.descriptionPerso.trim()) && (
                          <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-950">
                            📝 {[a.descriptionPerso.trim(), a.notesPerso.trim()].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-3">
                  <div className="text-xs font-bold text-ink">
                    Total commande : <span className="text-brand">{totalCommandeQte} pièce(s)</span> ({articles.length} article{articles.length > 1 ? 's' : ''})
                  </div>
                  <div className="flex gap-2">
                    <Btn variant="ghost" onClick={() => setShowConfirmModal(false)} className="!min-h-[42px] text-xs">
                      ← Corriger
                    </Btn>
                    <Btn
                      disabled={submit.isPending}
                      onClick={() => submit.mutate()}
                      className="!min-h-[42px] text-xs"
                    >
                      {submit.isPending ? 'Enregistrement…' : '✔ Confirmer et enregistrer'}
                    </Btn>
                  </div>
                </div>
              </Card>
            </div>
          )}
      </div>
    </div>
  );
}
