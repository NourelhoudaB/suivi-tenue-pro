import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { besoinToCsv, calculerBesoin, type BesoinResult } from '../lib/besoin';
import type { Commande, ConsoModele, Matiere, Override, TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { formatDate, num } from '../lib/format';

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

function TissusASortirPanel({ canValidate }: { canValidate: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState<'a_sortir' | 'tous'>('a_sortir');

  const { data: traces = [], isLoading } = useQuery({
    queryKey: ['taches_jour', 'traces_besoins_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, date, titre, modele, statut, commande_id, commandes(reference, clients(nom)), tache_details(*)')
        .eq('role_cible', 'traceur')
        .order('created_at', { ascending: false })
        .limit(80);
      if (error) throw error;
      return (data ?? []) as unknown as TacheJour[];
    },
  });

  const markSorti = useMutation({
    mutationFn: async (t: TacheJour) => {
      const d = t.tache_details;
      const ex = d?.extras ?? {};
      const besoin = ex.besoin_tissu_m || ex.conso_estimee || '0';
      const nextExtras = {
        ...ex,
        tissu_sorti_stock: '1',
        tissu_sorti_at: new Date().toISOString(),
      };
      const { error } = await supabase.from('tache_details').update({ extras: nextExtras }).eq('tache_id', t.id);
      if (error) throw new Error(error.message);

      const qty = parseFloat(besoin.replace(',', '.'));
      if (!isNaN(qty) && qty > 0) {
        await supabase.from('mouvements_stock').insert({
          type_stock: 'matiere',
          type_mouvement: 'sortie',
          article: [d?.tissu_ref || t.modele || t.titre, d?.tissu_couleur].filter(Boolean).join(' · '),
          unite: 'm',
          quantite: qty,
          commande_id: t.commande_id,
          note: `Tissu sorti pour Matelassage (${ex.nt_ref || t.titre})`,
        });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['mouvements_stock'] });
      toast('Tissu validé et remis au Matelassage ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const withBesoin = traces.filter((t) => {
    const ex = t.tache_details?.extras ?? {};
    return Boolean(ex.besoin_tissu_m || ex.conso_estimee || t.tache_details?.tissu_ref);
  });

  const displayed = withBesoin.filter((t) => {
    if (filter === 'tous') return true;
    return t.tache_details?.extras?.tissu_sorti_stock !== '1';
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => setFilter('a_sortir')}
          className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold ${filter === 'a_sortir' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
        >
          À sortir ({withBesoin.filter((t) => t.tache_details?.extras?.tissu_sorti_stock !== '1').length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('tous')}
          className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold ${filter === 'tous' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
        >
          Tous ({withBesoin.length})
        </button>
      </div>

      {isLoading ? (
        <Spinner />
      ) : !displayed.length ? (
        <Empty text="Aucun tissu en attente de sortie pour le Matelassage." />
      ) : (
        displayed.map((t) => {
          const d = t.tache_details;
          const ex = d?.extras ?? {};
          const besoin = ex.besoin_tissu_m || ex.conso_estimee;
          const sorti = ex.tissu_sorti_stock === '1';
          return (
            <Card key={t.id} className={`flex flex-col gap-2 p-3.5 text-sm ${sorti ? 'bg-green-50/40' : ''}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-ink">
                    {ex.nt_ref ? `[${ex.nt_ref}] ` : ''}{t.titre}
                  </div>
                  <div className="mt-0.5 text-xs text-gray-500">
                    {t.commandes?.reference ? `Cmd : ${t.commandes.reference}` : ''}
                    {t.commandes?.clients?.nom ? ` · ${t.commandes.clients.nom}` : ''}
                    {' · '}📅 {formatDate(t.date)}
                  </div>
                </div>
                {besoin && (
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                    Besoin : {besoin} m
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-2 text-xs text-gray-700">
                {d?.tissu_ref && <span className="rounded bg-surface px-2 py-0.5">Tissu : <strong>{d.tissu_ref}</strong></span>}
                {d?.tissu_couleur && <span className="rounded bg-surface px-2 py-0.5">Couleur : <strong>{d.tissu_couleur}</strong></span>}
                {d?.laize_cm != null && <span className="rounded bg-surface px-2 py-0.5">Laize : <strong>{d.laize_cm} cm</strong></span>}
                {(d?.nb_plis != null || (ex.nb_plis_trace ?? '').trim() !== '') && (
                  <span className="rounded bg-surface px-2 py-0.5">Plis : <strong>{d?.nb_plis ?? ex.nb_plis_trace}</strong></span>
                )}
              </div>

              {ex.besoin_tissu_note && (
                <p className="text-xs text-gray-600">Note Traceur : {ex.besoin_tissu_note}</p>
              )}

              <div className="flex items-center justify-end pt-1">
                {sorti ? (
                  <span className="rounded bg-green-100 px-3 py-1 text-xs font-bold text-green-800">
                    ✔ Tissu préparé / remis au Matelassage
                  </span>
                ) : canValidate ? (
                  <Btn
                    variant="green"
                    disabled={markSorti.isPending}
                    onClick={() => markSorti.mutate(t)}
                    className="!min-h-[40px] text-xs"
                  >
                    ✔ Valider « Tissu sorti pour Matelassage »
                  </Btn>
                ) : (
                  <span className="text-xs text-amber-700">En attente de préparation Stock</span>
                )}
              </div>
            </Card>
          );
        })
      )}
    </div>
  );
}

export default function Besoin() {
  const [params, setParams] = useSearchParams();
  const commandeId = params.get('commande') ?? '';
  const { profile, hasAnyRole } = useAuth();
  const isStockOnly = profile?.role === 'responsable_stock';
  const [tab, setTab] = useState<'calcul' | 'sorties'>('calcul');
  const manager = !!profile && hasAnyRole(['admin', 'responsable', 'ordo', 'magasin', 'traceur']);
  const canSeeSortiesTissu = !isStockOnly && !!profile && hasAnyRole(['admin', 'responsable', 'ordo', 'magasin', 'traceur']);
  const canValidateSortie = !isStockOnly && !!profile && hasAnyRole(['admin', 'responsable', 'ordo']);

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
      <PageTitle>{canSeeSortiesTissu ? 'Calcul du besoin & Sorties tissu' : 'Calcul du besoin'}</PageTitle>
      {canSeeSortiesTissu && (
        <Seg
          value={tab}
          onChange={setTab}
          options={[
            { v: 'calcul', label: 'Calcul par commande' },
            { v: 'sorties', label: 'Tissus à sortir (Tracés)' },
          ]}
        />
      )}
      {canSeeSortiesTissu && tab === 'sorties' ? (
        <TissusASortirPanel canValidate={canValidateSortie} />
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
