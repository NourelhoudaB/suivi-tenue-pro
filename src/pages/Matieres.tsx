import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { ConsoModele, Matiere, Modele } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Seg, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { num } from '../lib/format';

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

export default function Matieres() {
  const { profile } = useAuth();
  const [tab, setTab] = useState<'stock' | 'conso'>('stock');
  const manager = !!profile && ['admin', 'responsable'].includes(profile.role);
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Matières & stock</PageTitle>
      <Seg value={tab} onChange={setTab} options={[{ v: 'stock', label: 'Stock' }, { v: 'conso', label: 'Consommations par modèle' }]} />
      {tab === 'stock' ? <Stock canEdit={!!profile && ['admin', 'responsable', 'magasin_expedition'].includes(profile.role)} /> : <Consommations canEdit={manager} />}
    </div>
  );
}
