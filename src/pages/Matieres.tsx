import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { ConsoModele, Matiere, Modele, MouvementStock } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Seg, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { formatDateTime, num } from '../lib/format';

function StockRow({ m, canEdit }: { m: Matiere; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState(String(m.stock_dispo));
  const [s, setS] = useState(String(m.seuil_alerte));
  const dirty = Number(v) !== Number(m.stock_dispo) || Number(s) !== Number(m.seuil_alerte);
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('stock_matieres').update({ stock_dispo: Number(v), seuil_alerte: Number(s) }).eq('id', m.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { toast('Stock mis à jour ✔'); qc.invalidateQueries({ queryKey: ['stock'] }); },
    onError: (e: Error) => toast(e.message, 'err'),
  });
  const low = Number(m.stock_dispo) < Number(m.seuil_alerte);
  return (
    <Card className={low ? 'border-2 border-brand' : ''}>
      <div className="flex items-center justify-between">
        <span className="font-serif text-lg font-bold">{m.nom}</span>
        {low && <span className="rounded bg-brand px-2 py-1 text-xs font-bold text-white">⚠ Sous le seuil</span>}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="text-xs text-gray-600">Disponible ({m.unite})
          <Input inputMode="decimal" className="w-full text-base font-semibold" disabled={!canEdit} value={v} onChange={(e) => setV(e.target.value)} /></label>
        <label className="text-xs text-gray-600">Seuil d'alerte
          <Input inputMode="decimal" className="w-full text-base font-semibold" disabled={!canEdit} value={s} onChange={(e) => setS(e.target.value)} /></label>
      </div>
      {dirty && <Btn className="mt-2 w-full" onClick={() => save.mutate()}>Enregistrer</Btn>}
    </Card>
  );
}

function Stock({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({
    queryKey: ['stock', 'liste'],
    queryFn: async () => {
      const { data, error } = await supabase.from('stock_matieres').select('*').order('nom');
      if (error) throw error;
      return data as Matiere[];
    },
  });
  const [nom, setNom] = useState('');
  const [unite, setUnite] = useState('m');
  const add = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('stock_matieres').insert({ nom: nom.trim(), unite });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { setNom(''); qc.invalidateQueries({ queryKey: ['stock'] }); },
    onError: (e: Error) => toast(e.message, 'err'),
  });
  if (isLoading) return <Spinner />;
  return (
    <div className="flex flex-col gap-3">
      {data?.map((m) => <StockRow key={`${m.id}${m.stock_dispo}${m.seuil_alerte}`} m={m} canEdit={canEdit} />)}
      {canEdit && (
        <Card className="flex flex-col gap-2 bg-surface">
          <h3 className="font-serif font-bold">Nouvelle matière</h3>
          <Input placeholder="Nom (ex. Fil noir)" value={nom} onChange={(e) => setNom(e.target.value)} />
          <Select value={unite} onChange={(e) => setUnite(e.target.value)}>
            <option value="m">mètres (m)</option><option value="pcs">pièces (pcs)</option><option value="kg">kilos (kg)</option>
          </Select>
          <Btn disabled={!nom.trim()} onClick={() => add.mutate()}>Ajouter</Btn>
        </Card>
      )}
    </div>
  );
}

