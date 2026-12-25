import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { todayDateStr } from '../lib/planJour';
import { DESTINATION_LABELS } from '../lib/constants';
import { formatDate } from '../lib/format';
import type { SemiFiniMouvement, SemiFiniStock, SortieChaine as SortieEntry } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { QtyStepper } from '../components/QtyStepper';
import { ArticleSpecsBadges } from '../components/ArticleSpecsBadges';
import { useToast } from '../components/Toast';

const CHAINES_DEST = [
  { v: 'chaine_1', label: 'Chaîne 1' },
  { v: 'chaine_2', label: 'Chaîne 2' },
  { v: 'sous_traitant', label: 'Sous-traitant' },
  { v: 'chaine_express', label: 'Chaîne Express' },
  { v: 'rd', label: 'R&D' },
] as const;

function formatDestLabel(dest?: string | null): string {
  if (!dest) return '';
  const found = CHAINES_DEST.find((c) => c.v === dest);
  return found?.label ?? DESTINATION_LABELS[dest] ?? dest;
}

function calcRestant(row: SemiFiniStock): number | null {
  if (row.qte_coupe_initial == null) return null;
  const sorties: SortieEntry[] = Array.isArray(row.sorties) ? row.sorties : [];
  const totalSorti = sorties.reduce((s, x) => s + (Number(x.quantite) || 0), 0);
  return Math.max(0, row.qte_coupe_initial - totalSorti);
}

