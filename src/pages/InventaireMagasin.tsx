import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { todayDateStr } from '../lib/planJour';
import { formatDate, formatDateTime } from '../lib/format';
import { Btn, Empty, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

type CategorieMP = 'Tissu' | 'Mercerie' | 'Emballage';

interface MatierePremiere {
  id: string;
  ref: string;
  nom: string;
  categorie: CategorieMP;
  type: string | null;
  composition: string | null;
  caracteristiques: string | null;
  unite: string;
  cout_unitaire: number;
  stock_actuel: number;
  seuil_alerte: number;
  actif: boolean;
}

interface InventaireMPRow {
  id: string;
  date_inventaire: string;
  matiere_id: string;
  ref: string;
  nom: string;
  categorie: CategorieMP;
  unite: string;
  stock_initial: number;
  entrees: number;
  sorties: number;
  stock_final: number;
  remarque: string | null;
  auteur_id: string | null;
  auteur_nom: string | null;
  created_at: string;
  updated_at: string;
}

interface InventaireMPHisto {
  id: string;
  inventaire_id: string | null;
  date_inventaire: string;
  matiere_id: string | null;
  ref: string;
  nom: string;
  unite: string;
  action: 'creation' | 'correction';
  ancien_initial: number | null;
  ancien_entrees: number | null;
  ancien_sorties: number | null;
  ancien_final: number | null;
  nouveau_initial: number;
  nouveau_entrees: number;
  nouveau_sorties: number;
  nouveau_final: number;
  motif: string | null;
  auteur_nom: string | null;
  created_at: string;
}

const CAT_BADGE: Record<CategorieMP, string> = {
  Tissu: 'bg-slate-100 text-slate-700 border-slate-200',
  Mercerie: 'bg-amber-50 text-amber-800 border-amber-200',
  Emballage: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

const UNITES_STD = ['m', 'kg', 'pièce', 'rouleau', 'bobine', 'boîte', 'lot', 'paire', 'cm'];

function fmtQty(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return '0';
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
}

function fmtCost(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v) || v <= 0) return '';
  return `${v.toFixed(2)} DT`;
}

