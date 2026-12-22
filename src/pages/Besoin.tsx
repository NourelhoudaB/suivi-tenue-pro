import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { besoinToCsv, calculerBesoin, type BesoinResult } from '../lib/besoin';
import { todayDateStr } from '../lib/planJour';
import type { Commande, ConsoModele, DemandeTissu, Matiere, Override, SortieTissu, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { formatDate, formatDateTime, num } from '../lib/format';

function OverrideEditor({ r, commandeId }: { r: BesoinResult; commandeId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState(String(r.override ?? r.calcule));
  const [note, setNote] = useState(r.note);
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('besoin_overrides').upsert(
        { commande_id: commandeId, matiere_id: r.matiereId, quantite: Number(val.replace(',', '.')), note },
        { onConflict: 'commande_id,matiere_id' });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { setOpen(false); qc.invalidateQueries({ queryKey: ['besoin'] }); },
    onError: (e: Error) => toast(e.message, 'err'),
  });
  const del = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('besoin_overrides').delete().eq('commande_id', commandeId).eq('matiere_id', r.matiereId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { setOpen(false); qc.invalidateQueries({ queryKey: ['besoin'] }); },
  });
  if (!open) return <Btn variant="ghost" className="mt-2" onClick={() => setOpen(true)}>✏️ Corriger manuellement</Btn>;
  return (
    <div className="mt-2 flex flex-col gap-2 rounded bg-surface p-3">
      <label className="text-sm font-semibold">Besoin retenu ({r.unite})
        <Input inputMode="decimal" className="mt-1 w-full" value={val} onChange={(e) => setVal(e.target.value)} /></label>
      <label className="text-sm font-semibold">Note (obligatoire)
        <Input className="mt-1 w-full" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex. : chute supplémentaire" /></label>
      <div className="flex gap-2">
        <Btn className="flex-1" disabled={!note.trim() || isNaN(Number(val.replace(',', '.')))} onClick={() => save.mutate()}>Enregistrer</Btn>
        {r.override !== null && <Btn variant="danger" onClick={() => del.mutate()}>Retirer</Btn>}
        <Btn variant="ghost" onClick={() => setOpen(false)}>✕</Btn>
      </div>
    </div>
  );
}

interface GroupedFabricDemand {
  key: string;
  tissu_ref: string;
  tissu_couleur: string;
  laize_cm: number | null;
  totalBesoinM: number;
  hasBesoin: boolean;
  latestDate: string;
  notes: string[];
  tasks: TacheJour[];
}

