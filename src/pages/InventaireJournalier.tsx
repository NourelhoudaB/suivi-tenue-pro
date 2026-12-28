import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { todayDateStr } from '../lib/planJour';
import { useArticlesReferentiel } from '../lib/articleSpecs';
import { formatDate, formatDateTime } from '../lib/format';
import type {
  ArticleReferentiel,
  InventaireJournalierHisto,
  InventaireJournalierRow,
  MouvementStock,
  ProduitFiniStock,
} from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import { QtyStepper } from '../components/QtyStepper';
import { ArticleSpecsBadges } from '../components/ArticleSpecsBadges';
import { useToast } from '../components/Toast';

const TEP_ARTICLES = [
  { key: 'Polo manches longues', short: 'PML', label: 'Polo manches longues', icon: '👕' },
  { key: 'Polo manches courtes', short: 'PMC', label: 'Polo manches courtes', icon: '👔' },
  { key: 'T-shirt', short: 'T-shirt', label: 'T-shirt', icon: '👕' },
] as const;

const COULEURS_STANDARD = [
  'Noir', 'Blanc', 'Bleu Marine', 'Bleu Ciel', 'Gris', 'Beige',
  'Bordeaux', 'Vert Bouteille', 'Vert', 'Marron', 'Rouge', 'Kaki',
];

const TAILLES_STANDARD = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'T1', 'T2', 'T3', 'Standard'];

