import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useProfiles } from '../lib/queries';
import {
  formatTailles, parseTaillesInput, shiftDate, todayDateStr,
  useTacheModeles, useTachesJour,
} from '../lib/planJour';
import {
  PRIORITE_LABELS, PRODUCTION_ROLES, ROLE_LABELS,
  STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS, TYPE_TRAVAIL_LABELS,
} from '../lib/constants';
import type { AppRole, Priorite, ProductionRole, TacheJour, TacheModele, TypeTravail } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import ImagePicker, { ImageThumbs, uploadToTaskImages, type PickedImage } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

interface FormState {
  id?: string;
  role_cible: ProductionRole;
  assigne_a: string;
  commande_id: string;
  ordre_id: string;
  modele: string;
  titre: string;
  instructions: string;
  priorite: Priorite;
  type_travail: TypeTravail;
  echeance: string;
  tissu_ref: string;
  tissu_couleur: string;
  tissu_dispo_m: string;
  laize_cm: string;
  nb_plis: string;
  fournisseur: string;
  longueur_matelas: string;
  lot: string;
  tailles_txt: string;
  quantite_prevue: string;
  rendement: string;
  conso_estimee: string;
  remarques_trace: string;
  fichier_trace_url: string;
  ref_trace_tache_id: string;
  priorite_coupe: string;
  nb_bundles: string;
  consignes_etiquette: string;
  consignes_transfert: string;
  images: PickedImage[];
}

const emptyForm = (role: ProductionRole = 'traceur'): FormState => ({
  role_cible: role, assigne_a: '', commande_id: '', ordre_id: '', modele: '',
  titre: '', instructions: '', priorite: 'normale', type_travail: 'fabrication', echeance: '',
  tissu_ref: '', tissu_couleur: '', tissu_dispo_m: '', laize_cm: '', nb_plis: '',
  fournisseur: '', longueur_matelas: '', lot: '', tailles_txt: '', quantite_prevue: '',
  rendement: '', conso_estimee: '', remarques_trace: '', fichier_trace_url: '',
  ref_trace_tache_id: '', priorite_coupe: '', nb_bundles: '', consignes_etiquette: '',
  consignes_transfert: '', images: [],
});

function taskToForm(t: TacheJour): FormState {
  const d = t.tache_details;
  const ex = d?.extras ?? {};
  return {
    id: t.id,
    role_cible: (PRODUCTION_ROLES.includes(t.role_cible as ProductionRole) ? t.role_cible : 'traceur') as ProductionRole,
    assigne_a: t.assigne_a ?? '',
    commande_id: t.commande_id ?? '',
    ordre_id: t.ordre_id ?? '',
    modele: t.modele,
    titre: t.titre,
    instructions: t.instructions,
    priorite: t.priorite,
    type_travail: t.type_travail ?? 'fabrication',
    echeance: t.echeance ? t.echeance.slice(0, 16) : '',
    tissu_ref: d?.tissu_ref ?? '',
    tissu_couleur: d?.tissu_couleur ?? '',
    tissu_dispo_m: d?.tissu_dispo_m != null ? String(d.tissu_dispo_m) : '',
    laize_cm: d?.laize_cm != null ? String(d.laize_cm) : '',
    nb_plis: d?.nb_plis != null ? String(d.nb_plis) : '',
    fournisseur: d?.fournisseur ?? '',
    longueur_matelas: d?.longueur_matelas != null ? String(d.longueur_matelas) : '',
    lot: d?.lot ?? '',
    tailles_txt: formatTailles(d?.tailles),
    quantite_prevue: d?.quantite_prevue ? String(d.quantite_prevue) : '',
    rendement: ex.rendement ?? '',
    conso_estimee: ex.conso_estimee ?? '',
    remarques_trace: ex.remarques_trace ?? '',
    fichier_trace_url: ex.fichier_trace_url ?? '',
    ref_trace_tache_id: ex.ref_trace_tache_id ?? '',
    priorite_coupe: ex.priorite_coupe ?? '',
    nb_bundles: ex.nb_bundles ?? '',
    consignes_etiquette: ex.consignes_etiquette ?? '',
    consignes_transfert: ex.consignes_transfert ?? '',
    images: (t.task_images ?? []).map((i) => ({ source: i.source, url: i.url, titre: i.titre, produit_url: i.produit_url })),
  };
}

