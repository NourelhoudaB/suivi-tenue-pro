import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useCatalogueProduits } from '../lib/planJour';
import {
  checkRestesAndSplit, computeReclamationStats, matchCatalogueImage,
  useReclamations, useRestesStock, useSousTraitants,
} from '../lib/reclamations';
import {
  ARTICLES_RECLAMATION, COULEURS_RECLAMATION, MOTIF_RECLAMATION_LABELS,
  STATUT_RECLAMATION_CLASSES, STATUT_RECLAMATION_LABELS,
} from '../lib/constants';
import type { MotifReclamation, Reclamation, StatutReclamation } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { ImageLightbox, uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

interface DraftLine {
  article: string;
  couleur: string;
  quantite: number | null; // null = à confirmer
  motif: MotifReclamation;
}

export default function Reclamations() {
  const { hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const isManager = hasAnyRole(['admin', 'responsable']);
  const canCreate = hasAnyRole(['admin', 'responsable', 'etiquetage', 'commercial', 'magasin_expedition']);
  const canFollowUp = hasAnyRole(['admin', 'responsable', 'etiquetage']);
  const canManageRestes = hasAnyRole(['admin', 'responsable', 'magasin_expedition', 'etiquetage']);

  const [tab, setTab] = useState<'list' | 'analyse' | 'restes' | 'st'>('list');
  const [showNew, setShowNew] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [analyseStId, setAnalyseStId] = useState('all');

  // Formulaire 3 taps : Nouvelle réclamation
  const [stId, setStId] = useState('');
  const [clientTxt, setClientTxt] = useState('');
  const [remarque, setRemarque] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [uploading, setUploading] = useState(false);

  // Builder de ligne
  const [article, setArticle] = useState('Patte');
  const [couleur, setCouleur] = useState('Bleu marine');
  const [customCouleur, setCustomCouleur] = useState('');
  const [qte, setQte] = useState(4);
  const [aConfirmer, setAConfirmer] = useState(false);
  const [motif, setMotif] = useState<MotifReclamation>('manquant');
  const [lines, setLines] = useState<DraftLine[]>([]);

  // Sous-traitant form
  const [stNom, setStNom] = useState('');
  const [stTel, setStTel] = useState('');
  const [editStId, setEditStId] = useState<string | null>(null);
  const [editStNom, setEditStNom] = useState('');
  const [editStTel, setEditStTel] = useState('');

  // Édition rapide d'une réclamation existante
  const [editRecId, setEditRecId] = useState<string | null>(null);
  const [editRecSt, setEditRecSt] = useState('');
  const [editRecClient, setEditRecClient] = useState('');
  const [editRecRem, setEditRecRem] = useState('');
  const [newLineRecId, setNewLineRecId] = useState<string | null>(null);
  const [newLineArt, setNewLineArt] = useState('Patte');
  const [newLineCoul, setNewLineCoul] = useState('Noir');
  const [newLineQte, setNewLineQte] = useState('1');

  // Reste form
  const [rArt, setRArt] = useState('');
  const [rCoul, setRCoul] = useState('');
  const [rQte, setRQte] = useState('10');
  const [rEmp, setREmp] = useState('');

  const { data: reclamations = [], isLoading } = useReclamations();
  const { data: sousTraitants = [] } = useSousTraitants();
  const { data: restes = [] } = useRestesStock();
  const { data: catalogue = [] } = useCatalogueProduits('');

  const matchedProduct = useMemo(
    () => matchCatalogueImage(article, catalogue),
    [article, catalogue],
  );

  const analyseList = useMemo(
    () => (analyseStId === 'all' ? reclamations : reclamations.filter((r) => r.sous_traitant_id === analyseStId)),
    [reclamations, analyseStId],
  );
  const stats = useMemo(() => computeReclamationStats(analyseList), [analyseList]);

  function addDraftLine() {
    const finalColor = couleur === '__other__' ? customCouleur.trim() : couleur;
    if (!article.trim()) return toast('Choisissez un article', 'err');
    setLines((prev) => [
      ...prev,
      { article: article.trim(), couleur: finalColor || 'Standard', quantite: aConfirmer ? null : Math.max(1, qte), motif },
    ]);
    setAConfirmer(false);
    setCustomCouleur('');
  }

  async function handleNotePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToTaskImages(file, 'reclamations');
      setPhotoUrl(url);
      toast('Photo de la note ajoutée', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur photo', 'err');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  const createRec = useMutation({
    mutationFn: async () => {
      if (!stId) throw new Error('Choisissez un sous-traitant');
      if (!lines.length) throw new Error('Ajoutez au moins une ligne manquante');

      const catImg = matchCatalogueImage(lines[0].article, catalogue)?.image_url ?? null;
      const { data: rec, error } = await supabase
        .from('reclamations')
        .insert({
          sous_traitant_id: stId,
          client: clientTxt.trim(),
          remarque: remarque.trim(),
          photo_url: photoUrl || null,
          catalogue_image_url: catImg,
        })
        .select('id')
        .single();
      if (error) throw error;

      const { error: lErr } = await supabase.from('reclamation_lignes').insert(
        lines.map((l) => ({
          reclamation_id: rec.id,
          article: l.article,
          couleur: l.couleur,
          quantite_manquante: l.quantite,
          motif: l.motif,
        })),
      );
      if (lErr) throw lErr;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reclamations'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast('Réclamation signalée au responsable ✔', 'ok');
      setShowNew(false);
      setLines([]);
      setClientTxt('');
      setRemarque('');
      setPhotoUrl('');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const validateRec = useMutation({
    mutationFn: async (recId: string) => {
      const { data, error } = await supabase.rpc('valider_reclamation', { p_reclamation_id: recId });
      if (error) throw error;
      return data as { taches_magasin: number; taches_coupe: number };
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['reclamations'] });
      qc.invalidateQueries({ queryKey: ['restes_stock'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(`Validée : ${res.taches_magasin} tâche(s) Magasin, ${res.taches_coupe} tâche(s) Coupe`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateStatut = useMutation({
    mutationFn: async ({ id, statut }: { id: string; statut: StatutReclamation }) => {
      const { error } = await supabase.from('reclamations').update({ statut }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['reclamations'] });
      toast(`Statut : ${STATUT_RECLAMATION_LABELS[vars.statut]}`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const addSousTraitant = useMutation({
    mutationFn: async () => {
      if (!stNom.trim()) throw new Error('Nom requis');
      const { error } = await supabase.from('sous_traitants').insert({ nom: stNom.trim(), telephone: stTel.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sous_traitants'] });
      setStNom('');
      setStTel('');
      toast('Sous-traitant ajouté', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateSousTraitant = useMutation({
    mutationFn: async ({ id, nom, telephone }: { id: string; nom: string; telephone: string }) => {
      if (!nom.trim()) throw new Error('Nom requis');
      const { error } = await supabase.from('sous_traitants').update({ nom: nom.trim(), telephone: telephone.trim() }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sous_traitants'] });
      qc.invalidateQueries({ queryKey: ['reclamations'] });
      setEditStId(null);
      toast('Sous-traitant modifié ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateRecHeader = useMutation({
    mutationFn: async ({ id, sous_traitant_id, client, remarque: rem }: { id: string; sous_traitant_id: string; client: string; remarque: string }) => {
      const { error } = await supabase.from('reclamations').update({ sous_traitant_id, client: client.trim(), remarque: rem.trim() }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reclamations'] });
      setEditRecId(null);
      toast('Réclamation modifiée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteRec = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('reclamations').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reclamations'] });
      toast('Réclamation supprimée', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateLigneQte = useMutation({
    mutationFn: async ({ id, quantite_manquante }: { id: string; quantite_manquante: number | null }) => {
      const { error } = await supabase.from('reclamation_lignes').update({ quantite_manquante }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reclamations'] }),
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteLigne = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('reclamation_lignes').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reclamations'] });
      toast('Ligne supprimée', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const addLigneToRec = useMutation({
    mutationFn: async ({ recId, art, coul, q }: { recId: string; art: string; coul: string; q: string }) => {
      if (!art.trim()) throw new Error('Article requis');
      const num = q.trim() === '' ? null : Math.max(0, parseInt(q, 10) || 0);
      const { error } = await supabase.from('reclamation_lignes').insert({
        reclamation_id: recId,
        article: art.trim(),
        couleur: coul.trim() || 'Standard',
        quantite_manquante: num,
        motif: 'manquant',
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reclamations'] });
      setNewLineRecId(null);
      toast('Ligne ajoutée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const addReste = useMutation({
    mutationFn: async () => {
      if (!rArt.trim()) throw new Error('Article requis');
      const { error } = await supabase.from('restes_stock').insert({
        article: rArt.trim(),
        couleur: rCoul.trim(),
        quantite: Math.max(0, parseInt(rQte, 10) || 0),
        emplacement: rEmp.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['restes_stock'] });
      setRArt('');
      setRCoul('');
      setRQte('10');
      setREmp('');
      toast('Reste ajouté au stock', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const patchResteQte = useMutation({
    mutationFn: async ({ id, quantite }: { id: string; quantite: number }) => {
      const { error } = await supabase.from('restes_stock').update({ quantite: Math.max(0, quantite) }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['restes_stock'] }),
  });

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          canCreate && tab === 'list' && (
            <Btn onClick={() => setShowNew((v) => !v)}>{showNew ? 'Fermer' : '+ Réclamation'}</Btn>
          )
        }
      >
        Réclamations
      </PageTitle>

      {/* Onglets simples */}
      <div className="flex gap-1 rounded bg-surface p-1">
        {([
          ['list', `Suivi (${reclamations.length})`],
          ['analyse', 'Analyse'],
          ['restes', `Restes (${restes.length})`],
          ...(isManager ? [['st', 'Sous-traitants'] as const] : []),
        ] as const).map(([k, lbl]) => (
          <button
            key={k} type="button" onClick={() => setTab(k)}
            className={`min-h-[40px] flex-1 rounded text-xs font-semibold ${tab === k ? 'bg-white text-brand shadow-sm' : 'text-gray-600'}`}
          >{lbl}</button>
        ))}
      </div>

      {/* ONGLET 1 : LISTE + FORMULAIRE 3 TAPS */}
      {tab === 'list' && (
        <>
          {showNew && (
            <Card className="flex flex-col gap-3 border-2 border-brand">
              <h2 className="font-serif text-lg font-bold">Nouvelle réclamation</h2>

              {/* Tap 1 : Sous-traitant + Client */}
              <div className="grid gap-2 sm:grid-cols-2">
                <Select value={stId} onChange={(e) => setStId(e.target.value)} required>
                  <option value="">Choisir le sous-traitant *</option>
                  {sousTraitants.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
                </Select>
                <Input placeholder="Client / réf (ex: 60 reçus / 60 restance)" value={clientTxt} onChange={(e) => setClientTxt(e.target.value)} />
              </div>

              {/* Tap 2 : Ajouter des lignes avec chips + stepper */}
              <div className="flex flex-col gap-2 rounded border border-gray-200 bg-surface p-3">
                <div className="flex flex-wrap gap-1.5">
                  {ARTICLES_RECLAMATION.map((a) => (
                    <button
                      key={a} type="button" onClick={() => setArticle(a)}
                      className={`rounded-full border px-3 py-1 text-xs font-semibold ${article === a ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white text-ink'}`}
                    >{a}</button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <Input placeholder="Article (ex: Patte, Poche…)" value={article} onChange={(e) => setArticle(e.target.value)} className="flex-1" />
                  {matchedProduct?.image_url && (
                    <img src={matchedProduct.image_url} alt={matchedProduct.titre} className="h-12 w-12 rounded border object-cover" title={`Catalogue : ${matchedProduct.titre}`} />
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {COULEURS_RECLAMATION.map((c) => (
                    <button
                      key={c} type="button" onClick={() => setCouleur(c)}
                      className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${couleur === c ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink'}`}
                    >{c}</button>
                  ))}
                  <button
                    type="button" onClick={() => setCouleur('__other__')}
                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${couleur === '__other__' ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink'}`}
                  >Autre</button>
                </div>
                {couleur === '__other__' && (
                  <Input placeholder="Autre couleur…" value={customCouleur} onChange={(e) => setCustomCouleur(e.target.value)} />
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={aConfirmer || qte <= 1} onClick={() => setQte((v) => Math.max(1, v - 1))} className="h-11 w-11 rounded border-2 border-brand text-xl font-bold text-brand disabled:opacity-30">−</button>
                    <span className="w-12 text-center text-xl font-bold">{aConfirmer ? '?' : qte}</span>
                    <button type="button" disabled={aConfirmer} onClick={() => setQte((v) => v + 1)} className="h-11 w-11 rounded border-2 border-brand text-xl font-bold text-brand disabled:opacity-30">+</button>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-600">
                    <input type="checkbox" checked={aConfirmer} onChange={(e) => setAConfirmer(e.target.checked)} className="h-4 w-4 accent-red-600" />
                    À confirmer
                  </label>
                  <Select value={motif} onChange={(e) => setMotif(e.target.value as MotifReclamation)} className="!min-h-[42px] text-xs">
                    {(Object.keys(MOTIF_RECLAMATION_LABELS) as MotifReclamation[]).map((m) => (
                      <option key={m} value={m}>{MOTIF_RECLAMATION_LABELS[m]}</option>
                    ))}
                  </Select>
                </div>

                <Btn type="button" variant="ghost" onClick={addDraftLine} className="text-xs">
                  + Ajouter cette ligne
                </Btn>

                {lines.length > 0 && (
                  <div className="flex flex-col gap-1 pt-1">
                    {lines.map((l, idx) => (
                      <div key={idx} className="flex items-center justify-between rounded bg-white px-2.5 py-1.5 text-xs">
                        <span><strong>{l.article}</strong> · {l.couleur} — <strong>{l.quantite ?? 'À confirmer'}</strong></span>
                        <button type="button" onClick={() => setLines((p) => p.filter((_, i) => i !== idx))} className="font-bold text-brand">✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Tap 3 : Photo note papier + Remarque + Valider */}
              <div className="flex flex-wrap gap-2">
                <Input placeholder="Remarque (optionnel)" value={remarque} onChange={(e) => setRemarque(e.target.value)} className="min-w-0 flex-1" />
                <label className="flex min-h-[48px] cursor-pointer items-center rounded border border-dashed border-gray-400 px-3 text-xs font-semibold">
                  <span>{uploading ? 'Envoi…' : photoUrl ? '✔ Note jointe' : '📷 Photo note'}</span>
                  <input type="file" accept="image/*" capture="environment" className="hidden" disabled={uploading} onChange={handleNotePhoto} />
                </label>
              </div>

              <Btn disabled={createRec.isPending} onClick={() => createRec.mutate()} block>
                {createRec.isPending ? 'Envoi…' : `Signaler au responsable (${lines.length} ligne${lines.length > 1 ? 's' : ''})`}
              </Btn>
            </Card>
          )}

          {isLoading ? (
            <Spinner />
          ) : !reclamations.length ? (
            <Empty text="Aucune réclamation enregistrée." />
          ) : (
            <div className="flex flex-col gap-2">
              {reclamations.map((rec: Reclamation) => {
                const open = expandedId === rec.id;
                const plan = checkRestesAndSplit(rec.numero, rec.reclamation_lignes ?? [], restes);
                return (
                  <div key={rec.id} className={`rounded border bg-white ${rec.statut === 'signalee' ? 'border-l-4 border-brand' : 'border-gray-200'}`}>
                    <button
                      type="button"
                      onClick={() => setExpandedId(open ? null : rec.id)}
                      className="flex w-full items-center gap-3 p-3 text-left"
                    >
                      {(rec.photo_url || rec.catalogue_image_url) && (
                        <img src={rec.photo_url || rec.catalogue_image_url!} alt="" className="h-11 w-11 shrink-0 rounded border object-cover" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-ink">
                          #{rec.numero} · {rec.sous_traitants?.nom ?? 'Sous-traitant'}
                        </div>
                        <div className="truncate text-xs text-gray-500">
                          {rec.client || 'Sans réf.'} · {(rec.reclamation_lignes ?? []).length} ligne(s)
                        </div>
                      </div>
                      <span className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_RECLAMATION_CLASSES[rec.statut]}`}>
                        {STATUT_RECLAMATION_LABELS[rec.statut]}
                      </span>
                    </button>

                    {open && (
                      <div className="flex flex-col gap-2.5 border-t border-gray-100 bg-surface/60 px-3 py-3 text-xs">
                        {/* Édition en-tête réclamation */}
                        {editRecId === rec.id ? (
                          <div className="grid gap-2 rounded border border-gray-200 bg-white p-2.5 sm:grid-cols-2">
                            <Select value={editRecSt} onChange={(e) => setEditRecSt(e.target.value)} className="!min-h-[40px] text-xs">
                              {sousTraitants.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
                            </Select>
                            <Input value={editRecClient} onChange={(e) => setEditRecClient(e.target.value)} placeholder="Client / réf" className="!min-h-[40px] text-xs" />
                            <Input value={editRecRem} onChange={(e) => setEditRecRem(e.target.value)} placeholder="Remarque" className="!min-h-[40px] text-xs sm:col-span-2" />
                            <div className="flex gap-2 sm:col-span-2">
                              <Btn variant="ghost" onClick={() => setEditRecId(null)} className="!min-h-[38px] flex-1 text-xs">Annuler</Btn>
                              <Btn
                                disabled={updateRecHeader.isPending}
                                onClick={() => updateRecHeader.mutate({ id: rec.id, sous_traitant_id: editRecSt, client: editRecClient, remarque: editRecRem })}
                                className="!min-h-[38px] flex-1 text-xs"
                              >Enregistrer</Btn>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-gray-700">{rec.remarque || 'Aucune remarque'}</p>
                            {canFollowUp && (
                              <div className="flex shrink-0 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => { setEditRecId(rec.id); setEditRecSt(rec.sous_traitant_id); setEditRecClient(rec.client); setEditRecRem(rec.remarque); }}
                                  className="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] font-semibold text-ink hover:border-brand"
                                >✎ Modifier</button>
                                {isManager && (
                                  <button
                                    type="button"
                                    onClick={() => { if (confirm(`Supprimer la réclamation #${rec.numero} ?`)) deleteRec.mutate(rec.id); }}
                                    className="rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-semibold text-brand"
                                  >🗑</button>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="flex flex-col gap-1.5">
                          {(rec.reclamation_lignes ?? []).map((ln) => {
                            const lp = plan.lines.find((x) => x.ligneId === ln.id);
                            const editable = canFollowUp && rec.statut !== 'cloturee';
                            return (
                              <div key={ln.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2.5 py-2">
                                <div className="flex items-center gap-2">
                                  <span><strong>{ln.article}</strong> · {ln.couleur}</span>
                                  {editable ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => updateLigneQte.mutate({ id: ln.id, quantite_manquante: Math.max(0, (ln.quantite_manquante ?? 1) - 1) })}
                                        className="h-7 w-7 rounded border border-gray-300 font-bold"
                                      >−</button>
                                      <input
                                        type="number"
                                        min={0}
                                        placeholder="?"
                                        defaultValue={ln.quantite_manquante ?? ''}
                                        key={`${ln.id}-${ln.quantite_manquante ?? 'null'}`}
                                        onBlur={(e) => {
                                          const v = e.target.value.trim();
                                          const next = v === '' ? null : Math.max(0, parseInt(v, 10) || 0);
                                          if (next !== ln.quantite_manquante) updateLigneQte.mutate({ id: ln.id, quantite_manquante: next });
                                        }}
                                        className="h-7 w-14 rounded border border-gray-300 text-center text-xs font-bold text-brand"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => updateLigneQte.mutate({ id: ln.id, quantite_manquante: (ln.quantite_manquante ?? 0) + 1 })}
                                        className="h-7 w-7 rounded border border-gray-300 font-bold"
                                      >+</button>
                                      <button
                                        type="button"
                                        onClick={() => deleteLigne.mutate(ln.id)}
                                        className="ml-1 px-1 text-gray-400 hover:text-brand"
                                        aria-label="Supprimer ligne"
                                      >✕</button>
                                    </div>
                                  ) : (
                                    <span className="font-bold text-brand">
                                      {ln.quantite_manquante != null ? `× ${ln.quantite_manquante}` : 'Qté à confirmer'}
                                    </span>
                                  )}
                                </div>
                                {rec.statut === 'signalee' && lp && (
                                  <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${lp.coverage === 'suffisant' ? 'bg-green-100 text-green-800' : lp.coverage === 'partiel' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}`}>
                                    Disponible en reste : {lp.disponibleEnReste} pcs
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Ajouter un article / une ligne (tant que la réclamation n'est pas clôturée) */}
                        {canFollowUp && rec.statut !== 'cloturee' && (
                          newLineRecId === rec.id ? (
                            <div className="flex flex-col gap-2 rounded border border-gray-200 bg-white p-2.5">
                              <div className="flex flex-wrap gap-1">
                                {ARTICLES_RECLAMATION.map((a) => (
                                  <button
                                    key={a} type="button" onClick={() => setNewLineArt(a)}
                                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${newLineArt === a ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-surface text-ink'}`}
                                  >{a}</button>
                                ))}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {COULEURS_RECLAMATION.map((c) => (
                                  <button
                                    key={c} type="button" onClick={() => setNewLineCoul(c)}
                                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${newLineCoul === c ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink'}`}
                                  >{c}</button>
                                ))}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Input value={newLineArt} onChange={(e) => setNewLineArt(e.target.value)} placeholder="Article (ex: Veste, Poche…)" className="!min-h-[38px] flex-1 text-xs" />
                                <Input value={newLineCoul} onChange={(e) => setNewLineCoul(e.target.value)} placeholder="Couleur" className="!min-h-[38px] w-28 text-xs" />
                                <Input type="number" min={0} value={newLineQte} onChange={(e) => setNewLineQte(e.target.value)} placeholder="Qté" className="!min-h-[38px] w-16 text-xs" />
                                <button type="button" onClick={() => addLigneToRec.mutate({ recId: rec.id, art: newLineArt, coul: newLineCoul, q: newLineQte })} className="min-h-[38px] rounded bg-brand px-3 text-xs font-semibold text-white">Ajouter</button>
                                <button type="button" onClick={() => setNewLineRecId(null)} className="min-h-[38px] rounded border px-2.5 text-xs">✕</button>
                              </div>
                            </div>
                          ) : (
                            <button type="button" onClick={() => setNewLineRecId(rec.id)} className="w-fit rounded border border-brand bg-white px-3 py-1.5 text-xs font-semibold text-brand hover:bg-red-50">
                              + Ajouter un article
                            </button>
                          )
                        )}

                        {rec.photo_url && (
                          <button type="button" onClick={() => setZoomUrl(rec.photo_url!)} className="w-fit text-xs font-semibold text-brand underline">
                            📷 Voir la photo de la note
                          </button>
                        )}

                        {/* Actions selon rôle et statut */}
                        <div className="flex flex-wrap gap-2 pt-1">
                          {rec.statut === 'signalee' && isManager && (
                            <Btn variant="green" disabled={validateRec.isPending} onClick={() => validateRec.mutate(rec.id)} className="flex-1 text-xs">
                              {validateRec.isPending ? 'Validation…' : '✔ Valider (vérifier restes & lancer)'}
                            </Btn>
                          )}
                          {(rec.statut === 'prete' || rec.statut === 'validee') && canFollowUp && (
                            <Btn onClick={() => updateStatut.mutate({ id: rec.id, statut: 'envoyee' })} className="flex-1 text-xs">
                              📦 Envoyée au sous-traitant
                            </Btn>
                          )}
                          {rec.statut === 'envoyee' && canFollowUp && (
                            <Btn variant="green" onClick={() => updateStatut.mutate({ id: rec.id, statut: 'cloturee' })} className="flex-1 text-xs">
                              ✔ Clôturer
                            </Btn>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ONGLET 2 : ANALYSE RECHARTS */}
      {tab === 'analyse' && (
        <div className="flex flex-col gap-3">
          <Select value={analyseStId} onChange={(e) => setAnalyseStId(e.target.value)} className="!min-h-[42px] text-xs">
            <option value="all">Tous les sous-traitants</option>
            {sousTraitants.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
          </Select>

          <Card>
            <h2 className="mb-2 font-serif text-base font-bold">Articles & couleurs les plus manquants (pièces)</h2>
            {!stats.topManquants.length ? (
              <Empty text="Pas encore de données d'analyse." />
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.topManquants} layout="vertical" margin={{ left: 10, right: 16 }}>
                    <XAxis type="number" allowDecimals={false} />
                    <YAxis type="category" dataKey="label" width={120} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="pieces" fill="#C8102E" radius={[0, 4, 4, 0]} name="Pièces manquantes" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 3 : STOCK RESTES */}
      {tab === 'restes' && (
        <div className="flex flex-col gap-3">
          {canManageRestes && (
            <Card className="grid gap-2 sm:grid-cols-2">
              <Input placeholder="Article (ex: Patte)" value={rArt} onChange={(e) => setRArt(e.target.value)} />
              <Input placeholder="Couleur (ex: Bleu marine)" value={rCoul} onChange={(e) => setRCoul(e.target.value)} />
              <Input type="number" min={0} placeholder="Quantité" value={rQte} onChange={(e) => setRQte(e.target.value)} />
              <Input placeholder="Emplacement (optionnel)" value={rEmp} onChange={(e) => setREmp(e.target.value)} />
              <Btn onClick={() => addReste.mutate()} disabled={addReste.isPending} className="sm:col-span-2">+ Ajouter au stock Restes</Btn>
            </Card>
          )}
          {!restes.length ? (
            <Empty text="Aucun reste en stock." />
          ) : (
            restes.map((r) => (
              <Card key={r.id} className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{r.article} · {r.couleur || '—'}</div>
                  {r.emplacement && <div className="text-xs text-gray-500">{r.emplacement}</div>}
                </div>
                <div className="flex items-center gap-2">
                  {canManageRestes && (
                    <button type="button" onClick={() => patchResteQte.mutate({ id: r.id, quantite: r.quantite - 1 })} className="h-9 w-9 rounded border font-bold">−</button>
                  )}
                  <span className="min-w-[40px] text-center font-bold">{r.quantite}</span>
                  {canManageRestes && (
                    <button type="button" onClick={() => patchResteQte.mutate({ id: r.id, quantite: r.quantite + 1 })} className="h-9 w-9 rounded border font-bold">+</button>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* ONGLET 4 : SOUS-TRAITANTS (ADMIN / RESPONSABLE) */}
      {tab === 'st' && isManager && (
        <div className="flex flex-col gap-3">
          <Card className="grid gap-2 sm:grid-cols-2">
            <Input placeholder="Nom du sous-traitant *" value={stNom} onChange={(e) => setStNom(e.target.value)} />
            <Input placeholder="Téléphone" value={stTel} onChange={(e) => setStTel(e.target.value)} />
            <Btn onClick={() => addSousTraitant.mutate()} disabled={addSousTraitant.isPending} className="sm:col-span-2">+ Ajouter un sous-traitant</Btn>
          </Card>
          {sousTraitants.map((s) => (
            <Card key={s.id} className="flex flex-col gap-2">
              {editStId === s.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={editStNom} onChange={(e) => setEditStNom(e.target.value)} className="!min-h-[40px] flex-1 text-sm" />
                  <Input value={editStTel} onChange={(e) => setEditStTel(e.target.value)} placeholder="Téléphone" className="!min-h-[40px] w-36 text-sm" />
                  <Btn onClick={() => updateSousTraitant.mutate({ id: s.id, nom: editStNom, telephone: editStTel })} className="!min-h-[40px] text-xs">OK</Btn>
                  <Btn variant="ghost" onClick={() => setEditStId(null)} className="!min-h-[40px] text-xs">✕</Btn>
                </div>
              ) : (
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold">{s.nom}</div>
                    {s.telephone && <div className="text-xs text-gray-500">{s.telephone}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() => { setEditStId(s.id); setEditStNom(s.nom); setEditStTel(s.telephone); }}
                    className="rounded border border-gray-300 px-2.5 py-1.5 text-xs font-semibold text-ink hover:border-brand"
                  >✎ Renommer</button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {zoomUrl && <ImageLightbox url={zoomUrl} titre="Photo réclamation" onClose={() => setZoomUrl(null)} />}
    </div>
  );
}