export default function InventaireJournalier() {
  const { hasAnyRole } = useAuth();
  // Saisie réservée strictement à responsable_stock ; consultation seule pour commercial, ordo, responsable, admin
  const canEdit = hasAnyRole(['responsable_stock']);
  const qc = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = useState<'catalogue' | 'tep' | 'historique'>('catalogue');
  const [selectedDate, setSelectedDate] = useState(() => todayDateStr());
  const [searchCat, setSearchCat] = useState('');
  const [searchTep, setSearchTep] = useState('');
  const [tepFilterArticle, setTepFilterArticle] = useState<'all' | string>('all');
  const [tepFilterCouleur, setTepFilterCouleur] = useState<'all' | string>('all');
  const [tepFilterTaille, setTepFilterTaille] = useState<'all' | string>('all');
  const [tepHideZero, setTepHideZero] = useState(true);

  // Formulaire saisie Référentiel / Catalogue Tenue Pro
  const [pickedCat, setPickedCat] = useState<ArticleReferentiel | null>(null);
  const [catCouleur, setCatCouleur] = useState('');
  const [catTaille, setCatTaille] = useState('M');
  const [catInit, setCatInit] = useState('0');
  const [catEntrees, setCatEntrees] = useState('0');
  const [catSorties, setCatSorties] = useState('0');
  const [catRemarque, setCatRemarque] = useState('');

  // Formulaire saisie TEP (article + couleur + taille)
  const [tepArticle, setTepArticle] = useState<string>(TEP_ARTICLES[0].key);
  const [tepCouleur, setTepCouleur] = useState('Noir');
  const [tepTaille, setTepTaille] = useState('M');
  const [tepInit, setTepInit] = useState('0');
  const [tepEntrees, setTepEntrees] = useState('0');
  const [tepSorties, setTepSorties] = useState('0');
  const [tepRemarque, setTepRemarque] = useState('');

  // Correction tracée d'une ligne existante
  const [editingRow, setEditingRow] = useState<InventaireJournalierRow | null>(null);
  const [editArticle, setEditArticle] = useState('');
  const [editInit, setEditInit] = useState('0');
  const [editEntrees, setEditEntrees] = useState('0');
  const [editSorties, setEditSorties] = useState('0');
  const [editRemarque, setEditRemarque] = useState('');
  const [editMotif, setEditMotif] = useState('');

  const { data: referentiel = [], isLoading: loadingCat } = useArticlesReferentiel();
  const catalogue = useMemo(
    () => referentiel.filter((a) => a.categorie === 'catalogue' || a.categorie === 'valide'),
    [referentiel],
  );
  const tepRefByName = useMemo(
    () => new Map(referentiel.filter((a) => a.categorie === 'tep').map((a) => [a.nom_officiel.toLowerCase(), a])),
    [referentiel],
  );

  const { data: produitsFinis = [] } = useQuery({
    queryKey: ['produits_finis_stock'],
    queryFn: async () => {
      const { data, error } = await supabase.from('produits_finis_stock').select('*');
      if (error) return [] as ProduitFiniStock[];
      return (data ?? []) as ProduitFiniStock[];
    },
  });

  const { data: allRows = [], isLoading: loadingInv } = useQuery({
    queryKey: ['inventaire_journalier'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('inventaire_journalier')
        .select('*')
        .order('date_inventaire', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(800);
      if (error) throw error;
      return (data ?? []) as InventaireJournalierRow[];
    },
  });

  const { data: historique = [], isLoading: loadingHisto } = useQuery({
    queryKey: ['inventaire_journalier_historique'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('inventaire_journalier_historique')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) return [] as InventaireJournalierHisto[];
      return (data ?? []) as InventaireJournalierHisto[];
    },
  });

  // Mouvements automatiques du jour (réceptions chaîne / réservations déjà comptés — anti double-comptage)
  const { data: autoMouvementsDay = [] } = useQuery({
    queryKey: ['mouvements_stock', 'auto_day', selectedDate],
    queryFn: async () => {
      const start = `${selectedDate}T00:00:00`;
      const end = `${selectedDate}T23:59:59.999`;
      const { data, error } = await supabase
        .from('mouvements_stock')
        .select('*')
        .eq('type_stock', 'produit_fini')
        .neq('source_mouvement', 'inventaire_journalier')
        .gte('created_at', start)
        .lte('created_at', end)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) return [] as MouvementStock[];
      return (data ?? []) as MouvementStock[];
    },
  });

  function findSuggestedInitial(section: 'catalogue' | 'tep', art: string, coul: string, tail: string): number {
    const a = art.trim().toLowerCase();
    const c = coul.trim().toLowerCase();
    const t = tail.trim().toLowerCase();
    // 1. Dernier stock final enregistré avant la date choisie
    const prev = allRows.find(
      (r) =>
        r.section === section &&
        r.date_inventaire < selectedDate &&
        r.article.trim().toLowerCase() === a &&
        r.couleur.trim().toLowerCase() === c &&
        r.taille.trim().toLowerCase() === t,
    );
    if (prev) return prev.stock_final;
    // 2. Sinon stock actuel dans produits_finis_stock
    const pf = produitsFinis.find(
      (p) =>
        p.article.trim().toLowerCase() === a &&
        p.couleur.trim().toLowerCase() === c &&
        p.taille.trim().toLowerCase() === t,
    );
    return pf?.quantite_dispo ?? 0;
  }

  function pickCatalogueItem(prod: ArticleReferentiel) {
    const defaultColor = prod.couleurs?.[0] ?? '';
    const defaultSize = prod.tailles?.[0] ?? 'M';
    setPickedCat(prod);
    setCatCouleur(defaultColor);
    setCatTaille(defaultSize);
    setCatInit(String(findSuggestedInitial('catalogue', prod.nom_officiel, defaultColor, defaultSize)));
    setCatEntrees('0');
    setCatSorties('0');
    setCatRemarque('');
  }

  const saveLigne = useMutation({
    mutationFn: async (params: {
      date: string;
      section: 'catalogue' | 'tep';
      articleId?: string | null;
      article: string;
      couleur: string;
      taille: string;
      stockInitial: number;
      entrees: number;
      sorties: number;
      remarque: string;
      motif?: string;
      catalogueProduitId?: string | null;
      imageUrl?: string;
      editTepId?: string | null;
      originalArticle?: string;
    }) => {
      if (
        params.editTepId &&
        params.section === 'tep' &&
        params.originalArticle &&
        params.article !== params.originalArticle
      ) {
        const { error } = await supabase.rpc('corriger_ligne_inventaire_tep', {
          p_inventaire_id: params.editTepId,
          p_new_article: params.article,
          p_stock_initial: params.stockInitial,
          p_entrees: params.entrees,
          p_sorties: params.sorties,
          p_remarque: params.remarque,
          p_motif: params.motif ?? '',
        });
        if (error) throw new Error(error.message);
        return;
      }
      const { error } = await supabase.rpc('enregistrer_inventaire_journalier', {
        p_date: params.date,
        p_section: params.section,
        p_article: params.article,
        p_couleur: params.couleur,
        p_taille: params.taille,
        p_stock_initial: params.stockInitial,
        p_entrees: params.entrees,
        p_sorties: params.sorties,
        p_remarque: params.remarque,
        p_motif: params.motif ?? '',
        p_catalogue_produit_id: params.catalogueProduitId ?? null,
        p_image_url: params.imageUrl ?? '',
        p_article_id: params.articleId ?? null,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventaire_journalier'] });
      qc.invalidateQueries({ queryKey: ['inventaire_journalier_historique'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      setPickedCat(null);
      setEditingRow(null);
      setEditMotif('');
      setCatEntrees('0');
      setCatSorties('0');
      setCatRemarque('');
      setTepEntrees('0');
      setTepSorties('0');
      setTepRemarque('');
      toast('Inventaire enregistré et stock mis à jour (sans double comptage) ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteLigne = useMutation({
    mutationFn: async (params: { id: string; motif: string }) => {
      const { error } = await supabase.rpc('supprimer_ligne_inventaire_journalier', {
        p_inventaire_id: params.id,
        p_motif: params.motif,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventaire_journalier'] });
      qc.invalidateQueries({ queryKey: ['inventaire_journalier_historique'] });
      qc.invalidateQueries({ queryKey: ['produits_finis_stock'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      setEditingRow(null);
      setEditMotif('');
      toast('Ligne erronée supprimée et tracée dans l’historique ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // Lignes du jour sélectionné
  const dayRows = useMemo(
    () => allRows.filter((r) => r.date_inventaire === selectedDate),
    [allRows, selectedDate],
  );
  const dayCatRows = useMemo(
    () => dayRows.filter((r) => r.section === 'catalogue'),
    [dayRows],
  );
  const allDayTepRows = useMemo(
    () => dayRows.filter((r) => r.section === 'tep'),
    [dayRows],
  );
  const tepCouleurOptions = useMemo(
    () => [...new Set(allDayTepRows.map((r) => r.couleur.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')),
    [allDayTepRows],
  );
  const tepTailleOptions = useMemo(
    () => [...new Set(allDayTepRows.map((r) => r.taille.trim()).filter(Boolean))].sort((a, b) => {
      const ia = TAILLES_STANDARD.indexOf(a);
      const ib = TAILLES_STANDARD.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, 'fr');
    }),
    [allDayTepRows],
  );
  const dayTepRows = useMemo(() => {
    const q = searchTep.trim().toLowerCase();
    return allDayTepRows.filter((r) => {
      if (tepFilterArticle !== 'all' && r.article.trim().toLowerCase() !== tepFilterArticle.toLowerCase()) return false;
      if (tepFilterCouleur !== 'all' && r.couleur.trim().toLowerCase() !== tepFilterCouleur.toLowerCase()) return false;
      if (tepFilterTaille !== 'all' && r.taille.trim().toLowerCase() !== tepFilterTaille.toLowerCase()) return false;
      if (tepHideZero && r.stock_final <= 0) return false;
      if (!q) return true;
      return `${r.article} ${r.couleur} ${r.taille} ${r.auteur_nom} ${r.remarque}`.toLowerCase().includes(q);
    });
  }, [allDayTepRows, tepFilterArticle, tepFilterCouleur, tepFilterTaille, tepHideZero, searchTep]);
  const hasTepFilters =
    tepFilterArticle !== 'all' || tepFilterCouleur !== 'all' || tepFilterTaille !== 'all' || !tepHideZero || !!searchTep.trim();

  // Totaux par article TEP (Polo ML, Polo MC, Sweatshirt)
  const tepTotalsByArticle = useMemo(() => {
    return TEP_ARTICLES.map((t) => {
      const items = dayRows.filter(
        (r) => r.section === 'tep' && r.article.trim().toLowerCase() === t.key.toLowerCase(),
      );
      return {
        ...t,
        count: items.length,
        initial: items.reduce((s, r) => s + r.stock_initial, 0),
        entrees: items.reduce((s, r) => s + r.entrees, 0),
        sorties: items.reduce((s, r) => s + r.sorties, 0),
        final: items.reduce((s, r) => s + r.stock_final, 0),
        items,
      };
    });
  }, [dayRows]);

  // Catalogue officiel filtré (reconnaît aussi les alias/variantes)
  const filteredCatalogue = useMemo(() => {
    const q = searchCat.trim().toLowerCase();
    return catalogue.filter((c) => {
      if (!q) return true;
      return `${c.nom_officiel} ${c.code} ${(c.alias ?? []).join(' ')} ${(c.couleurs ?? []).join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [catalogue, searchCat]);

  // Récapitulatif par jour (onglet Historique)
  const recapParJour = useMemo(() => {
    const map = new Map<
      string,
      { date: string; nbLignes: number; entrees: number; sorties: number; final: number; auteurs: Set<string> }
    >();
    for (const r of allRows) {
      const cur = map.get(r.date_inventaire) ?? {
        date: r.date_inventaire,
        nbLignes: 0,
        entrees: 0,
        sorties: 0,
        final: 0,
        auteurs: new Set<string>(),
      };
      cur.nbLignes += 1;
      cur.entrees += r.entrees;
      cur.sorties += r.sorties;
      cur.final += r.stock_final;
      if (r.auteur_nom) cur.auteurs.add(r.auteur_nom);
      map.set(r.date_inventaire, cur);
    }
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [allRows]);

  const kpis = useMemo(() => {
    const scope = tab === 'tep' ? dayRows.filter((r) => r.section === 'tep') : tab === 'catalogue' ? dayCatRows : dayRows;
    return {
      initial: scope.reduce((s, r) => s + r.stock_initial, 0),
      entrees: scope.reduce((s, r) => s + r.entrees, 0),
      sorties: scope.reduce((s, r) => s + r.sorties, 0),
      final: scope.reduce((s, r) => s + r.stock_final, 0),
    };
  }, [tab, dayRows, dayCatRows]);

  function openEditModal(row: InventaireJournalierRow) {
    setEditingRow(row);
    setEditArticle(row.article);
    setEditInit(String(row.stock_initial));
    setEditEntrees(String(row.entrees));
    setEditSorties(String(row.sorties));
    setEditRemarque(row.remarque ?? '');
    setEditMotif('');
  }

  const renderRowItem = (r: InventaireJournalierRow) => (
    <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3 text-xs">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {r.image_url ? (
          <img src={r.image_url} alt={r.article} className="h-12 w-12 shrink-0 rounded-lg border object-cover" />
        ) : (
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-surface text-lg">
            {r.section === 'tep' ? '👕' : '📦'}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="font-bold text-ink">{r.article}</div>
          <ArticleSpecsBadges couleur={r.couleur} taille={r.taille} compact />
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-gray-500">
            <span>📅 {formatDate(r.date_inventaire)}</span>
            <span>👤 {r.auteur_nom || 'Stock'}</span>
            {r.remarque && <span className="italic text-gray-600">« {r.remarque} »</span>}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="grid grid-cols-4 gap-1.5 text-center">
          <div className="rounded bg-surface px-2 py-1">
            <div className="text-[10px] text-gray-500">Init.</div>
            <div className="font-bold text-ink">{r.stock_initial}</div>
          </div>
          <div className="rounded bg-green-50 px-2 py-1">
            <div className="text-[10px] text-green-700">Entrées</div>
            <div className="font-bold text-green-800">+{r.entrees}</div>
          </div>
          <div className="rounded bg-red-50 px-2 py-1">
            <div className="text-[10px] text-brand">Sorties</div>
            <div className="font-bold text-brand">−{r.sorties}</div>
          </div>
          <div className="rounded border border-ink/20 bg-ink/5 px-2 py-1">
            <div className="text-[10px] font-semibold text-gray-600">Final</div>
            <div className="font-extrabold text-ink">{r.stock_final}</div>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => openEditModal(r)}
            className="min-h-[36px] rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
          >
            ✎ Corriger
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <div className="flex items-center gap-2">
            {!canEdit && (
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">
                👁 Consultation seule
              </span>
            )}
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              aria-label="Date d'inventaire"
              className="!min-h-[40px] text-xs font-bold"
            />
          </div>
        }
      >
        Inventaire journalier
      </PageTitle>

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'catalogue', label: `📦 Catalogue (${dayCatRows.length})` },
          { v: 'tep', label: `👕 TEP (${dayRows.filter((r) => r.section === 'tep').length})` },
          { v: 'historique', label: `📜 Historique (${recapParJour.length} j)` },
        ]}
      />

      {/* KPIs du jour */}
      {tab !== 'historique' && (
        <div className="grid grid-cols-4 gap-2">
          <div className="rounded-xl border border-gray-200 bg-surface p-2.5 text-center">
            <div className="text-lg font-bold text-ink">{kpis.initial}</div>
            <div className="text-[10px] font-semibold text-gray-500">Stock initial</div>
          </div>
          <div className="rounded-xl border border-green-200 bg-green-50/70 p-2.5 text-center">
            <div className="text-lg font-bold text-green-800">+{kpis.entrees}</div>
            <div className="text-[10px] font-semibold text-green-900">Entrées</div>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50/70 p-2.5 text-center">
            <div className="text-lg font-bold text-brand">−{kpis.sorties}</div>
            <div className="text-[10px] font-semibold text-brand">Sorties</div>
          </div>
          <div className="rounded-xl border border-ink/25 bg-white p-2.5 text-center">
            <div className="text-lg font-extrabold text-ink">{kpis.final}</div>
            <div className="text-[10px] font-bold text-ink">Stock final</div>
          </div>
        </div>
      )}

      {/* Anti double-comptage : mouvements automatiques du jour déjà enregistrés */}
      {tab !== 'historique' && autoMouvementsDay.length > 0 && (
        <Card className="border-blue-200 bg-blue-50/50 p-3 text-xs">
          <div className="font-bold text-blue-950">
            ℹ {autoMouvementsDay.length} mouvement(s) automatique(s) déjà comptabilisé(s) le {formatDate(selectedDate)} (réceptions chaîne / réservations)
          </div>
          <div className="mt-1 text-[11px] text-blue-900">
            Ne les ressaisissez pas ci-dessous : ils sont déjà intégrés au stock réel afin d&apos;éviter tout double comptage.
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {autoMouvementsDay.slice(0, 8).map((m) => (
              <span key={m.id} className="rounded border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-ink">
                {m.type_mouvement === 'entree' ? '➕' : '➖'} {m.quantite} · {m.article}
              </span>
            ))}
          </div>
        </Card>
      )}

      {/* ONGLET 1 : CATALOGUE TENUE PRO */}
      {tab === 'catalogue' && (
        <div className="flex flex-col gap-4">
          {canEdit && (
            <Card className="flex flex-col gap-3 border-2 border-brand/30 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif text-sm font-bold text-ink">
                  Saisir un article du catalogue Tenue Pro ({formatDate(selectedDate)})
                </h2>
                {pickedCat && (
                  <button
                    type="button"
                    onClick={() => setPickedCat(null)}
                    className="text-xs font-bold text-gray-500 hover:text-brand"
                  >
                    ✕ Changer d&apos;article
                  </button>
                )}
              </div>

              {!pickedCat ? (
                <>
                  <Input
                    type="search"
                    placeholder="Rechercher un article du catalogue Tenue Pro (ex: Blouse, Pantalon, Veste, Tablier…)"
                    value={searchCat}
                    onChange={(e) => setSearchCat(e.target.value)}
                    className="!min-h-[44px] text-sm"
                  />
                  {loadingCat ? (
                    <Spinner />
                  ) : (
                    <div className="grid max-h-[340px] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4">
                      {filteredCatalogue.slice(0, 48).map((prod) => (
                        <button
                          key={prod.id}
                          type="button"
                          onClick={() => pickCatalogueItem(prod)}
                          className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-left transition-all hover:border-brand hover:shadow-sm"
                        >
                          {prod.image_url ? (
                            <img
                              src={prod.image_url}
                              alt={prod.nom_officiel}
                              loading="lazy"
                              className="h-24 w-full object-cover bg-surface"
                            />
                          ) : (
                            <div className="flex h-24 w-full items-center justify-center bg-surface text-2xl">📦</div>
                          )}
                          <div className="p-2">
                            <div className="line-clamp-2 text-xs font-bold leading-tight text-ink">{prod.nom_officiel}</div>
                            <div className="mt-0.5 truncate text-[10px] uppercase text-gray-400">{prod.categorie}</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-surface/60 p-2.5">
                    {pickedCat.image_url && (
                      <img
                        src={pickedCat.image_url}
                        alt={pickedCat.nom_officiel}
                        className="h-16 w-16 shrink-0 rounded-lg border object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-serif text-sm font-bold text-ink">{pickedCat.nom_officiel}</div>
                      <div className="text-[11px] uppercase text-gray-500">Référentiel officiel · {pickedCat.categorie}</div>
                    </div>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-gray-700">Couleur</label>
                      <Select
                        value={catCouleur}
                        onChange={(e) => {
                          const c = e.target.value;
                          setCatCouleur(c);
                          setCatInit(String(findSuggestedInitial('catalogue', pickedCat.nom_officiel, c, catTaille)));
                        }}
                        className="!min-h-[44px] w-full text-xs font-semibold"
                      >
                        <option value="">— Standard —</option>
                        {[...new Set([...(pickedCat.couleurs ?? []), ...COULEURS_STANDARD])].map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-gray-700">Taille</label>
                      <Select
                        value={catTaille}
                        onChange={(e) => {
                          const t = e.target.value;
                          setCatTaille(t);
                          setCatInit(String(findSuggestedInitial('catalogue', pickedCat.nom_officiel, catCouleur, t)));
                        }}
                        className="!min-h-[44px] w-full text-xs font-semibold"
                      >
                        {[...new Set([...(pickedCat.tailles ?? []), ...TAILLES_STANDARD])].map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-gray-700">Stock initial</label>
                      <QtyStepper value={catInit} onChange={setCatInit} min={0} ariaLabel="Stock initial" className="w-full" />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-green-800">+ Entrées</label>
                      <QtyStepper value={catEntrees} onChange={setCatEntrees} min={0} ariaLabel="Entrées" className="w-full" />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-brand">− Sorties</label>
                      <QtyStepper value={catSorties} onChange={setCatSorties} min={0} ariaLabel="Sorties" className="w-full" />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-xs">
                    <span className="font-semibold text-gray-600">Stock final calculé :</span>
                    <span className="text-base font-extrabold text-ink">
                      {(parseInt(catInit, 10) || 0) + (parseInt(catEntrees, 10) || 0) - (parseInt(catSorties, 10) || 0)} pcs
                    </span>
                  </div>

                  <Input
                    value={catRemarque}
                    onChange={(e) => setCatRemarque(e.target.value)}
                    placeholder="Remarque (optionnel)"
                    className="!min-h-[42px] text-xs"
                  />

                  <Btn
                    type="button"
                    variant="green"
                    block
                    disabled={saveLigne.isPending}
                    onClick={() =>
                      saveLigne.mutate({
                        date: selectedDate,
                        section: 'catalogue',
                        articleId: pickedCat.id,
                        article: pickedCat.nom_officiel,
                        couleur: catCouleur,
                        taille: catTaille,
                        stockInitial: parseInt(catInit, 10) || 0,
                        entrees: parseInt(catEntrees, 10) || 0,
                        sorties: parseInt(catSorties, 10) || 0,
                        remarque: catRemarque,
                        catalogueProduitId: pickedCat.catalogue_produit_id,
                        imageUrl: pickedCat.image_url || '',
                      })
                    }
                    className="!min-h-[50px] text-sm font-extrabold"
                  >
                    {saveLigne.isPending ? 'Enregistrement…' : '✔ Valider cette ligne d’inventaire'}
                  </Btn>
                </div>
              )}
            </Card>
          )}

          {/* Lignes saisies ce jour (Catalogue) */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
              Inventaire Catalogue du {formatDate(selectedDate)} ({dayCatRows.length})
            </h3>
            {loadingInv ? (
              <Spinner />
            ) : dayCatRows.length === 0 ? (
              <Empty text="Aucune saisie Catalogue enregistrée pour cette date." />
            ) : (
              dayCatRows.map(renderRowItem)
            )}
          </div>
        </div>
      )}

      {/* ONGLET 2 : PARTIE SÉPARÉE "TEP" (PML, PMC, T-shirt — par article, couleur et taille + total par article) */}
      {tab === 'tep' && (
        <div className="flex flex-col gap-4">
          {/* Filtres rapides PML / PMC / T-shirt dès le début */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-gray-400">Filtre :</span>
              <button
                type="button"
                onClick={() => setTepFilterArticle('all')}
                className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                  tepFilterArticle === 'all'
                    ? 'border-ink bg-ink text-white'
                    : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                }`}
              >
                Tous ({allDayTepRows.length})
              </button>
              {tepTotalsByArticle.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    const next = tepFilterArticle === t.key ? 'all' : t.key;
                    setTepFilterArticle(next);
                    if (next !== 'all') {
                      setTepArticle(next);
                      setTepInit(String(findSuggestedInitial('tep', next, tepCouleur, tepTaille)));
                    }
                  }}
                  className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                    tepFilterArticle === t.key
                      ? 'border-brand bg-brand text-white'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                  }`}
                >
                  {t.short} · {t.final} pcs
                </button>
              ))}
            </div>
            {hasTepFilters && (
              <button
                type="button"
                onClick={() => {
                  setTepFilterArticle('all');
                  setTepFilterCouleur('all');
                  setTepFilterTaille('all');
                  setTepHideZero(true);
                  setSearchTep('');
                }}
                className="text-xs font-semibold text-brand hover:underline"
              >
                Réinitialiser
              </button>
            )}
          </div>

          {/* Totaux par article TEP (cliquables pour filtrer) */}
          <div className="grid gap-2.5 sm:grid-cols-3">
            {tepTotalsByArticle.map((t) => {
              const selected = tepFilterArticle === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTepFilterArticle((prev) => (prev === t.key ? 'all' : t.key))}
                  className="text-left"
                >
                  <Card
                    className={`flex flex-col gap-1.5 border-l-4 p-3 transition-all ${
                      selected
                        ? 'border-brand ring-2 ring-brand/30'
                        : 'border-brand/60 hover:border-brand'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-serif text-sm font-bold text-ink">
                        <span className="rounded bg-brand/10 px-1.5 py-0.5 font-sans text-[10px] font-extrabold text-brand">
                          {t.short}
                        </span>
                        <span>{t.label}</span>
                      </span>
                      <span className="rounded-full bg-ink px-2.5 py-0.5 text-xs font-extrabold text-white">
                        {t.final} pcs
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px] text-gray-600">
                      <span>Init : <strong>{t.initial}</strong></span>
                      <span className="text-green-800">Entrées : <strong>+{t.entrees}</strong></span>
                      <span className="text-brand">Sorties : <strong>−{t.sorties}</strong></span>
                    </div>
                    <div className="text-[10px] text-gray-400">
                      {t.count} ligne{t.count > 1 ? 's' : ''} (couleur × taille) ce jour
                      {selected ? ' · Filtre actif' : ''}
                    </div>
                  </Card>
                </button>
              );
            })}
          </div>

          {canEdit && (
            <Card className="flex flex-col gap-3 border-2 border-brand/30 p-3.5">
              <h2 className="font-serif text-sm font-bold text-ink">
                👕 Saisie TEP — par article, couleur et taille ({formatDate(selectedDate)})
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-gray-700">Article TEP *</label>
                  <Select
                    value={tepArticle}
                    onChange={(e) => {
                      const a = e.target.value;
                      setTepArticle(a);
                      setTepInit(String(findSuggestedInitial('tep', a, tepCouleur, tepTaille)));
                    }}
                    className="!min-h-[44px] w-full text-xs font-bold"
                  >
                    {TEP_ARTICLES.map((t) => (
                      <option key={t.key} value={t.key}>{t.icon} {t.label}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-gray-700">Couleur * (choisir ou écrire)</label>
                  <Input
                    list="tep-couleurs-datalist"
                    value={tepCouleur}
                    onChange={(e) => {
                      const c = e.target.value;
                      setTepCouleur(c);
                      setTepInit(String(findSuggestedInitial('tep', tepArticle, c, tepTaille)));
                    }}
                    placeholder="Choisir ou saisir une couleur…"
                    className="!min-h-[44px] w-full text-xs font-semibold"
                  />
                  <datalist id="tep-couleurs-datalist">
                    {COULEURS_STANDARD.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {COULEURS_STANDARD.slice(0, 8).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setTepCouleur(c);
                          setTepInit(String(findSuggestedInitial('tep', tepArticle, c, tepTaille)));
                        }}
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          tepCouleur.trim().toLowerCase() === c.toLowerCase()
                            ? 'border-brand bg-brand text-white'
                            : 'border-gray-300 bg-white text-ink hover:border-brand'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-gray-700">Taille *</label>
                  <Select
                    value={tepTaille}
                    onChange={(e) => {
                      const t = e.target.value;
                      setTepTaille(t);
                      setTepInit(String(findSuggestedInitial('tep', tepArticle, tepCouleur, t)));
                    }}
                    className="!min-h-[44px] w-full text-xs font-semibold"
                  >
                    {TAILLES_STANDARD.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-gray-700">Stock initial</label>
                  <QtyStepper value={tepInit} onChange={setTepInit} min={0} ariaLabel="Stock initial TEP" className="w-full" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-green-800">+ Entrées</label>
                  <QtyStepper value={tepEntrees} onChange={setTepEntrees} min={0} ariaLabel="Entrées TEP" className="w-full" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-brand">− Sorties</label>
                  <QtyStepper value={tepSorties} onChange={setTepSorties} min={0} ariaLabel="Sorties TEP" className="w-full" />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-xs">
                <span className="font-semibold text-gray-600">Stock final calculé :</span>
                <span className="text-base font-extrabold text-ink">
                  {(parseInt(tepInit, 10) || 0) + (parseInt(tepEntrees, 10) || 0) - (parseInt(tepSorties, 10) || 0)} pcs
                </span>
              </div>

              <Input
                value={tepRemarque}
                onChange={(e) => setTepRemarque(e.target.value)}
                placeholder="Remarque TEP (optionnel)"
                className="!min-h-[42px] text-xs"
              />

              <Btn
                type="button"
                variant="green"
                block
                disabled={saveLigne.isPending || !tepCouleur.trim()}
                onClick={() =>
                  saveLigne.mutate({
                    date: selectedDate,
                    section: 'tep',
                    articleId: tepRefByName.get(tepArticle.toLowerCase())?.id ?? null,
                    article: tepArticle,
                    couleur: tepCouleur.trim(),
                    taille: tepTaille,
                    stockInitial: parseInt(tepInit, 10) || 0,
                    entrees: parseInt(tepEntrees, 10) || 0,
                    sorties: parseInt(tepSorties, 10) || 0,
                    remarque: tepRemarque,
                  })
                }
                className="!min-h-[50px] text-sm font-extrabold"
              >
                {saveLigne.isPending ? 'Enregistrement…' : `✔ Valider TEP (${tepArticle} · ${tepCouleur.trim() || '—'} · ${tepTaille})`}
              </Btn>
            </Card>
          )}

          {/* Barre de filtres TEP */}
          <div className="flex flex-col gap-2 rounded-xl border border-gray-200 bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTepFilterArticle('all')}
                  className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                    tepFilterArticle === 'all'
                      ? 'border-ink bg-ink text-white'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                  }`}
                >
                  Tous ({allDayTepRows.length})
                </button>
                {tepTotalsByArticle.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTepFilterArticle((prev) => (prev === t.key ? 'all' : t.key))}
                    className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                      tepFilterArticle === t.key
                        ? 'border-brand bg-brand text-white'
                        : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                    }`}
                  >
                    {t.short} ({t.count})
                  </button>
                ))}
              </div>

              {hasTepFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setTepFilterArticle('all');
                    setTepFilterCouleur('all');
                    setTepFilterTaille('all');
                    setTepHideZero(true);
                    setSearchTep('');
                  }}
                  className="text-xs font-semibold text-brand hover:underline"
                >
                  Réinitialiser
                </button>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-4">
              <Input
                type="search"
                placeholder="Rechercher couleur, taille, note…"
                value={searchTep}
                onChange={(e) => setSearchTep(e.target.value)}
                className="!min-h-[38px] text-xs sm:col-span-2"
              />
              <Select
                value={tepFilterCouleur}
                onChange={(e) => setTepFilterCouleur(e.target.value)}
                className="!min-h-[38px] text-xs"
              >
                <option value="all">Toutes les couleurs</option>
                {tepCouleurOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
              <Select
                value={tepFilterTaille}
                onChange={(e) => setTepFilterTaille(e.target.value)}
                className="!min-h-[38px] text-xs"
              >
                <option value="all">Toutes les tailles</option>
                {tepTailleOptions.map((s) => (
                  <option key={s} value={s}>Taille {s}</option>
                ))}
              </Select>
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-600">
              <input
                type="checkbox"
                checked={!tepHideZero}
                onChange={(e) => setTepHideZero(!e.target.checked)}
                className="rounded border-gray-300 accent-brand"
              />
              <span>Afficher aussi les lignes à stock = 0</span>
            </label>
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
              Détail TEP du {formatDate(selectedDate)} ({dayTepRows.length}{hasTepFilters ? ` / ${allDayTepRows.length}` : ''})
            </h3>
            {loadingInv ? (
              <Spinner />
            ) : dayTepRows.length === 0 ? (
              <Empty text="Aucune saisie TEP enregistrée pour cette date." />
            ) : (
              dayTepRows.map(renderRowItem)
            )}
          </div>
        </div>
      )}

      {/* ONGLET 3 : HISTORIQUE PAR JOUR & CORRECTIONS TRACÉES */}
      {tab === 'historique' && (
        <div className="flex flex-col gap-4">
          <Card className="overflow-hidden p-0">
            <div className="border-b border-gray-200 bg-surface px-3.5 py-2.5 text-xs font-bold text-ink">
              📅 Récapitulatif par jour (cliquez sur une date pour consulter)
            </div>
            {recapParJour.length === 0 ? (
              <div className="p-4 text-center text-xs text-gray-500">Aucun inventaire enregistré.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50 text-[10px] font-bold uppercase text-gray-500">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-2 py-2 text-center">Lignes</th>
                      <th className="px-2 py-2 text-center">Entrées</th>
                      <th className="px-2 py-2 text-center">Sorties</th>
                      <th className="px-2 py-2 text-center">Stock final</th>
                      <th className="px-3 py-2">Auteur(s)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {recapParJour.map((j) => (
                      <tr
                        key={j.date}
                        onClick={() => {
                          setSelectedDate(j.date);
                          setTab('catalogue');
                        }}
                        className="cursor-pointer hover:bg-surface/70"
                      >
                        <td className="px-3 py-2 font-bold text-brand">{formatDate(j.date)}</td>
                        <td className="px-2 py-2 text-center font-semibold">{j.nbLignes}</td>
                        <td className="px-2 py-2 text-center font-bold text-green-800">+{j.entrees}</td>
                        <td className="px-2 py-2 text-center font-bold text-brand">−{j.sorties}</td>
                        <td className="px-2 py-2 text-center font-extrabold text-ink">{j.final}</td>
                        <td className="px-3 py-2 text-gray-600">{[...j.auteurs].join(', ') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="flex flex-col gap-2 p-3.5">
            <h3 className="font-serif text-sm font-bold text-ink">📜 Journal des saisies et corrections tracées</h3>
            {loadingHisto ? (
              <Spinner />
            ) : historique.length === 0 ? (
              <Empty text="Aucun mouvement d'historique enregistré." />
            ) : (
              <div className="flex flex-col divide-y divide-gray-100">
                {historique.map((h) => (
                  <div key={h.id} className="flex flex-col gap-1 py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase ${
                            h.action === 'correction' ? 'bg-amber-100 text-amber-900' : 'bg-green-100 text-green-800'
                          }`}
                        >
                          {h.action === 'correction' ? '✎ Correction' : '✚ Saisie'}
                        </span>
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-bold uppercase text-gray-600">
                          {h.section === 'tep' ? 'TEP' : 'Catalogue'}
                        </span>
                        <span className="font-bold text-ink">
                          {h.article}
                          {h.couleur ? ` · ${h.couleur}` : ''}
                          {h.taille ? ` · T.${h.taille}` : ''}
                        </span>
                      </div>
                      <span className="text-[11px] text-gray-500">
                        👤 {h.auteur_nom || 'Stock'} · {formatDateTime(h.created_at)}
                      </span>
                    </div>
                    <div className="text-[11px] text-gray-600">
                      {h.action === 'correction' ? (
                        <>
                          Stock final : <span className="text-red-700 line-through">{h.ancien_stock_final ?? 0}</span>
                          {' → '}
                          <strong className="text-green-800">{h.nouveau_stock_final ?? 0} pcs</strong>
                          {' · '}
                          (Entrées {h.anciennes_entrees ?? 0}→{h.nouvelles_entrees ?? 0} · Sorties {h.anciennes_sorties ?? 0}→{h.nouvelles_sorties ?? 0})
                        </>
                      ) : (
                        <>
                          Init <strong>{h.nouveau_stock_initial ?? 0}</strong> · Entrées <strong className="text-green-800">+{h.nouvelles_entrees ?? 0}</strong> · Sorties <strong className="text-brand">−{h.nouvelles_sorties ?? 0}</strong> → Final <strong>{h.nouveau_stock_final ?? 0} pcs</strong>
                        </>
                      )}
                    </div>
                    {h.motif && (
                      <div className="text-[11px] italic text-amber-900">
                        Motif : {h.motif}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* MODALE DE CORRECTION TRACÉE (Responsable Stock uniquement) */}
      {canEdit && editingRow && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-2 sm:items-center"
          onClick={() => setEditingRow(null)}
        >
          <div
            className="flex w-full max-w-lg flex-col gap-3 rounded-2xl bg-white p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-2">
              <div>
                <h2 className="font-serif text-base font-bold text-ink">✎ Corriger la ligne d&apos;inventaire</h2>
                <div className="text-xs text-gray-500">
                  {editingRow.article} {editingRow.couleur ? `· ${editingRow.couleur}` : ''} {editingRow.taille ? `· T.${editingRow.taille}` : ''} ({formatDate(editingRow.date_inventaire)})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-surface text-xs font-bold text-gray-600"
              >
                ✕
              </button>
            </div>

            {editingRow.section === 'tep' && (
              <div>
                <label className="mb-1.5 block text-xs font-bold text-gray-700">
                  Type d&apos;article TEP (PML / PMC / T-shirt)
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {TEP_ARTICLES.map((t) => {
                    const active = editArticle === t.key;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => setEditArticle(t.key)}
                        className={`flex flex-col items-center justify-center rounded-lg border px-2 py-2 text-center transition-colors ${
                          active
                            ? 'border-brand bg-brand text-white'
                            : 'border-gray-200 bg-white text-ink hover:border-gray-400'
                        }`}
                      >
                        <span className="text-xs font-extrabold">{t.short}</span>
                        <span className={`text-[10px] leading-tight ${active ? 'text-white/90' : 'text-gray-500'}`}>
                          {t.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {editArticle !== editingRow.article && (
                  <p className="mt-1 text-[11px] font-semibold text-amber-800">
                    Changement : {editingRow.article} → {editArticle} (stock transféré automatiquement)
                  </p>
                )}
              </div>
            )}

            <div className="grid gap-2.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-gray-700">Stock initial</label>
                <QtyStepper value={editInit} onChange={setEditInit} min={0} ariaLabel="Corriger stock initial" className="w-full" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-green-800">+ Entrées</label>
                <QtyStepper value={editEntrees} onChange={setEditEntrees} min={0} ariaLabel="Corriger entrées" className="w-full" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-brand">− Sorties</label>
                <QtyStepper value={editSorties} onChange={setEditSorties} min={0} ariaLabel="Corriger sorties" className="w-full" />
              </div>
            </div>

            <div className="rounded-lg bg-surface px-3 py-2 text-xs">
              Nouveau stock final :{' '}
              <strong className="text-sm text-ink">
                {(parseInt(editInit, 10) || 0) + (parseInt(editEntrees, 10) || 0) - (parseInt(editSorties, 10) || 0)} pcs
              </strong>{' '}
              <span className="text-gray-500">(ancien : {editingRow.stock_final} pcs — seul l&apos;écart sera appliqué au stock réel)</span>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-brand">Motif de la correction *</label>
              <Input
                value={editMotif}
                onChange={(e) => setEditMotif(e.target.value)}
                placeholder="Ex: Erreur de comptage, colis retrouvé…"
                className="!min-h-[42px] w-full text-xs"
              />
            </div>

            <Input
              value={editRemarque}
              onChange={(e) => setEditRemarque(e.target.value)}
              placeholder="Remarque (optionnel)"
              className="!min-h-[40px] w-full text-xs"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Btn
                type="button"
                variant="danger"
                disabled={deleteLigne.isPending || saveLigne.isPending || !editMotif.trim()}
                onClick={() => {
                  if (!window.confirm(`Supprimer définitivement la ligne « ${editingRow.article} · ${editingRow.couleur} · T.${editingRow.taille} » ?\n(Cette suppression restera tracée dans l’historique.)`)) {
                    return;
                  }
                  deleteLigne.mutate({ id: editingRow.id, motif: editMotif.trim() });
                }}
                className="!min-h-[42px] px-3 text-xs font-bold"
              >
                {deleteLigne.isPending ? 'Suppression…' : '🗑 Supprimer'}
              </Btn>
              <div className="flex items-center gap-2">
                <Btn type="button" variant="ghost" onClick={() => setEditingRow(null)}>
                  Annuler
                </Btn>
                <Btn
                  type="button"
                  variant="green"
                  disabled={saveLigne.isPending || deleteLigne.isPending || !editMotif.trim()}
                  onClick={() =>
                    saveLigne.mutate({
                      date: editingRow.date_inventaire,
                      section: editingRow.section,
                      article: editingRow.section === 'tep' ? editArticle : editingRow.article,
                      couleur: editingRow.couleur,
                      taille: editingRow.taille,
                      stockInitial: parseInt(editInit, 10) || 0,
                      entrees: parseInt(editEntrees, 10) || 0,
                      sorties: parseInt(editSorties, 10) || 0,
                      remarque: editRemarque,
                      motif: editMotif.trim(),
                      catalogueProduitId: editingRow.catalogue_produit_id,
                      imageUrl: editingRow.image_url,
                      editTepId: editingRow.section === 'tep' ? editingRow.id : null,
                      originalArticle: editingRow.article,
                    })
                  }
                  className="!min-h-[44px] px-4 text-xs font-extrabold"
                >
                  {saveLigne.isPending ? 'Enregistrement…' : '✔ Enregistrer la correction'}
                </Btn>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