function csvCell(v: unknown): string {
  const s = String(v ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

export default function InventaireMagasin() {
  const { hasAnyRole } = useAuth();
  const canEdit = hasAnyRole(['magasin', 'ordo', 'responsable', 'admin']);
  const qc = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = useState<'referentiel' | 'jour' | 'historique'>('referentiel');
  const [selectedDate, setSelectedDate] = useState(() => todayDateStr());
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'Toutes' | CategorieMP>('Toutes');
  const [onlyPending, setOnlyPending] = useState(false);

  // Modale saisie / correction d'une matière
  const [activeMat, setActiveMat] = useState<MatierePremiere | null>(null);
  const [activeExisting, setActiveExisting] = useState<InventaireMPRow | null>(null);
  const [fInit, setFInit] = useState('0');
  const [fEntrees, setFEntrees] = useState('0');
  const [fSorties, setFSorties] = useState('0');
  const [fRemarque, setFRemarque] = useState('');
  const [fMotif, setFMotif] = useState('');

  // Modale ajout d'une nouvelle matière première
  const [showAddMat, setShowAddMat] = useState(false);
  const [nCat, setNCat] = useState<CategorieMP>('Tissu');
  const [nRef, setNRef] = useState('');
  const [nNom, setNNom] = useState('');
  const [nType, setNType] = useState('');
  const [nComposition, setNComposition] = useState('');
  const [nCarac, setNCarac] = useState('');
  const [nUnite, setNUnite] = useState('m');
  const [nCout, setNCout] = useState('0');
  const [nStock, setNStock] = useState('0');
  const [nSeuil, setNSeuil] = useState('0');

  const { data: matieres = [], isLoading: loadingRef } = useQuery({
    queryKey: ['referentiel_matieres_premieres'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('referentiel_matieres_premieres')
        .select('*')
        .eq('actif', true)
        .order('ref', { ascending: true });
      if (error) throw error;
      return (data ?? []) as MatierePremiere[];
    },
  });

  const { data: allRows = [], isLoading: loadingInv } = useQuery({
    queryKey: ['inventaire_magasin_mp'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('inventaire_magasin_mp')
        .select('*')
        .order('date_inventaire', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as InventaireMPRow[];
    },
  });

  const { data: historique = [], isLoading: loadingHisto } = useQuery({
    queryKey: ['inventaire_magasin_mp_historique'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('inventaire_magasin_mp_historique')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) return [] as InventaireMPHisto[];
      return (data ?? []) as InventaireMPHisto[];
    },
  });

  const dayRows = useMemo(
    () => allRows.filter((r) => r.date_inventaire === selectedDate),
    [allRows, selectedDate],
  );

  const dayByMatId = useMemo(() => {
    const m = new Map<string, InventaireMPRow>();
    for (const r of dayRows) m.set(r.matiere_id, r);
    return m;
  }, [dayRows]);

  const catCounts = useMemo(() => {
    const c = { Toutes: matieres.length, Tissu: 0, Mercerie: 0, Emballage: 0 };
    for (const m of matieres) c[m.categorie] = (c[m.categorie] ?? 0) + 1;
    return c;
  }, [matieres]);

  const filteredMatieres = useMemo(() => {
    const q = search.trim().toLowerCase();
    return matieres.filter((m) => {
      if (catFilter !== 'Toutes' && m.categorie !== catFilter) return false;
      if (onlyPending && dayByMatId.has(m.id)) return false;
      if (!q) return true;
      const hay = `${m.ref} ${m.nom} ${m.categorie} ${m.type ?? ''} ${m.composition ?? ''} ${m.caracteristiques ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [matieres, catFilter, onlyPending, dayByMatId, search]);

  const filteredDayRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dayRows;
    return dayRows.filter((r) =>
      `${r.ref} ${r.nom} ${r.categorie} ${r.remarque ?? ''} ${r.auteur_nom ?? ''}`.toLowerCase().includes(q),
    );
  }, [dayRows, search]);

  const filteredHisto = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return historique;
    return historique.filter((h) =>
      `${h.ref} ${h.nom} ${h.motif ?? ''} ${h.auteur_nom ?? ''} ${h.date_inventaire}`.toLowerCase().includes(q),
    );
  }, [historique, search]);

  const dayTotals = useMemo(() => {
    let entrees = 0;
    let sorties = 0;
    let final = 0;
    for (const r of dayRows) {
      entrees += Number(r.entrees ?? 0);
      sorties += Number(r.sorties ?? 0);
      final += Number(r.stock_final ?? 0);
    }
    return { count: dayRows.length, entrees, sorties, final };
  }, [dayRows]);

  function suggestNextRef(cat: CategorieMP): string {
    const prefix = cat === 'Tissu' ? 'TIS' : cat === 'Mercerie' ? 'MER' : 'EMB';
    let maxNum = 0;
    for (const m of matieres) {
      const match = m.ref.match(new RegExp(`^${prefix}-(\\d+)$`, 'i'));
      if (match) maxNum = Math.max(maxNum, Number(match[1]));
    }
    return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
  }

  function openSaisie(m: MatierePremiere) {
    const existing = dayByMatId.get(m.id) ?? null;
    setActiveMat(m);
    setActiveExisting(existing);
    if (existing) {
      setFInit(String(existing.stock_initial));
      setFEntrees(String(existing.entrees));
      setFSorties(String(existing.sorties));
      setFRemarque(existing.remarque ?? '');
      setFMotif('');
    } else {
      // Pré-remplir avec le dernier stock_final antérieur ou le stock_actuel du référentiel
      const prev = allRows.find((r) => r.matiere_id === m.id && r.date_inventaire < selectedDate);
      const suggestedInit = prev ? Number(prev.stock_final) : Number(m.stock_actuel ?? 0);
      setFInit(String(suggestedInit));
      setFEntrees('0');
      setFSorties('0');
      setFRemarque('');
      setFMotif('');
    }
  }

  function openAddModal() {
    const cat: CategorieMP = catFilter === 'Toutes' ? 'Tissu' : catFilter;
    setNCat(cat);
    setNRef(suggestNextRef(cat));
    setNNom('');
    setNType('');
    setNComposition('');
    setNCarac('');
    setNUnite(cat === 'Tissu' ? 'm' : 'pièce');
    setNCout('0');
    setNStock('0');
    setNSeuil('0');
    setShowAddMat(true);
  }

  const saveInvMut = useMutation({
    mutationFn: async () => {
      if (!activeMat) throw new Error('Aucune matière sélectionnée.');
      const initVal = Number(fInit || 0);
      const entVal = Number(fEntrees || 0);
      const sorVal = Number(fSorties || 0);
      if (!Number.isFinite(initVal) || !Number.isFinite(entVal) || !Number.isFinite(sorVal)) {
        throw new Error('Valeurs numériques invalides.');
      }
      if (initVal < 0 || entVal < 0 || sorVal < 0) {
        throw new Error('Les quantités ne peuvent pas être négatives.');
      }
      if (initVal + entVal - sorVal < 0) {
        throw new Error('Le stock final ne peut pas être négatif.');
      }
      if (activeExisting && !fMotif.trim()) {
        throw new Error('Veuillez préciser le motif de la correction.');
      }
      const { error } = await supabase.rpc('enregistrer_inventaire_magasin_mp', {
        p_date: selectedDate,
        p_matiere_id: activeMat.id,
        p_stock_initial: initVal,
        p_entrees: entVal,
        p_sorties: sorVal,
        p_remarque: fRemarque.trim() || null,
        p_motif: activeExisting ? fMotif.trim() : null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast(activeExisting ? 'Correction enregistrée' : 'Inventaire enregistré');
      setActiveMat(null);
      setActiveExisting(null);
      qc.invalidateQueries({ queryKey: ['inventaire_magasin_mp'] });
      qc.invalidateQueries({ queryKey: ['inventaire_magasin_mp_historique'] });
      qc.invalidateQueries({ queryKey: ['referentiel_matieres_premieres'] });
    },
    onError: (err: Error) => toast(err.message, 'err'),
  });

  const addMatMut = useMutation({
    mutationFn: async () => {
      const ref = nRef.trim().toUpperCase();
      const nom = nNom.trim();
      if (!ref || !nom) throw new Error('Référence et nom obligatoires.');
      const { error } = await supabase.from('referentiel_matieres_premieres').insert({
        ref,
        nom,
        categorie: nCat,
        type: nType.trim() || null,
        composition: nComposition.trim() || null,
        caracteristiques: nCarac.trim() || null,
        unite: nUnite.trim() || 'm',
        cout_unitaire: Math.max(0, Number(nCout || 0)),
        stock_actuel: Math.max(0, Number(nStock || 0)),
        seuil_alerte: Math.max(0, Number(nSeuil || 0)),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast('Matière première ajoutée au référentiel');
      setShowAddMat(false);
      qc.invalidateQueries({ queryKey: ['referentiel_matieres_premieres'] });
    },
    onError: (err: Error) => toast(err.message, 'err'),
  });

  function exportDayCsv() {
    if (!dayRows.length) return toast('Aucune saisie à exporter pour cette date', 'err');
    const headers = ['Date', 'Réf', 'Matière', 'Catégorie', 'Unité', 'Stock initial', 'Entrées', 'Sorties', 'Stock final', 'Remarque', 'Auteur'];
    const lines = [
      headers.map(csvCell).join(';'),
      ...dayRows.map((r) => [
        r.date_inventaire,
        r.ref,
        r.nom,
        r.categorie,
        r.unite,
        r.stock_initial,
        r.entrees,
        r.sorties,
        r.stock_final,
        r.remarque ?? '',
        r.auteur_nom ?? '',
      ].map(csvCell).join(';')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inventaire-magasin-mp-${selectedDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const computedFinal = Number(fInit || 0) + Number(fEntrees || 0) - Number(fSorties || 0);
  const finalNegative = !Number.isFinite(computedFinal) || computedFinal < 0;

  if (loadingRef && loadingInv) return <Spinner />;

  return (
    <div className="flex flex-col gap-4">
      {/* En-tête épuré */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-gray-200 pb-3">
        <div>
          <h1 className="font-serif text-xl font-bold text-ink">Inventaire Matières Premières</h1>
          <p className="text-xs text-gray-500">
            Magasin · Tissus, mercerie &amp; emballage ({matieres.length} références)
            {!canEdit && ' · Consultation seule'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-600">
            <span>Date</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="border-0 bg-transparent text-xs font-semibold text-ink focus:outline-none"
            />
          </label>
          {canEdit && (
            <button
              type="button"
              onClick={openAddModal}
              className="rounded-lg bg-ink px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-gray-800"
            >
              + Nouvelle matière
            </button>
          )}
        </div>
      </div>

      {/* Barre d'onglets + Recherche */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-gray-200 bg-surface p-0.5">
          {([
            ['referentiel', `Référentiel (${matieres.length})`],
            ['jour', `Saisies du jour (${dayRows.length})`],
            ['historique', `Historique (${historique.length})`],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === k ? 'bg-white text-ink shadow-sm' : 'text-gray-600 hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher réf, matière, type, composition…"
          className="min-w-[230px] flex-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-ink placeholder:text-gray-400 focus:border-brand focus:outline-none sm:max-w-xs"
        />
      </div>

      {/* ONGLET 1 : RÉFÉRENTIEL & SAISIE */}
      {tab === 'referentiel' && (
        <div className="flex flex-col gap-3">
          {/* Filtres catégorie + reste à saisir */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['Toutes', 'Tissu', 'Mercerie', 'Emballage'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCatFilter(cat)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                    catFilter === cat
                      ? 'border-ink bg-ink text-white'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                  }`}
                >
                  {cat} ({catCounts[cat]})
                </button>
              ))}
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-600">
              <input
                type="checkbox"
                checked={onlyPending}
                onChange={(e) => setOnlyPending(e.target.checked)}
                className="rounded border-gray-300 accent-brand"
              />
              <span>Non inventoriées le {formatDate(selectedDate)}</span>
            </label>
          </div>

          {filteredMatieres.length === 0 ? (
            <Empty text="Aucune matière première ne correspond à votre filtre." />
          ) : (
            <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
              <div className="divide-y divide-gray-100">
                {filteredMatieres.map((m) => {
                  const dayRow = dayByMatId.get(m.id);
                  const lowStock = m.seuil_alerte > 0 && Number(m.stock_actuel) <= Number(m.seuil_alerte);
                  const specs = [m.type, m.caracteristiques, m.composition].filter(
                    (s) => s && s.trim() && s.trim() !== '—',
                  );

                  return (
                    <div
                      key={m.id}
                      className="flex flex-col gap-2 px-3.5 py-2.5 transition-colors hover:bg-surface/60 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-ink">
                            {m.ref}
                          </span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${CAT_BADGE[m.categorie]}`}>
                            {m.categorie}
                          </span>
                          <span className="text-sm font-semibold text-ink">{m.nom}</span>
                          {dayRow && (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                              ✓ Saisi
                            </span>
                          )}
                        </div>
                        {specs.length > 0 && (
                          <div className="mt-0.5 truncate text-xs text-gray-500">
                            {specs.join(' · ')}
                          </div>
                        )}
                        {dayRow && (
                          <div className="mt-0.5 text-[11px] text-emerald-700">
                            Jour : init {fmtQty(dayRow.stock_initial)} · +{fmtQty(dayRow.entrees)} · -{fmtQty(dayRow.sorties)} →{' '}
                            <strong>{fmtQty(dayRow.stock_final)} {m.unite}</strong>
                            {dayRow.remarque ? ` · ${dayRow.remarque}` : ''}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                        <div className="text-right">
                          <div className={`text-sm font-bold ${lowStock ? 'text-brand' : 'text-ink'}`}>
                            {fmtQty(m.stock_actuel)} <span className="text-xs font-normal text-gray-500">{m.unite}</span>
                          </div>
                          {Number(m.cout_unitaire) > 0 && (
                            <div className="text-[11px] text-gray-400">
                              {fmtCost(m.cout_unitaire)}/{m.unite}
                            </div>
                          )}
                        </div>

                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openSaisie(m)}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                              dayRow
                                ? 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                                : 'bg-brand text-white hover:bg-brand-dark'
                            }`}
                          >
                            {dayRow ? 'Corriger' : 'Saisir'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ONGLET 2 : SAISIES DU JOUR */}
      {tab === 'jour' && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
                <div className="text-[11px] text-gray-500">Références saisies</div>
                <div className="text-lg font-bold text-ink">{dayTotals.count}</div>
              </div>
              <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
                <div className="text-[11px] text-gray-500">Total entrées</div>
                <div className="text-lg font-bold text-emerald-700">+{fmtQty(dayTotals.entrees)}</div>
              </div>
              <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
                <div className="text-[11px] text-gray-500">Total sorties</div>
                <div className="text-lg font-bold text-amber-700">-{fmtQty(dayTotals.sorties)}</div>
              </div>
              <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
                <div className="text-[11px] text-gray-500">Stock final cumulé</div>
                <div className="text-lg font-bold text-ink">{fmtQty(dayTotals.final)}</div>
              </div>
            </div>

            <button
              type="button"
              onClick={exportDayCsv}
              disabled={!dayRows.length}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-ink hover:bg-surface disabled:opacity-40"
            >
              Exporter CSV
            </button>
          </div>

          {filteredDayRows.length === 0 ? (
            <Empty text={`Aucune saisie enregistrée pour le ${formatDate(selectedDate)}.`} />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-gray-200 bg-surface text-[11px] uppercase text-gray-500">
                  <tr>
                    <th className="px-3 py-2">Réf</th>
                    <th className="px-3 py-2">Matière</th>
                    <th className="px-3 py-2 text-right">Initial</th>
                    <th className="px-3 py-2 text-right">Entrées</th>
                    <th className="px-3 py-2 text-right">Sorties</th>
                    <th className="px-3 py-2 text-right">Final</th>
                    <th className="px-3 py-2">Remarque / Auteur</th>
                    {canEdit && <th className="px-3 py-2 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredDayRows.map((r) => {
                    const mat = matieres.find((m) => m.id === r.matiere_id);
                    return (
                      <tr key={r.id} className="hover:bg-surface/60">
                        <td className="px-3 py-2 font-mono font-bold text-ink">{r.ref}</td>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-ink">{r.nom}</div>
                          <div className="text-[11px] text-gray-400">{r.categorie} · {r.unite}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{fmtQty(r.stock_initial)}</td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700">+{fmtQty(r.entrees)}</td>
                        <td className="px-3 py-2 text-right font-mono text-amber-700">-{fmtQty(r.sorties)}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-ink">
                          {fmtQty(r.stock_final)} {r.unite}
                        </td>
                        <td className="px-3 py-2 text-gray-600">
                          {r.remarque && <div>{r.remarque}</div>}
                          <div className="text-[11px] text-gray-400">
                            {r.auteur_nom ?? '—'} · {formatDateTime(r.updated_at)}
                          </div>
                        </td>
                        {canEdit && (
                          <td className="px-3 py-2 text-right">
                            {mat && (
                              <button
                                type="button"
                                onClick={() => openSaisie(mat)}
                                className="rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-700 hover:bg-gray-50"
                              >
                                Corriger
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ONGLET 3 : HISTORIQUE */}
      {tab === 'historique' && (
        loadingHisto ? (
          <Spinner />
        ) : filteredHisto.length === 0 ? (
          <Empty text="Aucun mouvement d'inventaire enregistré." />
        ) : (
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="divide-y divide-gray-100">
              {filteredHisto.map((h) => (
                <div key={h.id} className="flex flex-col gap-1 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          h.action === 'correction'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {h.action === 'correction' ? 'Correction' : 'Saisie'}
                      </span>
                      <span className="font-mono font-bold text-ink">{h.ref}</span>
                      <span className="font-semibold text-ink">{h.nom}</span>
                      <span className="text-gray-400">· {formatDate(h.date_inventaire)}</span>
                    </div>
                    <div className="mt-0.5 text-gray-600">
                      {h.action === 'correction' && h.ancien_final != null && (
                        <span className="mr-2 text-gray-400 line-through">
                          {fmtQty(h.ancien_final)} {h.unite}
                        </span>
                      )}
                      Init {fmtQty(h.nouveau_initial)} · +{fmtQty(h.nouveau_entrees)} · -{fmtQty(h.nouveau_sorties)} →{' '}
                      <strong className="text-ink">
                        {fmtQty(h.nouveau_final)} {h.unite}
                      </strong>
                      {h.motif && <span className="ml-2 text-amber-800">· Motif : {h.motif}</span>}
                    </div>
                  </div>
                  <div className="shrink-0 text-[11px] text-gray-400 sm:text-right">
                    <div>{h.auteur_nom ?? '—'}</div>
                    <div>{formatDateTime(h.created_at)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      )}

      {/* MODALE SAISIE / CORRECTION */}
      {activeMat && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setActiveMat(null)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-gray-100 pb-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs font-bold text-ink">
                    {activeMat.ref}
                  </span>
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${CAT_BADGE[activeMat.categorie]}`}>
                    {activeMat.categorie}
                  </span>
                </div>
                <h2 className="mt-1 font-serif text-base font-bold text-ink">{activeMat.nom}</h2>
                <p className="text-xs text-gray-500">
                  Inventaire du {formatDate(selectedDate)} · Unité : {activeMat.unite}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveMat(null)}
                className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-ink"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                saveInvMut.mutate();
              }}
              className="mt-4 flex flex-col gap-3"
            >
              <div className="grid grid-cols-3 gap-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Stock initial</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={fInit}
                    onChange={(e) => setFInit(e.target.value)}
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-sm font-semibold text-ink focus:border-brand focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-emerald-700">
                  <span>+ Entrées</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={fEntrees}
                    onChange={(e) => setFEntrees(e.target.value)}
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-sm font-semibold text-emerald-700 focus:border-brand focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-amber-700">
                  <span>- Sorties</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={fSorties}
                    onChange={(e) => setFSorties(e.target.value)}
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-sm font-semibold text-amber-700 focus:border-brand focus:outline-none"
                  />
                </label>
              </div>

              <div
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                  finalNegative
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-gray-200 bg-surface text-ink'
                }`}
              >
                <span className="text-xs font-medium">Stock final calculé</span>
                <span className="font-mono text-base font-bold">
                  {finalNegative ? 'Négatif (invalide)' : `${fmtQty(computedFinal)} ${activeMat.unite}`}
                </span>
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                <span>Remarque (optionnel)</span>
                <input
                  type="text"
                  value={fRemarque}
                  onChange={(e) => setFRemarque(e.target.value)}
                  placeholder="Ex : Réception fournisseur, coupe lot…"
                  className="rounded-lg border border-gray-300 px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </label>

              {activeExisting && (
                <label className="flex flex-col gap-1 text-xs font-medium text-amber-800">
                  <span>Motif de correction *</span>
                  <input
                    type="text"
                    required
                    value={fMotif}
                    onChange={(e) => setFMotif(e.target.value)}
                    placeholder="Obligatoire pour modifier une saisie existante"
                    className="rounded-lg border border-amber-300 bg-amber-50/40 px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </label>
              )}

              <div className="mt-1 flex items-center justify-end gap-2">
                <Btn type="button" variant="ghost" onClick={() => setActiveMat(null)}>
                  Annuler
                </Btn>
                <Btn type="submit" disabled={saveInvMut.isPending || finalNegative}>
                  {saveInvMut.isPending ? 'Enregistrement…' : activeExisting ? 'Enregistrer la correction' : 'Enregistrer'}
                </Btn>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODALE NOUVELLE MATIÈRE PREMIÈRE */}
      {showAddMat && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowAddMat(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h2 className="font-serif text-base font-bold text-ink">Nouvelle matière première</h2>
              <button
                type="button"
                onClick={() => setShowAddMat(false)}
                className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-ink"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                addMatMut.mutate();
              }}
              className="mt-4 flex flex-col gap-3"
            >
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Catégorie *</span>
                  <select
                    value={nCat}
                    onChange={(e) => {
                      const c = e.target.value as CategorieMP;
                      setNCat(c);
                      setNRef(suggestNextRef(c));
                      setNUnite(c === 'Tissu' ? 'm' : 'pièce');
                    }}
                    className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs text-ink"
                  >
                    <option value="Tissu">Tissu</option>
                    <option value="Mercerie">Mercerie</option>
                    <option value="Emballage">Emballage</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Référence *</span>
                  <input
                    type="text"
                    required
                    value={nRef}
                    onChange={(e) => setNRef(e.target.value)}
                    placeholder="Ex : TIS-084"
                    className="rounded-lg border border-gray-300 px-2.5 py-2 font-mono text-xs uppercase text-ink"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                <span>Nom de la matière *</span>
                <input
                  type="text"
                  required
                  value={nNom}
                  onChange={(e) => setNNom(e.target.value)}
                  placeholder="Ex : Gabardine Stretch Marine"
                  className="rounded-lg border border-gray-300 px-3 py-2 text-xs text-ink"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Type</span>
                  <input
                    type="text"
                    value={nType}
                    onChange={(e) => setNType(e.target.value)}
                    placeholder="Ex : Gabardine, Bouton, Fil…"
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Unité *</span>
                  <select
                    value={nUnite}
                    onChange={(e) => setNUnite(e.target.value)}
                    className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs text-ink"
                  >
                    {UNITES_STD.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Composition</span>
                  <input
                    type="text"
                    value={nComposition}
                    onChange={(e) => setNComposition(e.target.value)}
                    placeholder="Ex : 65% Poly / 35% Coton"
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Caractéristiques</span>
                  <input
                    type="text"
                    value={nCarac}
                    onChange={(e) => setNCarac(e.target.value)}
                    placeholder="Ex : 200 g/m² · Laize 150 cm"
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Coût unitaire (DT)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={nCout}
                    onChange={(e) => setNCout(e.target.value)}
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Stock actuel</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={nStock}
                    onChange={(e) => setNStock(e.target.value)}
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Seuil alerte</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={nSeuil}
                    onChange={(e) => setNSeuil(e.target.value)}
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>
              </div>

              <div className="mt-1 flex items-center justify-end gap-2">
                <Btn type="button" variant="ghost" onClick={() => setShowAddMat(false)}>
                  Annuler
                </Btn>
                <Btn type="submit" disabled={addMatMut.isPending}>
                  {addMatMut.isPending ? 'Ajout…' : 'Ajouter au référentiel'}
                </Btn>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