export default function PlanDuJour() {
  const qc = useQueryClient();
  const toast = useToast();
  const [date, setDate] = useState(() => todayDateStr());
  const [roleTab, setRoleTab] = useState<'all' | ProductionRole>('all');
  const [personFilter, setPersonFilter] = useState<string>('all');
  const [showForm, setShowForm] = useState(false);
  const [showTech, setShowTech] = useState(false);
  const [showExtra, setShowExtra] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm('traceur'));
  const [dragId, setDragId] = useState<string | null>(null);
  const [uploadingTrace, setUploadingTrace] = useState(false);

  const { data: tasks = [], isLoading } = useTachesJour(date);
  const { data: profiles = [] } = useProfiles();
  const { data: modelesTache = [] } = useTacheModeles();

  const { data: commandes = [] } = useQuery({
    queryKey: ['commandes', 'mini'],
    queryFn: async () => {
      const { data } = await supabase.from('commandes').select('id, reference, clients(nom)').order('created_at', { ascending: false }).limit(80);
      return (data ?? []) as unknown as { id: string; reference: string; clients?: { nom: string } }[];
    },
  });

  const { data: ordres = [] } = useQuery({
    queryKey: ['ordres', 'mini'],
    queryFn: async () => {
      const { data } = await supabase.from('ordres_production').select('id, numero, quantite, commande_id, modeles(code, nom)').order('created_at', { ascending: false }).limit(80);
      return (data ?? []) as unknown as { id: string; numero: string; quantite: number; commande_id: string; modeles?: { code: string; nom: string } }[];
    },
  });

  const activeUsers = useMemo(() => profiles.filter((p) => p.actif), [profiles]);
  const traceurTasks = useMemo(() => tasks.filter((t) => t.role_cible === 'traceur'), [tasks]);

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (roleTab !== 'all' && t.role_cible !== roleTab) return false;
      if (personFilter === 'unassigned') return !t.assigne_a;
      if (personFilter !== 'all') return t.assigne_a === personFilter;
      return true;
    });
  }, [tasks, roleTab, personFilter]);

  const saveTask = useMutation({
    mutationFn: async (f: FormState) => {
      const extras: Record<string, string> = {};
      if (f.rendement) extras.rendement = f.rendement;
      if (f.conso_estimee) extras.conso_estimee = f.conso_estimee;
      if (f.remarques_trace) extras.remarques_trace = f.remarques_trace;
      if (f.fichier_trace_url) extras.fichier_trace_url = f.fichier_trace_url;
      if (f.ref_trace_tache_id) extras.ref_trace_tache_id = f.ref_trace_tache_id;
      if (f.priorite_coupe) extras.priorite_coupe = f.priorite_coupe;
      if (f.nb_bundles) extras.nb_bundles = f.nb_bundles;
      if (f.consignes_etiquette) extras.consignes_etiquette = f.consignes_etiquette;
      if (f.consignes_transfert) extras.consignes_transfert = f.consignes_transfert;

      const payload = {
        date,
        role_cible: f.role_cible as AppRole,
        assigne_a: f.assigne_a || null,
        commande_id: f.commande_id || null,
        ordre_id: f.ordre_id || null,
        modele: f.modele.trim(),
        titre: f.titre.trim(),
        instructions: f.instructions.trim(),
        priorite: f.priorite,
        type_travail: f.type_travail,
        echeance: f.echeance ? new Date(f.echeance).toISOString() : null,
      };

      let tacheId = f.id;
      if (tacheId) {
        const { error } = await supabase.from('taches_jour').update(payload).eq('id', tacheId);
        if (error) throw error;
      } else {
        const maxOrder = tasks.reduce((m, t) => Math.max(m, t.ordre_affichage), 0);
        const { data, error } = await supabase
          .from('taches_jour')
          .insert({ ...payload, ordre_affichage: maxOrder + 1 })
          .select('id')
          .single();
        if (error) throw error;
        tacheId = data.id;
      }

      const details = {
        tache_id: tacheId,
        tissu_ref: f.tissu_ref.trim(),
        tissu_couleur: f.tissu_couleur.trim(),
        tissu_dispo_m: f.tissu_dispo_m !== '' ? Number(f.tissu_dispo_m) : null,
        laize_cm: f.laize_cm !== '' ? Number(f.laize_cm) : null,
        nb_plis: f.nb_plis !== '' ? parseInt(f.nb_plis, 10) : null,
        fournisseur: f.fournisseur.trim(),
        longueur_matelas: f.longueur_matelas !== '' ? Number(f.longueur_matelas) : null,
        lot: f.lot.trim(),
        tailles: parseTaillesInput(f.tailles_txt),
        quantite_prevue: f.quantite_prevue !== '' ? Math.max(0, parseInt(f.quantite_prevue, 10) || 0) : 0,
        extras,
      };
      const { error: detErr } = await supabase.from('tache_details').upsert(details, { onConflict: 'tache_id' });
      if (detErr) throw detErr;

      await supabase.from('task_images').delete().eq('tache_id', tacheId);
      if (f.images.length) {
        const { error: imgErr } = await supabase.from('task_images').insert(
          f.images.map((im) => ({
            tache_id: tacheId,
            commande_id: f.commande_id || null,
            source: im.source,
            url: im.url,
            titre: im.titre,
            produit_url: im.produit_url ?? null,
          })),
        );
        if (imgErr) throw imgErr;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(form.id ? 'Tâche mise à jour' : 'Tâche ajoutée', 'ok');
      setShowForm(false);
      setShowTech(false);
      setShowExtra(false);
      setForm(emptyForm(roleTab === 'all' ? 'traceur' : roleTab));
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const duplicateYesterday = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('dupliquer_journee', {
        p_source_date: shiftDate(date, -1),
        p_target_date: date,
      });
      if (error) throw error;
      return data as number;
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(n > 0 ? `${n} tâche(s) copiée(s)` : 'Aucune tâche manuelle hier', n > 0 ? 'ok' : 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const saveAsTemplate = useMutation({
    mutationFn: async (f: FormState) => {
      const nom = prompt('Nom du modèle ?', f.titre || f.modele);
      if (!nom?.trim()) return false;
      const { error } = await supabase.from('tache_modeles').insert({
        nom: nom.trim(),
        role_cible: f.role_cible,
        titre: f.titre.trim() || nom.trim(),
        modele: f.modele.trim(),
        instructions: f.instructions.trim(),
        priorite: f.priorite,
        details: {
          tissu_ref: f.tissu_ref,
          tissu_couleur: f.tissu_couleur,
          laize_cm: f.laize_cm ? Number(f.laize_cm) : null,
          fournisseur: f.fournisseur,
          quantite_prevue: f.quantite_prevue ? Number(f.quantite_prevue) : 0,
          tailles: parseTaillesInput(f.tailles_txt),
        },
        images: f.images,
      });
      if (error) throw error;
      return true;
    },
    onSuccess: (saved) => {
      if (saved) {
        qc.invalidateQueries({ queryKey: ['tache_modeles'] });
        toast('Modèle enregistré', 'ok');
      }
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteTask = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('taches_jour').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast('Tâche supprimée', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateOrder = useMutation({
    mutationFn: async (orderedIds: string[]) => {
      await Promise.all(
        orderedIds.map((id, idx) =>
          supabase.from('taches_jour').update({ ordre_affichage: idx + 1 }).eq('id', id),
        ),
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['taches_jour'] }),
  });

  function moveTask(id: string, dir: -1 | 1) {
    const ids = filtered.map((t) => t.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    updateOrder.mutate(ids);
  }

  function handleDrop(targetId: string) {
    if (!dragId || dragId === targetId) return;
    const ids = filtered.map((t) => t.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, dragId);
    setDragId(null);
    updateOrder.mutate(ids);
  }

  function applyTemplate(tpl: TacheModele) {
    setForm((prev) => ({
      ...prev,
      role_cible: (PRODUCTION_ROLES.includes(tpl.role_cible as ProductionRole) ? tpl.role_cible : prev.role_cible) as ProductionRole,
      titre: tpl.titre,
      modele: tpl.modele,
      instructions: tpl.instructions,
      priorite: tpl.priorite,
      tissu_ref: tpl.details.tissu_ref ?? '',
      tissu_couleur: tpl.details.tissu_couleur ?? '',
      laize_cm: tpl.details.laize_cm != null ? String(tpl.details.laize_cm) : '',
      fournisseur: tpl.details.fournisseur ?? '',
      quantite_prevue: tpl.details.quantite_prevue ? String(tpl.details.quantite_prevue) : '',
      tailles_txt: formatTailles(tpl.details.tailles),
      images: tpl.images ?? [],
    }));
    toast(`Modèle « ${tpl.nom} » chargé`, 'info');
  }

  async function handleTraceFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingTrace(true);
    try {
      const url = await uploadToTaskImages(file, 'traces');
      setForm((f) => ({ ...f, fichier_trace_url: url }));
      toast('Fichier de tracé joint', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur import fichier', 'err');
    } finally {
      setUploadingTrace(false);
      e.target.value = '';
    }
  }

  const roleUsers = activeUsers.filter((u) => u.role === form.role_cible);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <Btn onClick={() => { setForm(emptyForm(roleTab === 'all' ? 'traceur' : roleTab)); setShowForm((s) => !s); }}>
            {showForm ? 'Fermer' : '+ Tâche'}
          </Btn>
        }
      >
        Plan du jour
      </PageTitle>

      {/* Barre date simple */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-white p-2.5">
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => setDate((d) => shiftDate(d, -1))} className="h-11 w-10 rounded border border-gray-200 font-bold" aria-label="Jour précédent">◀</button>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!min-h-[44px] font-semibold" />
          <button type="button" onClick={() => setDate((d) => shiftDate(d, 1))} className="h-11 w-10 rounded border border-gray-200 font-bold" aria-label="Jour suivant">▶</button>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" disabled={duplicateYesterday.isPending} onClick={() => duplicateYesterday.mutate()} className="min-h-[44px] rounded border border-gray-200 px-3 text-xs font-semibold text-ink hover:border-brand">
            ↻ Copier hier
          </button>
          <Link to="/workflow" className="flex min-h-[44px] items-center rounded border border-gray-200 px-3 text-xs font-semibold text-gray-600 hover:border-brand">
            ⚙ Règles
          </Link>
        </div>
      </div>

      {/* Formulaire simplifié à 3 blocs (Essentiel visible, Détails & Options repliables) */}
      {showForm && (
        <Card className="border-2 border-brand">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!form.titre.trim()) return toast('Indiquez un titre', 'err');
              saveTask.mutate(form);
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-lg font-bold">{form.id ? 'Modifier la tâche' : 'Nouvelle tâche'}</h2>
              {modelesTache.length > 0 && !form.id && (
                <Select
                  value=""
                  onChange={(e) => {
                    const m = modelesTache.find((x) => x.id === e.target.value);
                    if (m) applyTemplate(m);
                  }}
                  className="!min-h-[40px] text-xs"
                >
                  <option value="">Depuis un modèle…</option>
                  {modelesTache.map((m) => (
                    <option key={m.id} value={m.id}>{m.nom}</option>
                  ))}
                </Select>
              )}
            </div>

            {/* 1. L'essentiel */}
            <div className="grid grid-cols-3 gap-1.5">
              {PRODUCTION_ROLES.map((r) => (
                <button
                  key={r} type="button"
                  onClick={() => setForm((f) => ({ ...f, role_cible: r, assigne_a: '' }))}
                  className={`min-h-[42px] rounded border px-2 text-xs font-semibold ${form.role_cible === r ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-surface text-ink'}`}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>

            <Input
              placeholder="Titre de la tâche *"
              value={form.titre}
              onChange={(e) => setForm({ ...form, titre: e.target.value })}
              required
            />

            <div className="grid grid-cols-2 gap-2">
              <Select value={form.assigne_a} onChange={(e) => setForm({ ...form, assigne_a: e.target.value })}>
                <option value="">À prendre (équipe)</option>
                {(roleUsers.length ? roleUsers : activeUsers).map((u) => (
                  <option key={u.id} value={u.id}>{u.full_name}</option>
                ))}
              </Select>
              <Input type="number" min={0} placeholder="Quantité (pcs)" value={form.quantite_prevue} onChange={(e) => setForm({ ...form, quantite_prevue: e.target.value })} />
            </div>

            <Select value={form.type_travail} onChange={(e) => setForm({ ...form, type_travail: e.target.value as TypeTravail })} className="!min-h-[42px] text-xs">
              {(Object.keys(TYPE_TRAVAIL_LABELS) as TypeTravail[]).map((tw) => (
                <option key={tw} value={tw}>Type : {TYPE_TRAVAIL_LABELS[tw]}</option>
              ))}
            </Select>

            <Seg
              value={form.priorite}
              onChange={(p) => setForm({ ...form, priorite: p })}
              options={(['haute', 'normale', 'basse'] as Priorite[]).map((p) => ({ v: p, label: PRIORITE_LABELS[p] }))}
            />

            {/* 2. Détails techniques (repliable) */}
            <button
              type="button" onClick={() => setShowTech((v) => !v)}
              className="flex min-h-[42px] items-center justify-between rounded bg-surface px-3 text-xs font-semibold text-ink"
            >
              <span>{showTech ? '▾' : '▸'} Détails techniques ({ROLE_LABELS[form.role_cible]})</span>
              <span className="text-gray-400">optionnel</span>
            </button>

            {showTech && (
              <div className="grid gap-2 rounded border border-gray-200 p-3 sm:grid-cols-2">
                {form.role_cible === 'traceur' && (
                  <>
                    <Input placeholder="Tissu (référence)" value={form.tissu_ref} onChange={(e) => setForm({ ...form, tissu_ref: e.target.value })} />
                    <Input placeholder="Couleur" value={form.tissu_couleur} onChange={(e) => setForm({ ...form, tissu_couleur: e.target.value })} />
                    <Input type="number" step="0.1" placeholder="Tissu dispo (m)" value={form.tissu_dispo_m} onChange={(e) => setForm({ ...form, tissu_dispo_m: e.target.value })} />
                    <Input type="number" step="0.5" placeholder="Laize (cm)" value={form.laize_cm} onChange={(e) => setForm({ ...form, laize_cm: e.target.value })} />
                    <Input placeholder="Tailles (ex: M:40, L:50)" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} />
                    <Input placeholder="Conso estimée (m)" value={form.conso_estimee} onChange={(e) => setForm({ ...form, conso_estimee: e.target.value })} />
                    <Input placeholder="Rendement (ex: 85%)" value={form.rendement} onChange={(e) => setForm({ ...form, rendement: e.target.value })} />
                    <Input placeholder="Remarques tracé" value={form.remarques_trace} onChange={(e) => setForm({ ...form, remarques_trace: e.target.value })} />
                    <label className="flex min-h-[44px] cursor-pointer items-center justify-center rounded border border-dashed border-gray-400 bg-white px-3 text-xs font-semibold sm:col-span-2">
                      <span>{uploadingTrace ? 'Envoi…' : form.fichier_trace_url ? '✔ Fichier tracé joint' : '📎 Joindre fichier tracé (PDF / image)'}</span>
                      <input type="file" accept="application/pdf,image/*" className="hidden" disabled={uploadingTrace} onChange={handleTraceFile} />
                    </label>
                  </>
                )}

                {form.role_cible === 'matelassage' && (
                  <>
                    <Input placeholder="Tissu (référence)" value={form.tissu_ref} onChange={(e) => setForm({ ...form, tissu_ref: e.target.value })} />
                    <Input placeholder="Fournisseur" value={form.fournisseur} onChange={(e) => setForm({ ...form, fournisseur: e.target.value })} />
                    <Input type="number" step="0.5" placeholder="Laize (cm)" value={form.laize_cm} onChange={(e) => setForm({ ...form, laize_cm: e.target.value })} />
                    <Input type="number" placeholder="Nombre de plis" value={form.nb_plis} onChange={(e) => setForm({ ...form, nb_plis: e.target.value })} />
                    <Input type="number" step="0.1" placeholder="Longueur matelas (m)" value={form.longueur_matelas} onChange={(e) => setForm({ ...form, longueur_matelas: e.target.value })} />
                    <Input placeholder="Lot / Rouleaux" value={form.lot} onChange={(e) => setForm({ ...form, lot: e.target.value })} />
                    {traceurTasks.length > 0 && (
                      <Select value={form.ref_trace_tache_id} onChange={(e) => setForm({ ...form, ref_trace_tache_id: e.target.value })} className="sm:col-span-2">
                        <option value="">Tracé lié (optionnel)</option>
                        {traceurTasks.map((tt) => <option key={tt.id} value={tt.id}>{tt.titre}</option>)}
                      </Select>
                    )}
                  </>
                )}

                {form.role_cible === 'coupe' && (
                  <>
                    <Input placeholder="Tissu" value={form.tissu_ref} onChange={(e) => setForm({ ...form, tissu_ref: e.target.value })} />
                    <Input type="number" step="0.5" placeholder="Laize (cm)" value={form.laize_cm} onChange={(e) => setForm({ ...form, laize_cm: e.target.value })} />
                    <Input type="number" placeholder="Nombre de plis" value={form.nb_plis} onChange={(e) => setForm({ ...form, nb_plis: e.target.value })} />
                    <Input placeholder="Fournisseur" value={form.fournisseur} onChange={(e) => setForm({ ...form, fournisseur: e.target.value })} />
                    <Input placeholder="Tailles (ex: M:40, L:50)" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="sm:col-span-2" />
                  </>
                )}

                {form.role_cible === 'etiquetage' && (
                  <>
                    <Input type="number" placeholder="Nb bundles / tickets" value={form.nb_bundles} onChange={(e) => setForm({ ...form, nb_bundles: e.target.value })} />
                    <Input placeholder="Tailles (ex: M:40, L:50)" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} />
                    <Input placeholder="Consignes étiquette" value={form.consignes_etiquette} onChange={(e) => setForm({ ...form, consignes_etiquette: e.target.value })} className="sm:col-span-2" />
                  </>
                )}

                {(form.role_cible === 'semi_fini' || form.role_cible === 'magasin_expedition') && (
                  <>
                    <Input placeholder="Tailles (ex: M:40, L:50)" value={form.tailles_txt} onChange={(e) => setForm({ ...form, tailles_txt: e.target.value })} className="sm:col-span-2" />
                    <Input placeholder="Consignes de transfert / expédition" value={form.consignes_transfert} onChange={(e) => setForm({ ...form, consignes_transfert: e.target.value })} className="sm:col-span-2" />
                  </>
                )}
              </div>
            )}

            {/* 3. Commande, instructions & photo (repliable) */}
            <button
              type="button" onClick={() => setShowExtra((v) => !v)}
              className="flex min-h-[42px] items-center justify-between rounded bg-surface px-3 text-xs font-semibold text-ink"
            >
              <span>{showExtra ? '▾' : '▸'} Commande, instructions & photo {form.images.length ? `(${form.images.length})` : ''}</span>
              <span className="text-gray-400">optionnel</span>
            </button>

            {showExtra && (
              <div className="flex flex-col gap-2 rounded border border-gray-200 p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Select value={form.commande_id} onChange={(e) => setForm({ ...form, commande_id: e.target.value })}>
                    <option value="">Commande liée…</option>
                    {commandes.map((c) => <option key={c.id} value={c.id}>{c.reference}</option>)}
                  </Select>
                  <Select
                    value={form.ordre_id}
                    onChange={(e) => {
                      const o = ordres.find((x) => x.id === e.target.value);
                      setForm((f) => ({
                        ...f,
                        ordre_id: e.target.value,
                        commande_id: o?.commande_id ?? f.commande_id,
                        modele: o?.modeles?.nom || o?.modeles?.code || f.modele,
                        quantite_prevue: o ? String(o.quantite) : f.quantite_prevue,
                      }));
                    }}
                  >
                    <option value="">Ordre de production…</option>
                    {ordres.map((o) => <option key={o.id} value={o.id}>{o.numero} ({o.quantite} pcs)</option>)}
                  </Select>
                  <Input placeholder="Modèle" value={form.modele} onChange={(e) => setForm({ ...form, modele: e.target.value })} />
                  <Input type="datetime-local" value={form.echeance} onChange={(e) => setForm({ ...form, echeance: e.target.value })} />
                </div>
                <textarea
                  rows={2}
                  placeholder="Instructions pour l'ouvrier…"
                  value={form.instructions}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                  className="rounded border border-gray-300 bg-white p-2.5 text-sm"
                />
                <ImagePicker
                  images={form.images}
                  onChange={(imgs) => setForm((f) => ({ ...f, images: imgs }))}
                  onSelectProductTitle={(title) => setForm((f) => ({ ...f, modele: f.modele || title }))}
                />
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <Btn type="submit" disabled={saveTask.isPending} className="flex-1">
                {saveTask.isPending ? 'Enregistrement…' : form.id ? 'Enregistrer' : 'Ajouter au plan'}
              </Btn>
              <Btn type="button" variant="ghost" onClick={() => saveAsTemplate.mutate(form)} className="text-xs">
                ★ Modèle
              </Btn>
            </div>
          </form>
        </Card>
      )}

      {/* Onglets par rôle */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        <button
          type="button" onClick={() => setRoleTab('all')}
          className={`min-h-[40px] shrink-0 rounded-full border px-3 text-xs font-semibold ${roleTab === 'all' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
        >
          Tous ({tasks.length})
        </button>
        {PRODUCTION_ROLES.map((r) => {
          const cnt = tasks.filter((t) => t.role_cible === r).length;
          return (
            <button
              key={r} type="button" onClick={() => setRoleTab(r)}
              className={`min-h-[40px] shrink-0 rounded-full border px-3 text-xs font-semibold ${roleTab === r ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
            >
              {ROLE_LABELS[r]}{cnt > 0 ? ` (${cnt})` : ''}
            </button>
          );
        })}
      </div>

      {/* Filtre personne (discret) */}
      <Select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} className="!min-h-[42px] text-xs text-gray-600">
        <option value="all">Toute l'équipe</option>
        <option value="unassigned">Non assignées (À prendre)</option>
        {activeUsers.map((u) => (
          <option key={u.id} value={u.id}>{u.full_name} · {ROLE_LABELS[u.role]}</option>
        ))}
      </Select>

      {/* Liste épurée des tâches (clic pour déplier détails & actions) */}
      {isLoading ? (
        <Spinner />
      ) : !filtered.length ? (
        <Empty text="Aucune tâche pour cette date." />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((t, idx) => {
            const open = expandedId === t.id;
            const d = t.tache_details;
            return (
              <div
                key={t.id}
                draggable
                onDragStart={() => setDragId(t.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDrop(t.id)}
                className={`rounded border bg-white transition-colors ${t.statut === 'bloque' || t.statut === 'non_fait' ? 'border-l-4 border-brand' : 'border-gray-200'}`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(open ? null : t.id)}
                  className="flex w-full items-center gap-3 p-3 text-left"
                >
                  {t.task_images?.[0] && (
                    <img src={t.task_images[0].url} alt="" className="h-11 w-11 shrink-0 rounded border object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold text-ink">{t.titre}</span>
                      {t.origine === 'automatique' && <span className="shrink-0 text-[11px] font-bold text-blue-700">⚡</span>}
                      {t.reporte_depuis && <span className="shrink-0 text-[11px] font-bold text-amber-700">↻</span>}
                    </div>
                    <div className="truncate text-xs text-gray-500">
                      {ROLE_LABELS[t.role_cible]} · {t.assigne?.full_name ?? 'À prendre'}
                      {d?.quantite_prevue ? ` · ${d.quantite_prevue} pcs` : ''}
                    </div>
                  </div>
                  <span className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_JOUR_CLASSES[t.statut]}`}>
                    {STATUT_JOUR_LABELS[t.statut]}
                  </span>
                </button>

                {open && (
                  <div className="flex flex-col gap-2.5 border-t border-gray-100 bg-surface/60 px-3 py-3 text-xs">
                    {t.origine_note && <div className="font-medium text-blue-700">⚡ {t.origine_note}</div>}
                    {t.instructions && <div className="text-gray-700">{t.instructions}</div>}
                    {d && (d.tissu_ref || d.laize_cm || d.nb_plis || d.fournisseur) && (
                      <div className="flex flex-wrap gap-2 text-gray-600">
                        {d.tissu_ref && <span>Tissu : <strong>{d.tissu_ref} {d.tissu_couleur}</strong></span>}
                        {d.laize_cm != null && <span>Laize : <strong>{d.laize_cm} cm</strong></span>}
                        {d.nb_plis != null && <span>Plis : <strong>{d.nb_plis}</strong></span>}
                        {d.fournisseur && <span>Fourn. : <strong>{d.fournisseur}</strong></span>}
                      </div>
                    )}
                    {!!t.task_images?.length && (
                      <ImageThumbs images={t.task_images.map((i) => ({ source: i.source, url: i.url, titre: i.titre, produit_url: i.produit_url }))} />
                    )}
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex gap-1">
                        <button type="button" disabled={idx === 0} onClick={() => moveTask(t.id, -1)} className="h-9 w-9 rounded border border-gray-200 bg-white disabled:opacity-30">▲</button>
                        <button type="button" disabled={idx === filtered.length - 1} onClick={() => moveTask(t.id, 1)} className="h-9 w-9 rounded border border-gray-200 bg-white disabled:opacity-30">▼</button>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => { setForm(taskToForm(t)); setShowForm(true); setShowTech(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                          className="min-h-[36px] rounded border border-gray-300 bg-white px-3 font-semibold text-ink"
                        >Modifier</button>
                        <button
                          type="button"
                          onClick={() => { if (confirm('Supprimer cette tâche ?')) deleteTask.mutate(t.id); }}
                          className="min-h-[36px] rounded border border-red-200 bg-white px-3 font-semibold text-brand"
                        >Supprimer</button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