function parseMeters(raw?: string | null): number {
  if (!raw) return 0;
  const n = parseFloat(String(raw).replace(',', '.').trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function TissusASortirPanel({ canValidate }: { canValidate: boolean }) {
  const { session } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const today = todayDateStr();

  // Formulaire sortie depuis une demande Traceur groupée
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);
  const [groupQteSortie, setGroupQteSortie] = useState('');
  const [groupDateSortie, setGroupDateSortie] = useState(today);
  const [groupNote, setGroupNote] = useState('');

  // Formulaire sortie manuelle
  const [showManualForm, setShowManualForm] = useState(false);
  const [manTissu, setManTissu] = useState('');
  const [manCouleur, setManCouleur] = useState('');
  const [manLaize, setManLaize] = useState('');
  const [manQteSortie, setManQteSortie] = useState('');
  const [manDateSortie, setManDateSortie] = useState(today);
  const [manNote, setManNote] = useState('');

  // Formulaire retour tissu
  const [retourId, setRetourId] = useState<string | null>(null);
  const [retourQte, setRetourQte] = useState('');
  const [retourDate, setRetourDate] = useState(today);
  const [retourNote, setRetourNote] = useState('');

  // Filtres journal sorties & retours
  const [retourFilter, setRetourFilter] = useState<'all' | 'en_attente' | 'recu'>('all');
  const [dateField, setDateField] = useState<'any' | 'sortie' | 'retour'>('any');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchTxt, setSearchTxt] = useState('');

  // 0. Demandes tissu envoyées par le Traceur (statut : à préparer / livrée)
  const [demandeFilter, setDemandeFilter] = useState<'a_preparer' | 'livree' | 'all'>('a_preparer');
  const { data: demandesTissu = [], isLoading: loadingDemandes } = useQuery({
    queryKey: ['demandes_tissu', 'magasin'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demandes_tissu')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return [] as DemandeTissu[];
      return (data ?? []) as DemandeTissu[];
    },
  });

  const updateDemandeStatut = useMutation({
    mutationFn: async ({ id, statut }: { id: string; statut: 'a_preparer' | 'livree' }) => {
      const { error } = await supabase
        .from('demandes_tissu')
        .update({
          statut,
          updated_by: session?.user.id ?? null,
          livree_at: statut === 'livree' ? new Date().toISOString() : null,
        })
        .eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['demandes_tissu'] });
      toast(vars.statut === 'livree' ? 'Demande marquée Livrée ✔' : 'Demande remise À préparer', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const filteredDemandes = useMemo(
    () => (demandeFilter === 'all' ? demandesTissu : demandesTissu.filter((d) => d.statut === demandeFilter)),
    [demandesTissu, demandeFilter],
  );
  const aPreparerCount = useMemo(
    () => demandesTissu.filter((d) => d.statut === 'a_preparer').length,
    [demandesTissu],
  );

  // 1. Demandes du Traceur (en attente de sortie)
  const { data: traces = [], isLoading: loadingTraces } = useQuery({
    queryKey: ['taches_jour', 'traces_besoins_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, date, titre, modele, statut, commande_id, tache_details(*)')
        .eq('role_cible', 'traceur')
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as TacheJour[];
    },
  });

  // 2. Journal des sorties & retours tissu
  const { data: sorties = [], isLoading: loadingSorties } = useQuery({
    queryKey: ['sorties_tissu'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sorties_tissu')
        .select('*')
        .order('date_sortie', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as SortieTissu[];
    },
  });

  // Regrouper les besoins du Traceur par Tissu + Couleur + Laize (PAS par article)
  const groupedDemands = useMemo<GroupedFabricDemand[]>(() => {
    const map = new Map<string, GroupedFabricDemand>();
    for (const t of traces) {
      const d = t.tache_details;
      const ex = d?.extras ?? {};
      if (ex.tissu_sorti_stock === '1') continue;

      const tissuRef = (d?.tissu_ref ?? '').trim();
      const couleur = (d?.tissu_couleur ?? '').trim();
      const laize = d?.laize_cm ?? null;
      const besoin = parseMeters(ex.besoin_tissu_m || ex.conso_estimee);

      if (!tissuRef && besoin <= 0) continue;

      const key = `${tissuRef.toLowerCase()}||${couleur.toLowerCase()}||${laize ?? ''}`;
      const existing = map.get(key);
      const traceNote = (ex.besoin_tissu_note ?? '').trim();

      if (existing) {
        existing.totalBesoinM += besoin;
        existing.hasBesoin = existing.hasBesoin || besoin > 0;
        if (t.date > existing.latestDate) existing.latestDate = t.date;
        if (traceNote && !existing.notes.includes(traceNote)) existing.notes.push(traceNote);
        existing.tasks.push(t);
      } else {
        map.set(key, {
          key,
          tissu_ref: tissuRef || 'Tissu non précisé',
          tissu_couleur: couleur,
          laize_cm: laize,
          totalBesoinM: besoin,
          hasBesoin: besoin > 0,
          latestDate: t.date,
          notes: traceNote ? [traceNote] : [],
          tasks: [t],
        });
      }
    }
    return [...map.values()].sort((a, b) => b.latestDate.localeCompare(a.latestDate));
  }, [traces]);

  function openGroupSend(g: GroupedFabricDemand) {
    setActiveGroupKey(g.key);
    setGroupQteSortie(g.hasBesoin ? String(Math.round(g.totalBesoinM * 100) / 100) : '');
    setGroupDateSortie(today);
    setGroupNote('');
  }

  // Enregistrer une sortie vers Matelassage à partir d'un groupe Traceur
  const confirmGroupSortie = useMutation({
    mutationFn: async (g: GroupedFabricDemand) => {
      const qte = parseFloat(groupQteSortie.replace(',', '.'));
      if (!Number.isFinite(qte) || qte <= 0) {
        throw new Error('Indiquez la quantité envoyée en mètres (> 0).');
      }
      if (!groupDateSortie) {
        throw new Error('Indiquez la date de sortie.');
      }

      const tacheIds = g.tasks.map((t) => t.id);
      const { error: insErr } = await supabase.from('sorties_tissu').insert({
        tissu_ref: g.tissu_ref,
        tissu_couleur: g.tissu_couleur,
        laize_cm: g.laize_cm,
        besoin_m: g.hasBesoin ? Math.round(g.totalBesoinM * 100) / 100 : null,
        qte_sortie_m: qte,
        date_sortie: groupDateSortie,
        note: groupNote.trim(),
        tache_ids: tacheIds,
      });
      if (insErr) throw new Error(insErr.message);

      // Marquer les tracés correspondants comme sortis
      const nowIso = new Date().toISOString();
      for (const t of g.tasks) {
        const ex = t.tache_details?.extras ?? {};
        const { error: upErr } = await supabase
          .from('tache_details')
          .update({
            extras: {
              ...ex,
              tissu_sorti_stock: '1',
              tissu_sorti_at: nowIso,
              tissu_sorti_m: String(qte),
              tissu_sorti_date: groupDateSortie,
            },
          })
          .eq('tache_id', t.id);
        if (upErr) throw new Error(upErr.message);
      }

      // Journaliser le mouvement matière (sortie)
      await supabase.from('mouvements_stock').insert({
        type_stock: 'matiere',
        type_mouvement: 'sortie',
        article: [g.tissu_ref, g.tissu_couleur, g.laize_cm != null ? `L.${g.laize_cm}cm` : ''].filter(Boolean).join(' · '),
        unite: 'm',
        quantite: qte,
        note: `Sortie tissu vers Matelassage (${formatDate(groupDateSortie)})${groupNote.trim() ? ` — ${groupNote.trim()}` : ''}`,
      });
    },
    onSuccess: () => {
      setActiveGroupKey(null);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['sorties_tissu'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      toast('Sortie tissu vers Matelassage enregistrée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // Enregistrer une sortie manuelle vers Matelassage
  const createManualSortie = useMutation({
    mutationFn: async () => {
      const tissu = manTissu.trim();
      const qte = parseFloat(manQteSortie.replace(',', '.'));
      const laizeNum = manLaize.trim() ? parseFloat(manLaize.replace(',', '.')) : null;
      if (!tissu) throw new Error('Indiquez le nom / référence du tissu.');
      if (!Number.isFinite(qte) || qte <= 0) throw new Error('Indiquez la quantité envoyée en mètres (> 0).');
      if (!manDateSortie) throw new Error('Indiquez la date de sortie.');

      const { error } = await supabase.from('sorties_tissu').insert({
        tissu_ref: tissu,
        tissu_couleur: manCouleur.trim(),
        laize_cm: laizeNum != null && Number.isFinite(laizeNum) ? laizeNum : null,
        qte_sortie_m: qte,
        date_sortie: manDateSortie,
        note: manNote.trim(),
      });
      if (error) throw new Error(error.message);

      await supabase.from('mouvements_stock').insert({
        type_stock: 'matiere',
        type_mouvement: 'sortie',
        article: [tissu, manCouleur.trim(), laizeNum != null ? `L.${laizeNum}cm` : ''].filter(Boolean).join(' · '),
        unite: 'm',
        quantite: qte,
        note: `Sortie tissu vers Matelassage (${formatDate(manDateSortie)})${manNote.trim() ? ` — ${manNote.trim()}` : ''}`,
      });
    },
    onSuccess: () => {
      setShowManualForm(false);
      setManTissu('');
      setManCouleur('');
      setManLaize('');
      setManQteSortie('');
      setManDateSortie(today);
      setManNote('');
      qc.invalidateQueries({ queryKey: ['sorties_tissu'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      toast('Sortie tissu vers Matelassage enregistrée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // Enregistrer / corriger le retour tissu du Matelassage
  const saveRetour = useMutation({
    mutationFn: async (s: SortieTissu) => {
      const qte = parseFloat(retourQte.replace(',', '.'));
      if (!Number.isFinite(qte) || qte < 0) {
        throw new Error('Indiquez une quantité de retour valide (≥ 0 m).');
      }
      if (!retourDate) {
        throw new Error('Indiquez la date de réception du retour.');
      }

      const wasEmpty = s.qte_retour_m == null;
      const { error } = await supabase
        .from('sorties_tissu')
        .update({
          qte_retour_m: qte,
          date_retour: retourDate,
          note: retourNote.trim() || s.note,
          retour_by: session?.user.id ?? null,
        })
        .eq('id', s.id);
      if (error) throw new Error(error.message);

      if (wasEmpty && qte > 0) {
        await supabase.from('mouvements_stock').insert({
          type_stock: 'matiere',
          type_mouvement: 'entree',
          article: [s.tissu_ref, s.tissu_couleur, s.laize_cm != null ? `L.${s.laize_cm}cm` : ''].filter(Boolean).join(' · '),
          unite: 'm',
          quantite: qte,
          note: `Retour tissu du Matelassage (${formatDate(retourDate)})${retourNote.trim() ? ` — ${retourNote.trim()}` : ''}`,
        });
      }
    },
    onSuccess: () => {
      setRetourId(null);
      qc.invalidateQueries({ queryKey: ['sorties_tissu'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      toast('Retour tissu enregistré ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteSortie = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('sorties_tissu').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sorties_tissu'] });
      toast('Ligne supprimée', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const filteredSorties = useMemo(() => {
    const q = searchTxt.trim().toLowerCase();
    return sorties.filter((s) => {
      const hasRetour = s.qte_retour_m != null;
      if (retourFilter === 'en_attente' && hasRetour) return false;
      if (retourFilter === 'recu' && !hasRetour) return false;

      if (dateFrom || dateTo) {
        const matchSortie =
          (!dateFrom || s.date_sortie >= dateFrom) &&
          (!dateTo || s.date_sortie <= dateTo);
        const matchRetour =
          Boolean(s.date_retour) &&
          (!dateFrom || s.date_retour! >= dateFrom) &&
          (!dateTo || s.date_retour! <= dateTo);

        if (dateField === 'sortie' && !matchSortie) return false;
        if (dateField === 'retour' && !matchRetour) return false;
        if (dateField === 'any' && !matchSortie && !matchRetour) return false;
      }

      if (q) {
        const hay = `${s.tissu_ref} ${s.tissu_couleur} ${s.laize_cm ?? ''} ${s.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sorties, retourFilter, dateField, dateFrom, dateTo, searchTxt]);

  const totals = useMemo(() => {
    const totalSorti = filteredSorties.reduce((acc, s) => acc + Number(s.qte_sortie_m || 0), 0);
    const totalRetour = filteredSorties.reduce((acc, s) => acc + Number(s.qte_retour_m || 0), 0);
    return {
      sorti: Math.round(totalSorti * 100) / 100,
      retour: Math.round(totalRetour * 100) / 100,
      net: Math.round((totalSorti - totalRetour) * 100) / 100,
    };
  }, [filteredSorties]);

  const enAttenteRetourCount = useMemo(
    () => sorties.filter((s) => s.qte_retour_m == null).length,
    [sorties],
  );

  return (
    <div className="flex flex-col gap-5">
      {/* 0. DEMANDES TISSU ENVOYÉES PAR LE TRACEUR (À PRÉPARER / LIVRÉE) */}
      <section className="flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50/40 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wide text-ink">
              📥 Demandes tissu du Traceur ({aPreparerCount} à préparer)
            </h2>
            <p className="text-xs text-gray-600">
              Demandes envoyées après sortie du tracé — marquez chaque demande « À préparer » ou « Livrée ».
            </p>
          </div>
          <Seg
            value={demandeFilter}
            onChange={setDemandeFilter}
            options={[
              { v: 'a_preparer', label: `À préparer (${aPreparerCount})` },
              { v: 'livree', label: `Livrées (${demandesTissu.length - aPreparerCount})` },
              { v: 'all', label: `Toutes (${demandesTissu.length})` },
            ]}
          />
        </div>

        {loadingDemandes ? (
          <Spinner />
        ) : filteredDemandes.length === 0 ? (
          <p className="rounded-lg border border-dashed border-amber-300 bg-white/70 px-3 py-2.5 text-xs text-gray-600">
            Aucune demande tissu dans ce filtre.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {filteredDemandes.map((dm) => (
              <div
                key={dm.id}
                className={`flex flex-col gap-2 rounded-lg border bg-white p-3 sm:flex-row sm:items-center sm:justify-between ${
                  dm.statut === 'livree' ? 'border-green-300' : 'border-amber-300'
                }`}
              >
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    {dm.commande_ref && (
                      <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                        {dm.commande_ref}
                      </span>
                    )}
                    <span className="font-bold text-ink">
                      {dm.tissu_ref}
                      {dm.tissu_couleur ? ` · ${dm.tissu_couleur}` : ''}
                    </span>
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-extrabold text-amber-950">
                      {dm.quantite_m} m
                    </span>
                    {dm.laize_cm != null && (
                      <span className="text-xs text-gray-600">Laize {dm.laize_cm} cm</span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-gray-500">
                    Demandée le {formatDateTime(dm.created_at)}
                    {dm.livree_at ? ` · Livrée le ${formatDateTime(dm.livree_at)}` : ''}
                    {dm.note ? ` · « ${dm.note} »` : ''}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <span
                    className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                      dm.statut === 'livree'
                        ? 'bg-green-100 text-green-800'
                        : 'bg-amber-100 text-amber-950'
                    }`}
                  >
                    {dm.statut === 'livree' ? '✔ Livrée' : '⏳ À préparer'}
                  </span>
                  {canValidate && (
                    dm.statut === 'a_preparer' ? (
                      <Btn
                        type="button"
                        variant="green"
                        disabled={updateDemandeStatut.isPending}
                        onClick={() => updateDemandeStatut.mutate({ id: dm.id, statut: 'livree' })}
                        className="!min-h-[42px] px-3 text-xs font-bold"
                      >
                        ✔ Marquer livrée
                      </Btn>
                    ) : (
                      <Btn
                        type="button"
                        variant="ghost"
                        disabled={updateDemandeStatut.isPending}
                        onClick={() => updateDemandeStatut.mutate({ id: dm.id, statut: 'a_preparer' })}
                        className="!min-h-[42px] px-3 text-xs font-semibold"
                      >
                        ↩ Remettre à préparer
                      </Btn>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 1. ALERTES / DEMANDES DU TRACEUR REGROUPÉES PAR TISSU · COULEUR · LAIZE */}
      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wide text-ink">
              Alertes Traceur — Tissus à sortir ({groupedDemands.length})
            </h2>
            <p className="text-[11px] text-gray-500">
              Regroupés par tissu, couleur et laize (et non par article) avec le métrage total demandé.
            </p>
          </div>
          {canValidate && (
            <Btn
              variant={showManualForm ? 'ghost' : 'primary'}
              className="!min-h-[36px] text-xs"
              onClick={() => setShowManualForm((v) => !v)}
            >
              {showManualForm ? '✕ Fermer' : '+ Nouvelle sortie tissu'}
            </Btn>
          )}
        </div>

        {/* Formulaire sortie manuelle */}
        {canValidate && showManualForm && (
          <Card className="flex flex-col gap-3 border-brand/30 bg-brand/5">
            <div className="text-xs font-bold uppercase tracking-wide text-brand">
              Enregistrer une sortie tissu vers Matelassage
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Tissu *</label>
                <Input
                  value={manTissu}
                  onChange={(e) => setManTissu(e.target.value)}
                  placeholder="Ex. Serge, Gabardine, Coton…"
                  className="!min-h-[38px] w-full text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Couleur</label>
                <Input
                  value={manCouleur}
                  onChange={(e) => setManCouleur(e.target.value)}
                  placeholder="Ex. Bleu marine, Noir…"
                  className="!min-h-[38px] w-full text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Laize (cm)</label>
                <Input
                  inputMode="decimal"
                  value={manLaize}
                  onChange={(e) => setManLaize(e.target.value)}
                  placeholder="Ex. 145"
                  className="!min-h-[38px] w-full text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Quantité envoyée (m) *</label>
                <Input
                  inputMode="decimal"
                  value={manQteSortie}
                  onChange={(e) => setManQteSortie(e.target.value)}
                  placeholder="Ex. 45"
                  className="!min-h-[38px] w-full text-sm font-semibold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Date de sortie *</label>
                <Input
                  type="date"
                  value={manDateSortie}
                  onChange={(e) => setManDateSortie(e.target.value)}
                  className="!min-h-[38px] w-full text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Note / N° rouleau</label>
                <Input
                  value={manNote}
                  onChange={(e) => setManNote(e.target.value)}
                  placeholder="Optionnel"
                  className="!min-h-[38px] w-full text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" className="!min-h-[38px] text-xs" onClick={() => setShowManualForm(false)}>
                Annuler
              </Btn>
              <Btn
                variant="green"
                className="!min-h-[38px] text-xs"
                disabled={createManualSortie.isPending}
                onClick={() => createManualSortie.mutate()}
              >
                {createManualSortie.isPending ? 'Enregistrement…' : '✔ Enregistrer la sortie'}
              </Btn>
            </div>
          </Card>
        )}

        {loadingTraces ? (
          <Spinner />
        ) : !groupedDemands.length ? (
          <Empty text="Aucune nouvelle alerte tissu en attente du Traceur." />
        ) : (
          <div className="flex flex-col gap-2.5">
            {groupedDemands.map((g) => {
              const isOpen = activeGroupKey === g.key;
              return (
                <Card key={g.key} className="flex flex-col gap-2.5 border-l-4 border-l-amber-500 p-3.5 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base font-bold text-ink">{g.tissu_ref}</span>
                      {g.tissu_couleur && (
                        <span className="rounded bg-ink px-2 py-0.5 text-xs font-semibold text-white">
                          {g.tissu_couleur}
                        </span>
                      )}
                      {g.laize_cm != null && (
                        <span className="rounded border border-gray-200 bg-surface px-2 py-0.5 text-xs font-semibold text-ink">
                          Laize : {g.laize_cm} cm
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {g.hasBesoin ? (
                        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                          Besoin : {num(g.totalBesoinM)} m
                        </span>
                      ) : (
                        <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-600">
                          Métrage à préciser
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                    <span>
                      📅 Demande du {formatDate(g.latestDate)}
                      {g.tasks.length > 1 ? ` · ${g.tasks.length} tracés regroupés` : ''}
                    </span>
                    {canValidate ? (
                      <Btn
                        variant={isOpen ? 'ghost' : 'green'}
                        className="!min-h-[34px] text-xs"
                        onClick={() => (isOpen ? setActiveGroupKey(null) : openGroupSend(g))}
                      >
                        {isOpen ? '✕ Fermer' : '📤 Envoyer vers Matelassage'}
                      </Btn>
                    ) : (
                      <span className="font-medium text-amber-700">En attente de sortie Magasin</span>
                    )}
                  </div>

                  {g.notes.length > 0 && (
                    <div className="rounded bg-surface px-2.5 py-1.5 text-xs text-gray-600">
                      <strong>Note Traceur :</strong> {g.notes.join(' · ')}
                    </div>
                  )}

                  {canValidate && isOpen && (
                    <div className="mt-1 flex flex-col gap-2.5 rounded-lg border border-green-200 bg-green-50/50 p-3">
                      <div className="text-xs font-bold text-green-900">
                        Envoyer « {g.tissu_ref}{g.tissu_couleur ? ` · ${g.tissu_couleur}` : ''} » vers Matelassage
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-gray-700">Quantité envoyée (m) *</label>
                          <Input
                            inputMode="decimal"
                            value={groupQteSortie}
                            onChange={(e) => setGroupQteSortie(e.target.value)}
                            placeholder="Ex. 50"
                            className="!min-h-[36px] w-full text-sm font-semibold"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-gray-700">Date de sortie *</label>
                          <Input
                            type="date"
                            value={groupDateSortie}
                            onChange={(e) => setGroupDateSortie(e.target.value)}
                            className="!min-h-[36px] w-full text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-gray-700">Note / N° rouleau</label>
                          <Input
                            value={groupNote}
                            onChange={(e) => setGroupNote(e.target.value)}
                            placeholder="Optionnel"
                            className="!min-h-[36px] w-full text-sm"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Btn variant="ghost" className="!min-h-[34px] text-xs" onClick={() => setActiveGroupKey(null)}>
                          Annuler
                        </Btn>
                        <Btn
                          variant="green"
                          className="!min-h-[34px] text-xs"
                          disabled={confirmGroupSortie.isPending}
                          onClick={() => confirmGroupSortie.mutate(g)}
                        >
                          {confirmGroupSortie.isPending ? 'Validation…' : '✔ Confirmer sortie vers Matelassage'}
                        </Btn>
                      </div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. SUIVI DES SORTIES VERS MATELASSAGE & RETOURS TISSU (PAR DATE) */}
      <section className="flex flex-col gap-3 border-t border-gray-200 pt-4">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wide text-ink">
            Suivi des sorties vers Matelassage &amp; Retours tissu
          </h2>
          <p className="text-[11px] text-gray-500">
            Consultez et filtrez par date de sortie et date de réception du retour tissu.
          </p>
        </div>

        {/* KPIs période filtrée */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-gray-200 bg-white p-2.5 text-center">
            <div className="text-[11px] font-semibold text-gray-500">Sorti Matelassage</div>
            <div className="mt-0.5 text-base font-bold text-ink">{num(totals.sorti)} m</div>
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-2.5 text-center">
            <div className="text-[11px] font-semibold text-blue-800">Retours reçus</div>
            <div className="mt-0.5 text-base font-bold text-blue-900">{num(totals.retour)} m</div>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 text-center">
            <div className="text-[11px] font-semibold text-emerald-800">Net consommé</div>
            <div className="mt-0.5 text-base font-bold text-emerald-900">{num(totals.net)} m</div>
          </div>
        </div>

        {/* Filtres statut + dates + recherche */}
        <div className="flex flex-wrap gap-1.5">
          {([
            { k: 'all', label: `Toutes (${sorties.length})` },
            { k: 'en_attente', label: `En attente retour (${enAttenteRetourCount})` },
            { k: 'recu', label: `Retours reçus (${sorties.length - enAttenteRetourCount})` },
          ] as const).map((item) => (
            <button
              key={item.k}
              type="button"
              onClick={() => setRetourFilter(item.k)}
              className={`min-h-[34px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                retourFilter === item.k
                  ? 'border-ink bg-ink text-white'
                  : 'border-gray-200 bg-white text-ink hover:border-gray-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-2 rounded-lg border border-gray-200 bg-surface p-2.5 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <Input
              type="search"
              value={searchTxt}
              onChange={(e) => setSearchTxt(e.target.value)}
              placeholder="Rechercher tissu, couleur, laize…"
              className="!min-h-[36px] w-full text-xs"
            />
          </div>
          <div className="sm:col-span-3">
            <select
              value={dateField}
              onChange={(e) => setDateField(e.target.value as typeof dateField)}
              aria-label="Type de date"
              className="min-h-[36px] w-full rounded-md border border-gray-200 bg-white px-2 text-xs font-semibold text-ink"
            >
              <option value="any">Date : Sortie ou Retour</option>
              <option value="sortie">Date de sortie</option>
              <option value="retour">Date réception retour</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5 sm:col-span-5">
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="Du"
              className="!min-h-[36px] w-full text-xs"
            />
            <span className="text-xs text-gray-400">→</span>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="Au"
              className="!min-h-[36px] w-full text-xs"
            />
            {(dateFrom || dateTo || searchTxt) && (
              <button
                type="button"
                onClick={() => { setDateFrom(''); setDateTo(''); setSearchTxt(''); }}
                className="min-h-[36px] shrink-0 rounded border border-gray-300 bg-white px-2 text-xs font-semibold text-gray-600 hover:text-ink"
                title="Réinitialiser les filtres"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {loadingSorties ? (
          <Spinner />
        ) : !filteredSorties.length ? (
          <Empty text="Aucune sortie tissu enregistrée pour ces critères." />
        ) : (
          <div className="flex flex-col gap-2.5">
            {filteredSorties.map((s) => {
              const hasRetour = s.qte_retour_m != null;
              const netM = hasRetour ? Math.round((Number(s.qte_sortie_m) - Number(s.qte_retour_m)) * 100) / 100 : null;
              const isEditingRetour = retourId === s.id;
              return (
                <Card
                  key={s.id}
                  className={`flex flex-col gap-2.5 border-l-4 p-3.5 text-sm ${
                    hasRetour ? 'border-l-emerald-600' : 'border-l-blue-600'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base font-bold text-ink">{s.tissu_ref}</span>
                      {s.tissu_couleur && (
                        <span className="rounded bg-ink px-2 py-0.5 text-xs font-semibold text-white">
                          {s.tissu_couleur}
                        </span>
                      )}
                      {s.laize_cm != null && (
                        <span className="rounded border border-gray-200 bg-surface px-2 py-0.5 text-xs font-semibold text-ink">
                          Laize : {s.laize_cm} cm
                        </span>
                      )}
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        hasRetour ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                      }`}
                    >
                      {hasRetour ? '✔ Retour reçu' : '⏳ En attente retour'}
                    </span>
                  </div>

                  <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                    <div className="rounded bg-surface p-2">
                      <dt className="text-[11px] text-gray-500">Sortie vers Matelassage</dt>
                      <dd className="mt-0.5 font-bold text-ink">
                        {num(Number(s.qte_sortie_m))} m
                        <span className="ml-1.5 font-normal text-gray-500">· 📅 {formatDate(s.date_sortie)}</span>
                      </dd>
                    </div>
                    <div className={`rounded p-2 ${hasRetour ? 'bg-blue-50/70' : 'bg-surface'}`}>
                      <dt className="text-[11px] text-gray-500">Retour tissu reçu</dt>
                      <dd className="mt-0.5 font-bold text-blue-900">
                        {hasRetour ? (
                          <>
                            {num(Number(s.qte_retour_m))} m
                            {s.date_retour && (
                              <span className="ml-1.5 font-normal text-gray-600">· 📅 {formatDate(s.date_retour)}</span>
                            )}
                          </>
                        ) : (
                          <span className="font-normal text-gray-400">Non encore reçu</span>
                        )}
                      </dd>
                    </div>
                    <div className={`rounded p-2 ${hasRetour ? 'bg-emerald-50/70' : 'bg-surface'}`}>
                      <dt className="text-[11px] text-gray-500">Consommation nette</dt>
                      <dd className="mt-0.5 font-bold text-emerald-900">
                        {netM != null ? `${num(netM)} m` : s.besoin_m != null ? `Besoin : ${num(Number(s.besoin_m))} m` : '—'}
                      </dd>
                    </div>
                  </dl>

                  {s.note && <p className="text-xs text-gray-600">Note : {s.note}</p>}

                  {canValidate && (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Btn
                        variant={hasRetour ? 'ghost' : 'primary'}
                        className="!min-h-[34px] text-xs"
                        onClick={() => {
                          if (isEditingRetour) {
                            setRetourId(null);
                          } else {
                            setRetourId(s.id);
                            setRetourQte(s.qte_retour_m != null ? String(s.qte_retour_m) : '');
                            setRetourDate(s.date_retour || today);
                            setRetourNote(s.note || '');
                          }
                        }}
                      >
                        {isEditingRetour
                          ? '✕ Fermer'
                          : hasRetour
                            ? '✎ Modifier retour'
                            : '↩ Enregistrer retour tissu'}
                      </Btn>
                      <button
                        type="button"
                        disabled={deleteSortie.isPending}
                        onClick={() => {
                          if (window.confirm(`Supprimer cette sortie tissu (${s.tissu_ref} · ${num(Number(s.qte_sortie_m))} m) ?`)) {
                            deleteSortie.mutate(s.id);
                          }
                        }}
                        className="min-h-[34px] rounded-md border border-red-200 bg-red-50 px-2.5 text-xs font-bold text-brand hover:bg-brand hover:text-white disabled:opacity-50"
                      >
                        🗑
                      </button>
                    </div>
                  )}

                  {canValidate && isEditingRetour && (
                    <div className="mt-1 flex flex-col gap-2.5 rounded-lg border border-blue-200 bg-blue-50/50 p-3">
                      <div className="text-xs font-bold text-blue-900">
                        Réception retour tissu ({s.tissu_ref}{s.tissu_couleur ? ` · ${s.tissu_couleur}` : ''})
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-gray-700">Quantité retournée (m) *</label>
                          <Input
                            inputMode="decimal"
                            value={retourQte}
                            onChange={(e) => setRetourQte(e.target.value)}
                            placeholder="Ex. 8.5 (ou 0 si aucun reste)"
                            className="!min-h-[36px] w-full text-sm font-semibold"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-gray-700">Date réception retour *</label>
                          <Input
                            type="date"
                            value={retourDate}
                            onChange={(e) => setRetourDate(e.target.value)}
                            className="!min-h-[36px] w-full text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-gray-700">Note retour</label>
                          <Input
                            value={retourNote}
                            onChange={(e) => setRetourNote(e.target.value)}
                            placeholder="Optionnel"
                            className="!min-h-[36px] w-full text-sm"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Btn variant="ghost" className="!min-h-[34px] text-xs" onClick={() => setRetourId(null)}>
                          Annuler
                        </Btn>
                        <Btn
                          variant="green"
                          className="!min-h-[34px] text-xs"
                          disabled={saveRetour.isPending}
                          onClick={() => saveRetour.mutate(s)}
                        >
                          {saveRetour.isPending ? 'Enregistrement…' : '✔ Enregistrer le retour'}
                        </Btn>
                      </div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function TraceurDemandesPanel({ commandes }: { commandes: Commande[] }) {
  const { session } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const [cmdId, setCmdId] = useState('');
  const [tissuRef, setTissuRef] = useState('');
  const [couleur, setCouleur] = useState('');
  const [laize, setLaize] = useState('');
  const [qteM, setQteM] = useState('');
  const [note, setNote] = useState('');

  const { data: demandes = [], isLoading } = useQuery({
    queryKey: ['demandes_tissu', 'traceur_list'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demandes_tissu')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) return [] as DemandeTissu[];
      return (data ?? []) as DemandeTissu[];
    },
  });

  const sendDemande = useMutation({
    mutationFn: async () => {
      const q = parseFloat(qteM.replace(',', '.'));
      if (!tissuRef.trim()) throw new Error('Indiquez le type de tissu');
      if (!Number.isFinite(q) || q <= 0) throw new Error('Indiquez la quantité de tissu nécessaire (m) > 0');
      const selCmd = commandes.find((c) => c.id === cmdId);
      const { error } = await supabase.from('demandes_tissu').insert({
        commande_id: cmdId || null,
        commande_ref: selCmd?.reference ?? '',
        tissu_ref: tissuRef.trim(),
        tissu_couleur: couleur.trim(),
        laize_cm: laize !== '' ? Number(laize) : null,
        quantite_m: q,
        statut: 'a_preparer',
        note: note.trim(),
        created_by: session?.user.id ?? null,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['demandes_tissu'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setCmdId('');
      setTissuRef('');
      setCouleur('');
      setLaize('');
      setQteM('');
      setNote('');
      toast('Demande tissu envoyée au Magasin ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 border-amber-300 bg-amber-50/40">
        <div className="text-sm font-bold text-ink">
          📤 Envoyer une demande de tissu au Magasin
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Type de tissu *</label>
            <Input
              value={tissuRef}
              onChange={(e) => setTissuRef(e.target.value)}
              placeholder="Ex. Serge ABS, Gabardine, Coton…"
              className="!min-h-[42px] w-full text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Quantité nécessaire (m) *</label>
            <Input
              inputMode="decimal"
              value={qteM}
              onChange={(e) => setQteM(e.target.value)}
              placeholder="Ex. 45"
              className="!min-h-[42px] w-full text-sm font-bold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Couleur</label>
            <Input
              value={couleur}
              onChange={(e) => setCouleur(e.target.value)}
              placeholder="Ex. Bleu marine, Noir…"
              className="!min-h-[42px] w-full text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Laize (cm)</label>
            <Input
              inputMode="decimal"
              value={laize}
              onChange={(e) => setLaize(e.target.value)}
              placeholder="Ex. 145"
              className="!min-h-[42px] w-full text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Commande (optionnel)</label>
            <Select
              value={cmdId}
              onChange={(e) => setCmdId(e.target.value)}
              className="!min-h-[42px] w-full text-sm"
            >
              <option value="">— Aucune / Générale —</option>
              {commandes.map((c) => (
                <option key={c.id} value={c.id}>{c.reference} · {c.clients?.nom}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">Note (optionnel)</label>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Précision pour le Magasin…"
              className="!min-h-[42px] w-full text-sm"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <Btn
            type="button"
            variant="orange"
            disabled={sendDemande.isPending}
            onClick={() => sendDemande.mutate()}
            className="!min-h-[44px] px-5 text-sm font-bold"
          >
            {sendDemande.isPending ? 'Envoi…' : '📤 Envoyer au Magasin'}
          </Btn>
        </div>
      </Card>

      <div className="flex flex-col gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wide text-gray-600">
          Mes demandes envoyées au Magasin ({demandes.length})
        </h2>
        {isLoading ? (
          <Spinner />
        ) : demandes.length === 0 ? (
          <Empty text="Aucune demande tissu envoyée pour le moment." />
        ) : (
          demandes.map((dm) => (
            <div
              key={dm.id}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-3 text-sm ${
                dm.statut === 'livree' ? 'border-green-300' : 'border-amber-300'
              }`}
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  {dm.commande_ref && (
                    <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                      {dm.commande_ref}
                    </span>
                  )}
                  <strong>{dm.tissu_ref}</strong>
                  {dm.tissu_couleur && <span className="text-gray-600">· {dm.tissu_couleur}</span>}
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-extrabold text-amber-950">
                    {dm.quantite_m} m
                  </span>
                  {dm.laize_cm != null && <span className="text-xs text-gray-500">Laize {dm.laize_cm} cm</span>}
                </div>
                <div className="mt-0.5 text-xs text-gray-500">
                  Envoyée le {formatDateTime(dm.created_at)}
                  {dm.note ? ` · « ${dm.note} »` : ''}
                </div>
              </div>
              <span
                className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                  dm.statut === 'livree'
                    ? 'bg-green-100 text-green-800'
                    : 'bg-amber-100 text-amber-950'
                }`}
              >
                {dm.statut === 'livree' ? '✔ Livrée par Magasin' : '⏳ À préparer'}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default function Besoin() {
  const [params, setParams] = useSearchParams();
  const commandeId = params.get('commande') ?? '';
  const tabParam = params.get('tab');
  const { profile, hasAnyRole } = useAuth();
  const isStockOnly = profile?.role === 'responsable_stock';
  const isTraceurOnly = profile?.role === 'traceur';
  const isMagasinOnly = profile?.role === 'magasin';
  const [tab, setTab] = useState<'calcul' | 'sorties' | 'demandes'>(() =>
    isTraceurOnly
      ? (tabParam === 'demandes' ? 'demandes' : 'calcul')
      : (tabParam === 'sorties' || isMagasinOnly ? 'sorties' : 'calcul'),
  );
  useEffect(() => {
    if (isMagasinOnly) {
      setTab('sorties');
      return;
    }
    if (!isTraceurOnly && tabParam === 'sorties') setTab('sorties');
    if (isTraceurOnly && tabParam === 'demandes') setTab('demandes');
  }, [tabParam, isTraceurOnly, isMagasinOnly]);

  const manager = !!profile && hasAnyRole(['admin', 'responsable', 'ordo', 'magasin', 'traceur']);
  const canSeeSortiesTissu = !isStockOnly && !isTraceurOnly && !!profile && hasAnyRole(['admin', 'responsable', 'ordo', 'magasin']);
  const canValidateSortie = !isStockOnly && !isTraceurOnly && !!profile && hasAnyRole(['magasin', 'admin', 'responsable', 'ordo']);

  const commandes = useQuery({
    queryKey: ['commandes', 'select'],
    queryFn: async () => {
      const { data, error } = await supabase.from('commandes').select('id, reference, clients(nom)').order('reference');
      if (error) throw error;
      return data as unknown as Commande[];
    },
  });
  const calc = useQuery({
    queryKey: ['besoin', commandeId],
    enabled: !!commandeId,
    queryFn: async () => {
      const [l, c, s, o] = await Promise.all([
        supabase.from('commande_lignes').select('modele_id, quantite').eq('commande_id', commandeId),
        supabase.from('besoins_matiere').select('*'),
        supabase.from('stock_matieres').select('*'),
        supabase.from('besoin_overrides').select('*').eq('commande_id', commandeId),
      ]);
      const err = l.error || c.error || s.error || o.error;
      if (err) throw err;
      const stock = s.data as Matiere[];
      return calculerBesoin(
        (l.data as { modele_id: string; quantite: number }[]).map((x) => ({ modeleId: x.modele_id, quantite: x.quantite })),
        (c.data as ConsoModele[]).map((x) => ({ modeleId: x.modele_id, matiereId: x.matiere_id, consoParPiece: Number(x.conso_par_piece), pertePct: Number(x.perte_pct) })),
        stock.map((x) => ({ matiereId: x.id, nom: x.nom, unite: x.unite, dispo: Number(x.stock_dispo) })),
        (o.data as Override[]).map((x) => ({ matiereId: x.matiere_id, quantite: Number(x.quantite), note: x.note })),
      );
    },
  });

  const exportCsv = () => {
    if (!calc.data) return;
    const ref = commandes.data?.find((c) => c.id === commandeId)?.reference ?? 'commande';
    const url = URL.createObjectURL(new Blob([besoinToCsv(calc.data)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `besoin-${ref}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>
        {isMagasinOnly
          ? 'Sorties & Retours tissu'
          : canSeeSortiesTissu
            ? 'Calcul du besoin & Sorties tissu'
            : isTraceurOnly
              ? 'Calcul du besoin & Demandes tissu'
              : 'Calcul du besoin'}
      </PageTitle>
      {canSeeSortiesTissu && !isMagasinOnly && (
        <Seg
          value={tab}
          onChange={setTab}
          options={[
            { v: 'calcul', label: 'Calcul par commande' },
            { v: 'sorties', label: 'Sorties & Retours tissu' },
          ]}
        />
      )}
      {isTraceurOnly && (
        <Seg
          value={tab}
          onChange={setTab}
          options={[
            { v: 'calcul', label: 'Calcul par commande' },
            { v: 'demandes', label: 'Demandes tissu au Magasin' },
          ]}
        />
      )}
      {(isMagasinOnly || (canSeeSortiesTissu && tab === 'sorties')) ? (
        <TissusASortirPanel canValidate={canValidateSortie} />
      ) : isTraceurOnly && tab === 'demandes' ? (
        <TraceurDemandesPanel commandes={commandes.data ?? []} />
      ) : (
        <>
          <Select value={commandeId} onChange={(e) => setParams(e.target.value ? { commande: e.target.value } : {})} aria-label="Commande">
            <option value="">— Choisir une commande —</option>
            {commandes.data?.map((c) => <option key={c.id} value={c.id}>{c.reference} · {c.clients?.nom}</option>)}
          </Select>
          {!commandeId ? <Empty text="Choisissez une commande" /> : calc.isLoading ? <Spinner /> : !calc.data?.length ? (
            <Empty text="Aucune consommation définie pour les modèles de cette commande (voir Matières → Consommations)" />
          ) : (
            <>
              <p className="text-sm text-gray-600">Besoin = Σ(quantité × consommation) × (1 + perte %)</p>
              {calc.data.map((r) => (
                <Card key={r.matiereId} className={r.penurie ? 'border-2 border-brand' : ''}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-serif text-lg font-bold">{r.nom}</div>
                    {r.penurie ? <span className="rounded bg-brand px-2 py-1 text-sm font-bold text-white">⚠ Manque {num(r.manque)} {r.unite}</span>
                      : <span className="rounded bg-green-100 px-2 py-1 text-sm font-semibold text-green-800">✔ Stock suffisant</span>}
                  </div>
                  <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-sm">
                    <div className="rounded bg-surface p-2"><dt className="text-xs text-gray-600">Calculé</dt><dd className="font-bold">{num(r.calcule)} {r.unite}</dd></div>
                    <div className="rounded bg-surface p-2"><dt className="text-xs text-gray-600">Retenu</dt><dd className="font-bold">{num(r.retenu)} {r.unite}</dd></div>
                    <div className={`rounded p-2 ${r.penurie ? 'bg-red-50 text-brand' : 'bg-surface'}`}><dt className="text-xs">Stock</dt><dd className="font-bold">{num(r.dispo)} {r.unite}</dd></div>
                  </dl>
                  {r.override !== null && <p className="mt-2 text-sm text-orange-700">✏️ Corrigé à la main : {r.note}</p>}
                  {manager && <OverrideEditor key={`${r.matiereId}${r.override}${r.note}`} r={r} commandeId={commandeId} />}
                </Card>
              ))}
              <Btn variant="ghost" onClick={exportCsv}>⬇ Exporter en CSV</Btn>
            </>
          )}
        </>
      )}
    </div>
  );
}