export default function SortieChaine() {
  const qc = useQueryClient();
  const toast = useToast();
  const dp = useDateOrPeriodState();

  const [search, setSearch] = useState('');
  const [chaineFilter, setChaineFilter] = useState('all');

  // Popup "Sortie vers chaîne"
  const [showModal, setShowModal] = useState(false);
  const [modalSearch, setModalSearch] = useState('');
  const [chaineDest, setChaineDest] = useState<string>('chaine_1');
  const [sortieDate, setSortieDate] = useState(() => todayDateStr());
  const [operateur, setOperateur] = useState('');
  const [note, setNote] = useState('');
  // Map semi_fini_id -> quantité saisie
  const [selectedQty, setSelectedQty] = useState<Record<string, string>>({});

  // Popup édition d'une sortie existante
  const [editingMouv, setEditingMouv] = useState<SemiFiniMouvement | null>(null);
  const [editDest, setEditDest] = useState('chaine_1');
  const [editQty, setEditQty] = useState('1');
  const [editDate, setEditDate] = useState('');
  const [editOperateur, setEditOperateur] = useState('');
  const [editNote, setEditNote] = useState('');

  function openEditModal(m: SemiFiniMouvement) {
    setEditingMouv(m);
    setEditDest(m.destination || 'chaine_1');
    setEditQty(String(m.quantite));
    setEditDate(m.date_mouvement || todayDateStr());
    setEditOperateur(m.operateur || '');
    setEditNote(m.note || '');
  }

  const { data: stock = [], isLoading: loadingStock } = useQuery({
    queryKey: ['semi_fini_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_stock')
        .select('*, articles_referentiel(id, nom_officiel, image_url, categorie)')
        .order('date_entree', { ascending: false })
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as SemiFiniStock[];
    },
  });

  const { data: mouvements = [], isLoading: loadingMouv } = useQuery({
    queryKey: ['semi_fini_mouvements'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_mouvements')
        .select('*')
        .eq('type_mouvement', 'production')
        .order('date_mouvement', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return [] as SemiFiniMouvement[];
      return (data ?? []) as SemiFiniMouvement[];
    },
  });

  const availableStock = useMemo(() => {
    const q = modalSearch.trim().toLowerCase();
    return stock
      .map((r) => ({ row: r, restant: calcRestant(r) }))
      .filter(({ row, restant }) => {
        if (restant !== null && restant <= 0) return false;
        if (!q) return true;
        return `${row.article} ${row.couleur} ${row.taille} ${row.emplacement ?? ''} ${row.etat} ${row.remarque}`
          .toLowerCase()
          .includes(q);
      });
  }, [stock, modalSearch]);

  const selectedEntries = useMemo(() => {
    const out: { row: SemiFiniStock; restant: number | null; qte: number }[] = [];
    for (const [id, raw] of Object.entries(selectedQty)) {
      const q = parseInt(raw, 10);
      if (!q || q <= 0) continue;
      const row = stock.find((s) => s.id === id);
      if (!row) continue;
      out.push({ row, restant: calcRestant(row), qte: q });
    }
    return out;
  }, [selectedQty, stock]);

  const totalSelectedPcs = selectedEntries.reduce((s, e) => s + e.qte, 0);

  const confirmSortie = useMutation({
    mutationFn: async () => {
      if (!chaineDest) throw new Error('Choisissez la chaîne de destination');
      if (!selectedEntries.length) throw new Error('Sélectionnez au moins un article semi-fini avec une quantité > 0');

      for (const e of selectedEntries) {
        if (e.restant != null && e.qte > e.restant) {
          throw new Error(`Stock insuffisant pour « ${e.row.article} ${e.row.taille} » : ${e.restant} dispo, ${e.qte} demandée(s)`);
        }
      }

      const dt = sortieDate || todayDateStr();
      const destLabel = DESTINATION_LABELS[chaineDest] ?? chaineDest;

      for (const e of selectedEntries) {
        const { error } = await supabase.rpc('deduire_stock_semi_fini', {
          p_semi_fini_id: e.row.id,
          p_quantite: e.qte,
          p_type_mouvement: 'production',
          p_destination: chaineDest,
          p_operateur: operateur.trim(),
          p_note: note.trim() || `Sortie vers ${destLabel}`,
          p_date: dt,
        });
        if (error) throw new Error(error.message);
      }

      return { count: selectedEntries.length, totalPcs: totalSelectedPcs, destLabel };
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast(
        `Sortie vers ${res.destLabel} enregistrée : ${res.totalPcs} pcs (${res.count} lot${res.count > 1 ? 's' : ''}) · Stock semi-fini mis à jour ✔`,
        'ok',
      );
      setSelectedQty({});
      setNote('');
      setShowModal(false);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateSortie = useMutation({
    mutationFn: async () => {
      if (!editingMouv) throw new Error('Aucune sortie sélectionnée');
      const qte = parseInt(editQty, 10);
      if (!qte || qte <= 0) throw new Error('La quantité doit être supérieure à 0');
      if (!editDest) throw new Error('Choisissez la chaîne de destination');

      const destLabel = formatDestLabel(editDest);
      const cleanNote = editNote.trim() || `Sortie vers ${destLabel}`;
      const { error } = await supabase.rpc('modifier_sortie_chaine', {
        p_mouvement_id: editingMouv.id,
        p_quantite: qte,
        p_destination: editDest,
        p_date: editDate || editingMouv.date_mouvement,
        p_operateur: editOperateur.trim(),
        p_note: cleanNote,
      });
      if (error) throw new Error(error.message);
      return { qte, destLabel };
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      setEditingMouv(null);
      toast(`Sortie modifiée (${res.qte} pcs → ${res.destLabel}) · Stock semi-fini mis à jour ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteSortie = useMutation({
    mutationFn: async (m: SemiFiniMouvement) => {
      const { error } = await supabase.rpc('supprimer_sortie_chaine', {
        p_mouvement_id: m.id,
      });
      if (error) throw new Error(error.message);
      return m;
    },
    onSuccess: (m) => {
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      if (editingMouv?.id === m.id) setEditingMouv(null);
      toast(`Sortie supprimée · ${m.quantite} pcs remises en stock semi-fini ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const filteredMouvements = useMemo(() => {
    const from = dp.mode === 'jour' ? dp.date : (dp.dateFrom <= dp.dateTo ? dp.dateFrom : dp.dateTo);
    const to = dp.mode === 'jour' ? dp.date : (dp.dateFrom <= dp.dateTo ? dp.dateTo : dp.dateFrom);
    const q = search.trim().toLowerCase();
    return mouvements.filter((m) => {
      if (m.date_mouvement < from || m.date_mouvement > to) return false;
      if (chaineFilter !== 'all' && m.destination !== chaineFilter) return false;
      if (!q) return true;
      return `${m.article} ${m.couleur} ${m.taille} ${m.destination} ${m.operateur} ${m.note}`.toLowerCase().includes(q);
    });
  }, [mouvements, dp.mode, dp.date, dp.dateFrom, dp.dateTo, chaineFilter, search]);

  const totalSortiesPcs = filteredMouvements.reduce((s, m) => s + m.quantite, 0);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <Btn
            type="button"
            variant="green"
            onClick={() => {
              setSortieDate(todayDateStr());
              setShowModal(true);
            }}
            className="!min-h-[42px] text-xs"
          >
            + Sortie vers chaîne
          </Btn>
        }
      >
        🚚 Sortie vers chaîne
      </PageTitle>

      {/* Filtres date / période + chaîne */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-white p-2.5">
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
        <Select
          value={chaineFilter}
          onChange={(e) => setChaineFilter(e.target.value)}
          className="!min-h-[36px] text-xs font-semibold"
        >
          <option value="all">Toutes les chaînes</option>
          {CHAINES_DEST.map((c) => (
            <option key={c.v} value={c.v}>{c.label}</option>
          ))}
        </Select>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded border border-green-300 bg-green-50/50 p-3 text-center">
          <div className="text-xl font-bold text-green-800">{totalSortiesPcs}</div>
          <div className="text-[11px] font-semibold text-green-900">Pièces sorties</div>
        </div>
        <div className="rounded border border-gray-200 bg-surface p-3 text-center">
          <div className="text-xl font-bold text-ink">{filteredMouvements.length}</div>
          <div className="text-[11px] text-gray-600">Sorties enregistrées</div>
        </div>
        <div className="rounded border border-gray-200 bg-surface p-3 text-center">
          <div className="text-xl font-bold text-blue-800">
            {filteredMouvements.filter((m) => m.destination === 'chaine_1').reduce((s, m) => s + m.quantite, 0)}
          </div>
          <div className="text-[11px] text-gray-600">Chaîne 1</div>
        </div>
        <div className="rounded border border-gray-200 bg-surface p-3 text-center">
          <div className="text-xl font-bold text-purple-800">
            {filteredMouvements.filter((m) => m.destination === 'chaine_2').reduce((s, m) => s + m.quantite, 0)}
          </div>
          <div className="text-[11px] text-gray-600">Chaîne 2</div>
        </div>
      </div>

      <Input
        type="search"
        placeholder="Rechercher par article, couleur, taille, chaîne, opérateur…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="!min-h-[40px] text-xs"
      />

      {loadingMouv ? (
        <Spinner />
      ) : !filteredMouvements.length ? (
        <Empty text="Aucune sortie vers chaîne enregistrée pour cette période." />
      ) : (
        <div className="flex flex-col gap-2">
          {filteredMouvements.map((m) => (
            <Card key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-ink">{m.article}</span>
                  {m.couleur && <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-gray-700">🎨 {m.couleur}</span>}
                  {m.taille && <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-ink">📏 {m.taille}</span>}
                  {m.destination && (
                    <span className="rounded bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-900">
                      → {formatDestLabel(m.destination)}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] text-gray-500">
                  📅 {formatDate(m.date_mouvement)}
                  {m.operateur ? ` · 👤 ${m.operateur}` : ''}
                  {m.note ? ` · ${m.note}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full bg-green-600 px-3 py-1 text-xs font-bold text-white">
                  {m.quantite} pcs
                </span>
                <button
                  type="button"
                  onClick={() => openEditModal(m)}
                  className="min-h-[32px] rounded-md border border-gray-200 bg-white px-2.5 text-[11px] font-semibold text-ink transition-colors hover:border-amber-400 hover:bg-amber-50"
                  title="Modifier cette sortie"
                >
                  ✎ Modifier
                </button>
                <button
                  type="button"
                  disabled={deleteSortie.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Supprimer la sortie de ${m.quantite} pcs (${m.article}${m.taille ? ` · ${m.taille}` : ''}) ?\n\nLes ${m.quantite} pièce(s) seront remises dans le stock semi-fini.`,
                      )
                    ) {
                      deleteSortie.mutate(m);
                    }
                  }}
                  className="min-h-[32px] rounded-md border border-red-200 bg-white px-2.5 text-[11px] font-semibold text-brand transition-colors hover:border-brand hover:bg-red-50 disabled:opacity-50"
                  title="Supprimer cette sortie"
                >
                  🗑 Supprimer
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Popup sélection Semi-fini -> Sortie vers chaîne */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-2 sm:items-center"
          onClick={() => setShowModal(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-200 bg-ink px-4 py-3 text-white">
              <div>
                <h2 className="font-serif text-base font-bold">🚚 Sortie vers chaîne (Stock Semi-fini)</h2>
                <p className="text-[11px] text-gray-300">
                  Choisissez les articles semi-fini, la chaîne et les quantités — le stock semi-fini est mis à jour automatiquement.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="flex h-9 w-9 items-center justify-center rounded bg-white/15 font-bold text-white"
                aria-label="Fermer"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-col gap-3 overflow-y-auto p-4 text-xs">
              {/* Destination chaîne + Date + Opérateur + Remarque */}
              <div className="grid gap-2 rounded border border-green-200 bg-green-50/50 p-3 sm:grid-cols-2">
                <div>
                  <label className="mb-0.5 block text-[11px] font-bold text-green-950">Chaîne de destination *</label>
                  <Select
                    value={chaineDest}
                    onChange={(e) => setChaineDest(e.target.value)}
                    className="!min-h-[38px] w-full text-xs font-bold"
                  >
                    {CHAINES_DEST.map((c) => (
                      <option key={c.v} value={c.v}>{c.label}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-bold text-gray-700">Date de sortie</label>
                  <Input
                    type="date"
                    value={sortieDate}
                    onChange={(e) => setSortieDate(e.target.value)}
                    className="!min-h-[38px] w-full text-xs"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Opérateur (optionnel)</label>
                  <Input
                    value={operateur}
                    onChange={(e) => setOperateur(e.target.value)}
                    placeholder="Nom opérateur / responsable…"
                    className="!min-h-[36px] w-full text-xs"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Remarque (optionnel)</label>
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Ex: Lot complet, urgence…"
                    className="!min-h-[36px] w-full text-xs"
                  />
                </div>
              </div>

              <Input
                type="search"
                placeholder="Rechercher dans le stock semi-fini (article, couleur, taille, emplacement)…"
                value={modalSearch}
                onChange={(e) => setModalSearch(e.target.value)}
                className="!min-h-[38px] w-full text-xs"
              />

              {loadingStock ? (
                <Spinner />
              ) : !availableStock.length ? (
                <Empty text="Aucun article disponible en stock semi-fini." />
              ) : (
                <div className="flex flex-col gap-1.5">
                  {availableStock.map(({ row, restant }) => {
                    const val = selectedQty[row.id] ?? '';
                    const isPicked = (parseInt(val, 10) || 0) > 0;
                    return (
                      <div
                        key={row.id}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded border p-2.5 ${
                          isPicked ? 'border-green-500 bg-green-50/50' : 'border-gray-200 bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-ink">
                            {row.articles_referentiel?.nom_officiel || row.article}
                          </div>
                          <ArticleSpecsBadges
                            couleur={row.couleur}
                            taille={row.taille}
                            specs={row.specs}
                            texteOrigine={row.article_texte_origine}
                            nomOfficiel={row.articles_referentiel?.nom_officiel || row.article}
                            compact
                          />
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-600">
                            {row.emplacement && <span>📍 {row.emplacement}</span>}
                            <span className="rounded bg-surface px-1.5 py-0.5 font-bold text-brand">
                              Dispo : {restant != null ? `${restant} pcs` : 'Illimité'}
                            </span>
                          </div>
                        </div>
                        <div className="flex w-full items-center gap-2 sm:w-auto">
                          <QtyStepper
                            value={val}
                            onChange={(next) =>
                              setSelectedQty((prev) => ({ ...prev, [row.id]: next }))
                            }
                            min={0}
                            max={restant ?? undefined}
                            placeholder="0"
                            ariaLabel={`Quantité pour ${row.article} ${row.taille}`}
                            className="flex-1 sm:w-[172px] sm:flex-none"
                          />
                          {restant != null && restant > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedQty((prev) => ({
                                  ...prev,
                                  [row.id]: prev[row.id] === String(restant) ? '' : String(restant),
                                }))
                              }
                              className={`min-h-[48px] shrink-0 rounded-xl border-2 px-3 text-xs font-extrabold ${
                                val === String(restant)
                                  ? 'border-green-600 bg-green-600 text-white'
                                  : 'border-gray-300 bg-surface text-ink hover:border-green-600'
                              }`}
                            >
                              Tout
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-surface px-4 py-3">
              <div className="text-xs font-semibold text-ink">
                Sélection : <strong className="text-green-700">{selectedEntries.length} lot(s) · {totalSelectedPcs} pcs</strong>
                {' → '}
                <strong>{DESTINATION_LABELS[chaineDest] ?? chaineDest}</strong>
              </div>
              <div className="flex gap-2">
                <Btn type="button" variant="ghost" onClick={() => setShowModal(false)} className="!min-h-[40px] text-xs">
                  Annuler
                </Btn>
                <Btn
                  type="button"
                  variant="green"
                  disabled={confirmSortie.isPending || selectedEntries.length === 0}
                  onClick={() => confirmSortie.mutate()}
                  className="!min-h-[48px] flex-1 px-4 text-sm font-extrabold shadow-md sm:flex-none"
                >
                  {confirmSortie.isPending ? 'Enregistrement…' : `✔ Valider la sortie (${totalSelectedPcs} pcs)`}
                </Btn>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Popup modification d'une sortie existante */}
      {editingMouv && (() => {
        const linkedStock = editingMouv.semi_fini_id
          ? stock.find((s) => s.id === editingMouv.semi_fini_id)
          : undefined;
        const restantActuel = linkedStock ? calcRestant(linkedStock) : null;
        const maxAutorise = restantActuel != null ? restantActuel + editingMouv.quantite : undefined;

        return (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-2 sm:items-center"
            onClick={() => setEditingMouv(null)}
          >
            <div
              className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-gray-200 bg-ink px-4 py-3 text-white">
                <div className="min-w-0">
                  <h2 className="font-serif text-base font-bold">✎ Modifier la sortie vers chaîne</h2>
                  <p className="truncate text-[11px] text-gray-300">
                    {editingMouv.article}
                    {editingMouv.couleur ? ` · ${editingMouv.couleur}` : ''}
                    {editingMouv.taille ? ` · ${editingMouv.taille}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingMouv(null)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-white/15 font-bold text-white"
                  aria-label="Fermer"
                >
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-3 overflow-y-auto p-4 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-ink">Chaîne de destination *</label>
                  <Select
                    value={editDest}
                    onChange={(e) => setEditDest(e.target.value)}
                    className="!min-h-[40px] w-full text-xs font-bold"
                  >
                    {CHAINES_DEST.map((c) => (
                      <option key={c.v} value={c.v}>{c.label}</option>
                    ))}
                  </Select>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11px] font-bold text-ink">Quantité (pcs) *</label>
                    {maxAutorise != null && (
                      <span className="text-[11px] font-semibold text-gray-500">
                        Max disponible : {maxAutorise} pcs
                      </span>
                    )}
                  </div>
                  <QtyStepper
                    value={editQty}
                    onChange={setEditQty}
                    min={1}
                    max={maxAutorise}
                    placeholder="1"
                    ariaLabel="Quantité de la sortie"
                    className="w-full"
                  />
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-gray-700">Date de sortie</label>
                    <Input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="!min-h-[38px] w-full text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-gray-700">Opérateur</label>
                    <Input
                      value={editOperateur}
                      onChange={(e) => setEditOperateur(e.target.value)}
                      placeholder="Nom opérateur…"
                      className="!min-h-[38px] w-full text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-gray-700">Remarque</label>
                  <Input
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    placeholder="Ex: Lot complet, urgence…"
                    className="!min-h-[38px] w-full text-xs"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-gray-200 bg-surface px-4 py-3">
                <Btn type="button" variant="ghost" onClick={() => setEditingMouv(null)} className="!min-h-[38px] text-xs">
                  Annuler
                </Btn>
                <Btn
                  type="button"
                  variant="green"
                  disabled={updateSortie.isPending}
                  onClick={() => updateSortie.mutate()}
                  className="!min-h-[38px] px-4 text-xs font-bold"
                >
                  {updateSortie.isPending ? 'Enregistrement…' : '✔ Enregistrer'}
                </Btn>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