function Consommations({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [modele, setModele] = useState('');
  const modeles = useQuery({
    queryKey: ['stock', 'modeles'],
    queryFn: async () => {
      const { data, error } = await supabase.from('modeles').select('*').order('code');
      if (error) throw error;
      return data as Modele[];
    },
  });
  const matieres = useQuery({
    queryKey: ['stock', 'liste'],
    queryFn: async () => (await supabase.from('stock_matieres').select('*').order('nom')).data as Matiere[],
  });
  const consos = useQuery({
    queryKey: ['stock', 'consos', modele],
    enabled: !!modele,
    queryFn: async () => {
      const { data, error } = await supabase.from('besoins_matiere').select('*').eq('modele_id', modele);
      if (error) throw error;
      return data as ConsoModele[];
    },
  });
  const [mat, setMat] = useState('');
  const [conso, setConso] = useState('');
  const [perte, setPerte] = useState('5');
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('besoins_matiere').upsert(
        { modele_id: modele, matiere_id: mat, conso_par_piece: Number(conso.replace(',', '.')), perte_pct: Number(perte.replace(',', '.')) },
        { onConflict: 'modele_id,matiere_id' });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { setConso(''); toast('Consommation enregistrée ✔'); qc.invalidateQueries({ queryKey: ['stock'] }); qc.invalidateQueries({ queryKey: ['besoin'] }); },
    onError: (e: Error) => toast(e.message, 'err'),
  });
  const del = useMutation({
    mutationFn: async (id: string) => { await supabase.from('besoins_matiere').delete().eq('id', id); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['stock'] }); qc.invalidateQueries({ queryKey: ['besoin'] }); },
  });
  const name = (id: string) => matieres.data?.find((m) => m.id === id);

  return (
    <div className="flex flex-col gap-3">
      <Select value={modele} onChange={(e) => setModele(e.target.value)} aria-label="Modèle">
        <option value="">— Choisir un modèle —</option>
        {modeles.data?.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.nom}</option>)}
      </Select>
      {modele && (consos.data?.length ? consos.data.map((c) => (
        <Card key={c.id} className="flex items-center justify-between">
          <div><div className="font-semibold">{name(c.matiere_id)?.nom}</div>
            <div className="text-sm text-gray-600">{num(Number(c.conso_par_piece), 3)} {name(c.matiere_id)?.unite}/pièce · perte {num(Number(c.perte_pct))} %</div></div>
          {canEdit && <Btn variant="danger" onClick={() => del.mutate(c.id)} aria-label="Supprimer">🗑</Btn>}
        </Card>
      )) : <Empty text="Aucune consommation pour ce modèle" />)}
      {modele && canEdit && (
        <Card className="flex flex-col gap-2 bg-surface">
          <h3 className="font-serif font-bold">Ajouter / modifier</h3>
          <Select value={mat} onChange={(e) => setMat(e.target.value)}>
            <option value="">— Matière —</option>{matieres.data?.map((m) => <option key={m.id} value={m.id}>{m.nom} ({m.unite})</option>)}
          </Select>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-gray-600">Conso. par pièce<Input inputMode="decimal" className="w-full" value={conso} onChange={(e) => setConso(e.target.value)} /></label>
            <label className="text-xs text-gray-600">Perte (%)<Input inputMode="decimal" className="w-full" value={perte} onChange={(e) => setPerte(e.target.value)} /></label>
          </div>
          <Btn disabled={!mat || !conso} onClick={() => save.mutate()}>Enregistrer</Btn>
        </Card>
      )}
    </div>
  );
}

function MouvementsPanel() {
  const [typeFilter, setTypeFilter] = useState<'all' | 'matiere' | 'produit_fini'>('all');
  const { data: list = [], isLoading } = useQuery({
    queryKey: ['mouvements_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('mouvements_stock')
        .select('*, commandes(reference), auteur:profiles!mouvements_stock_created_by_fkey(full_name)')
        .order('created_at', { ascending: false })
        .limit(150);
      if (error) throw error;
      return (data ?? []) as unknown as MouvementStock[];
    },
  });

  const filtered = list.filter((m) => typeFilter === 'all' || m.type_stock === typeFilter);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-1.5">
        {([
          ['all', `Tous (${list.length})`],
          ['matiere', 'Matières'],
          ['produit_fini', 'Produits finis'],
        ] as const).map(([v, lbl]) => (
          <button
            key={v}
            type="button"
            onClick={() => setTypeFilter(v)}
            className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold ${
              typeFilter === v ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Spinner />
      ) : !filtered.length ? (
        <Empty text="Aucun mouvement de stock enregistré." />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((m) => {
            const isEntree = m.type_mouvement === 'entree';
            return (
              <Card key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 font-bold text-ink">
                    <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${isEntree ? 'bg-green-100 text-green-800' : 'bg-red-50 text-brand'}`}>
                      {isEntree ? '+ Entrée' : '− Sortie'}
                    </span>
                    <span className="text-sm">{m.article}</span>
                    <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-gray-600">
                      {m.type_stock === 'matiere' ? 'Matière' : 'Produit fini'}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-gray-500">
                    {formatDateTime(m.created_at)}
                    {m.auteur?.full_name ? ` · 👤 ${m.auteur.full_name}` : ''}
                    {m.commandes?.reference ? ` · Cmd ${m.commandes.reference}` : ''}
                    {m.note ? ` · ${m.note}` : ''}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`text-sm font-bold ${isEntree ? 'text-green-700' : 'text-brand'}`}>
                    {isEntree ? '+' : '−'}{num(Number(m.quantite))} {m.unite}
                  </div>
                  {m.stock_apres !== null && (
                    <div className="text-[11px] text-gray-500">Solde : <strong>{num(Number(m.stock_apres))} {m.unite}</strong></div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function Matieres() {
  const { profile } = useAuth();
  const [tab, setTab] = useState<'stock' | 'conso' | 'mouvements'>('stock');
  const manager = !!profile && ['admin', 'responsable', 'ordo', 'magasin'].includes(profile.role);
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Matières & stock</PageTitle>
      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'stock', label: 'Stock' },
          { v: 'conso', label: 'Consommations' },
          { v: 'mouvements', label: 'Mouvements' },
        ]}
      />
      {tab === 'stock' ? (
        <Stock canEdit={!!profile && ['admin', 'responsable', 'ordo', 'magasin'].includes(profile.role)} />
      ) : tab === 'conso' ? (
        <Consommations canEdit={manager} />
      ) : (
        <MouvementsPanel />
      )}
    </div>
  );
}
