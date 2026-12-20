import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { mergeTaskAndCommandeImages, todayDateStr, useCommandeImages, useTachesHistorique, useTachesJour } from '../lib/planJour';
import { formatTaskDuration } from '../lib/format';
import { STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import type { TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn, type FicheHeaderData } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

function FicheTraceurCard({
  task,
  userId,
  isTraceur,
  refTraces,
  cmdImages,
}: {
  task: TacheJour;
  userId: string;
  isTraceur: boolean;
  refTraces: TacheJour[];
  cmdImages?: TaskImage[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const ofNumero = ex.of_numero || task.ordres_production?.numero || '';

  const [header, setHeader] = useState<FicheHeaderData>({
    client: ex.client_nom || task.commandes?.clients?.nom || '',
    telephone: ex.client_tel || '',
    nt_ref: ex.nt_ref || '',
    modele: task.modele || task.titre,
    date_entree: ex.date_entree || task.date,
    date_sortie: ex.date_sortie || '',
    rque: ex.remarques_trace || ex.rque || '',
    type_marquage: ex.type_marquage || '',
    date_max: ex.date_max || '',
  });
  const [tissuRef, setTissuRef] = useState(d?.tissu_ref ?? '');
  const [tissuCouleur, setTissuCouleur] = useState(d?.tissu_couleur ?? '');
  const [tissuDispo, setTissuDispo] = useState(d?.tissu_dispo_m != null ? String(d.tissu_dispo_m) : '');
  const [laize, setLaize] = useState(d?.laize_cm != null ? String(d.laize_cm) : '');
  const [conso, setConso] = useState(ex.conso_estimee ?? '');
  const [rendement, setRendement] = useState(ex.rendement ?? '');
  const [longueurTrace, setLongueurTrace] = useState(ex.longueur_trace_m ?? '');
  const [plisTrace, setPlisTrace] = useState(ex.nb_plis_trace ?? (d?.nb_plis != null ? String(d.nb_plis) : ''));
  const [besoinM, setBesoinM] = useState(ex.besoin_tissu_m ?? '');
  const [besoinNote, setBesoinNote] = useState(ex.besoin_tissu_note ?? '');
  const [nbEmplacements, setNbEmplacements] = useState(ex.nb_emplacements_perso ?? '');
  const [addingTrace, setAddingTrace] = useState(false);
  const [fichierUrl, setFichierUrl] = useState(ex.fichier_trace_url ?? '');
  const [fichierNom, setFichierNom] = useState(ex.fichier_trace_nom ?? '');
  const [estReference, setEstReference] = useState(ex.est_reference === '1');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const isDone = task.statut === 'termine';
  const traceurReadOnly = isDone || !isTraceur;

  function applyReference(refTask: TacheJour) {
    const rd = refTask.tache_details;
    const rex = rd?.extras ?? {};
    setHeader((h) => ({
      ...h,
      nt_ref: rex.nt_ref || h.nt_ref,
      rque: rex.remarques_trace || rex.rque || h.rque,
    }));
    if (rd?.tissu_ref) setTissuRef(rd.tissu_ref);
    if (rd?.laize_cm != null) setLaize(String(rd.laize_cm));
    if (rex.conso_estimee) setConso(rex.conso_estimee);
    if (rex.rendement) setRendement(rex.rendement);
    if (rex.fichier_trace_url) {
      setFichierUrl(rex.fichier_trace_url);
      setFichierNom(rex.fichier_trace_nom || '');
    }
    toast(`Tracé de référence « ${rex.nt_ref || refTask.titre} » appliqué ✔`, 'ok');
  }

  const computedBesoin = (() => {
    const l = parseFloat(longueurTrace.replace(',', '.'));
    const p = parseInt(plisTrace, 10);
    if (!isNaN(l) && l > 0 && !isNaN(p) && p > 0) return (l * p).toFixed(2);
    return besoinM;
  })();

  async function addExtraTrace() {
    setAddingTrace(true);
    try {
      const nextNum = (parseInt(ex.trace_numero || '1', 10) || 1) + 1;
      const baseTitre = task.titre.replace(/\s*\(Tracé #\d+\)$/i, '');
      const { data: newT, error: tErr } = await supabase
        .from('taches_jour')
        .insert({
          date: task.date,
          role_cible: 'traceur',
          assigne_a: userId || null,
          commande_id: task.commande_id,
          ordre_id: task.ordre_id,
          modele: task.modele,
          titre: `${baseTitre} (Tracé #${nextNum})`,
          instructions: task.instructions,
          priorite: task.priorite,
          statut: 'a_faire',
          origine: 'manuelle',
          type_travail: task.type_travail ?? 'fabrication',
        })
        .select('id')
        .single();
      if (tErr) throw tErr;
      if (newT?.id) {
        const { error: detErr } = await supabase.from('tache_details').insert({
          tache_id: newT.id,
          tissu_ref: tissuRef.trim(),
          tissu_couleur: tissuCouleur.trim(),
          laize_cm: laize !== '' ? Number(laize) : null,
          tailles: d?.tailles ?? [],
          quantite_prevue: d?.quantite_prevue ?? 0,
          extras: {
            client_nom: header.client,
            client_tel: header.telephone,
            commande_ref: commandeRef,
            of_numero: ofNumero,
            type_marquage: header.type_marquage,
            emplacements: ex.emplacements ?? '',
            date_max: header.date_max,
            trace_numero: String(nextNum),
          },
        });
        if (detErr) throw detErr;
      }
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, `Traceur : tracé supplémentaire #${nextNum} ajouté`);
      toast(`Tracé supplémentaire #${nextNum} ajouté ✔`, 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur ajout tracé', 'err');
    } finally {
      setAddingTrace(false);
    }
  }

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const finalBesoin = (besoinM.trim() || computedBesoin || conso).trim();
      const nextExtras: Record<string, string> = {
        ...ex,
        client_nom: header.client,
        client_tel: header.telephone,
        nt_ref: header.nt_ref,
        date_entree: header.date_entree,
        date_sortie: nextStatut === 'termine' ? (header.date_sortie || todayDateStr()) : header.date_sortie,
        ...(isTraceur
          ? {
              rque: header.rque,
              remarques_trace: header.rque,
              conso_estimee: conso || finalBesoin,
              rendement,
              longueur_trace_m: longueurTrace.trim(),
              nb_plis_trace: plisTrace.trim(),
              besoin_tissu_m: finalBesoin,
              besoin_tissu_note: besoinNote.trim(),
              nb_emplacements_perso: nbEmplacements.trim(),
              ...((conso !== (ex.conso_estimee ?? '') ||
                rendement !== (ex.rendement ?? '') ||
                finalBesoin !== (ex.besoin_tissu_m ?? '') ||
                nbEmplacements.trim() !== (ex.nb_emplacements_perso ?? '') ||
                !ex.tech_details_by_role)
                ? { tech_details_by_role: 'Traceur' }
                : {}),
              fichier_trace_url: fichierUrl,
              fichier_trace_nom: fichierNom,
              est_reference: estReference ? '1' : '',
            }
          : {}),
      };
      if (navigator.onLine) {
        const { error } = await supabase.from('tache_details').upsert({
          tache_id: task.id,
          tissu_ref: tissuRef.trim(),
          tissu_couleur: tissuCouleur.trim(),
          tissu_dispo_m: tissuDispo !== '' ? Number(tissuDispo) : null,
          laize_cm: laize !== '' ? Number(laize) : null,
          nb_plis: plisTrace !== '' ? parseInt(plisTrace, 10) || null : (d?.nb_plis ?? null),
          quantite_prevue: d?.quantite_prevue ?? 0,
          tailles: d?.tailles ?? [],
          extras: nextExtras,
        }, { onConflict: 'tache_id' });
        if (error) throw error;
      }

      if (nextStatut) {
        const patch: Record<string, unknown> = { statut: nextStatut };
        if (!task.assigne_a) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);
        if (navigator.onLine && ex.reassort_stock === '1' && ex.commande_ligne_id && nextStatut === 'en_cours') {
          await supabase.from('commande_lignes').update({ statut_ligne: 'reassort_en_cours' }).eq('id', ex.commande_ligne_id);
        }
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(
        task.commande_id,
        task.id,
        nextStatut === 'termine'
          ? `Traceur : tracé terminé → Matelassage${finalBesoin ? ` (${finalBesoin} m)` : ''}`
          : nextStatut === 'en_cours'
            ? 'Traceur : tracé démarré'
            : `Traceur : fiche mise à jour${finalBesoin ? ` (besoin ${finalBesoin} m)` : ''}`,
      );
      toast(
        nextStatut === 'termine'
          ? 'Tracé terminé → Fiche Matelassage créée automatiquement ✔'
          : nextStatut === 'en_cours'
            ? 'Tracé démarré ▶'
            : 'Fiche Traceur enregistrée',
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleTraceUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToTaskImages(file, 'traces');
      setFichierUrl(url);
      setFichierNom(file.name);
      toast(`Fichier de tracé ${file.name} joint ✔`, 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload', 'err');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  return (
    <Card id={`fiche-${task.id}`} className="fiche-card flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            {ex.reassort_stock === '1' && (
              <span className="rounded bg-red-100 px-2 py-0.5 font-bold text-brand">🔄 Réassort stock</span>
            )}
            {commandeRef && <span className="rounded bg-surface px-2 py-0.5 text-ink">Cmd : {commandeRef}</span>}
            {ofNumero && <span className="rounded bg-surface px-2 py-0.5 text-brand">OF : {ofNumero}</span>}
            {estReference && <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-800">★ Référence</span>}
            {task.started_at && (
              <span className="rounded bg-surface px-2 py-0.5 text-gray-600">
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
            )}
            {task.origine === 'automatique' && task.origine_note && (
              <span className="text-blue-700">⚡ {task.origine_note}</span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <PrintFicheBtn cardId={`fiche-${task.id}`} />
          <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${STATUT_JOUR_CLASSES[task.statut]}`}>
            {STATUT_JOUR_LABELS[task.statut]}
          </span>
        </div>
      </div>

      <LastUpdateBadge
        at={task.last_update_at}
        by={task.last_update_by}
        role={task.last_update_role}
        summary={task.last_update_summary}
        fallbackAt={task.updated_at}
      />

      <HighlightedNotesBlock
        commandeId={task.commande_id}
        tacheId={task.id}
        legacyNote={task.instructions}
      />

      {/* Fichier .plt, logiciel & travail transmis directement par le Modéliste */}
      {(ex.fichier_plt_url || ex.travail_modeliste || ex.modeliste_nom || ex.logiciel_trace) && (
        <div className="flex flex-col gap-1.5 rounded border border-blue-200 bg-blue-50/70 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-blue-900">
              📐 Reçu du Modéliste{ex.modeliste_nom ? ` : ${ex.modeliste_nom}` : ''}
            </div>
            {ex.logiciel_trace && (
              <span className="rounded bg-blue-700 px-2.5 py-0.5 text-xs font-bold text-white shadow-sm">
                💻 Logiciel : {ex.logiciel_trace}
              </span>
            )}
          </div>
          {ex.travail_modeliste && <p className="text-ink">{ex.travail_modeliste}</p>}
          {ex.fichier_plt_url && (
            <a
              href={ex.fichier_plt_url}
              target="_blank"
              rel="noreferrer"
              download={ex.fichier_plt_nom || undefined}
              className="w-fit rounded border border-blue-300 bg-white px-2.5 py-1 font-semibold text-blue-800 hover:border-brand hover:text-brand"
            >
              ⬇ Télécharger {ex.fichier_plt_nom || 'fichier .plt'}
            </a>
          )}
        </div>
      )}

      {/* Bloc Commande | Quantité | Photo (identique aux fiches Tenue Pro) */}
      <FicheCommandeCard
        client={header.client}
        telephone={header.telephone}
        typeMarquage={header.type_marquage}
        emplacements={ex.emplacements}
        dateMax={header.date_max}
        modele={header.modele}
        tailles={d?.tailles}
        images={mergeTaskAndCommandeImages(task.task_images, cmdImages)}
      />

      {/* Utiliser un tracé en référence */}
      {!traceurReadOnly && refTraces.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50/50 px-3 py-2 text-xs">
          <span className="font-bold text-amber-900">★ Tracé en référence :</span>
          <Select
            value=""
            onChange={(e) => {
              const found = refTraces.find((r) => r.id === e.target.value);
              if (found) applyReference(found);
            }}
            className="!min-h-[38px] flex-1 text-xs"
          >
            <option value="">Charger un tracé de référence existant…</option>
            {refTraces.map((rt) => (
              <option key={rt.id} value={rt.id}>
                {rt.tache_details?.extras?.nt_ref ? `[${rt.tache_details.extras.nt_ref}] ` : ''}
                {rt.modele || rt.titre}
                {rt.tache_details?.laize_cm ? ` · Laize ${rt.tache_details.laize_cm}cm` : ''}
              </option>
            ))}
          </Select>
        </div>
      )}

      {/* Champs Fiche Tracé */}
      <div className="grid grid-cols-2 gap-2 rounded border border-gray-300 bg-surface/50 p-3 text-xs sm:grid-cols-3">
        <div>
          <label className="text-[10px] font-bold text-brand">N°T/Ref (Tracé)</label>
          <Input disabled={isDone} value={header.nt_ref} onChange={(e) => setHeader({ ...header, nt_ref: e.target.value })} placeholder="Ex: T-2026-14" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Tissu (réf.)</label>
          <Input disabled={isDone} value={tissuRef} onChange={(e) => setTissuRef(e.target.value)} placeholder="ABS / Crêpe…" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Couleur</label>
          <Input disabled={isDone} value={tissuCouleur} onChange={(e) => setTissuCouleur(e.target.value)} placeholder="Marron / Noir…" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Laize (cm)</label>
          <Input disabled={isDone} type="number" step="0.5" value={laize} onChange={(e) => setLaize(e.target.value)} placeholder="150" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Tissu dispo (m)</label>
          <Input disabled={isDone} type="number" step="0.1" value={tissuDispo} onChange={(e) => setTissuDispo(e.target.value)} placeholder="m" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Qté estimée (m) / Rendement (%)</label>
          <div className="mt-0.5 flex gap-1">
            <Input disabled={traceurReadOnly} value={conso} onChange={(e) => setConso(e.target.value)} placeholder="m" className="!min-h-[40px] w-1/2 text-xs" />
            <Input disabled={traceurReadOnly} value={rendement} onChange={(e) => setRendement(e.target.value)} placeholder="%" className="!min-h-[40px] w-1/2 text-xs" />
          </div>
        </div>
        <div className="col-span-2 sm:col-span-3">
          <label className="text-[10px] font-bold text-brand">
            Rque (Remarques de tracé){!isTraceur && <span className="ml-1 font-normal text-gray-500">(saisie réservée au Traceur)</span>}
          </label>
          <Input disabled={traceurReadOnly} value={header.rque} onChange={(e) => setHeader({ ...header, rque: e.target.value })} placeholder="Remarques pour le matelassage…" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        {!traceurReadOnly && (
          <label className="col-span-2 flex items-center gap-2 pt-1 text-xs font-semibold text-ink sm:col-span-3">
            <input
              type="checkbox"
              className="h-4 w-4 accent-red-600"
              checked={estReference}
              onChange={(e) => setEstReference(e.target.checked)}
            />
            ★ Mettre ce tracé en référence (réutilisable pour d'autres commandes)
          </label>
        )}
      </div>

      {/* Calcul de besoin après CHAQUE tracé (pour Matelassage & Stock) */}
      <div className="flex flex-col gap-2 rounded border border-amber-300 bg-amber-50/50 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-amber-900">📐 Calcul de besoin (après ce tracé)</div>
          {task.commande_id && (
            <Link
              to={`/besoin?commande=${task.commande_id}`}
              className="rounded border border-amber-400 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:border-brand hover:text-brand"
            >
              Ouvrir calcul matière →
            </Link>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div>
            <label className="text-[10px] font-bold text-gray-700">Longueur tracé (m)</label>
            <Input
              disabled={traceurReadOnly}
              type="number"
              step="0.01"
              value={longueurTrace}
              onChange={(e) => setLongueurTrace(e.target.value)}
              placeholder="Ex: 3.5"
              className="mt-0.5 !min-h-[38px] w-full text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-gray-700">Nb plis estimé</label>
            <Input
              disabled={traceurReadOnly}
              type="number"
              min={1}
              value={plisTrace}
              onChange={(e) => setPlisTrace(e.target.value)}
              placeholder="Ex: 20"
              className="mt-0.5 !min-h-[38px] w-full text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-brand">Besoin tissu (m)</label>
            <Input
              disabled={traceurReadOnly}
              type="number"
              step="0.01"
              value={besoinM || computedBesoin}
              onChange={(e) => setBesoinM(e.target.value)}
              placeholder="Total m"
              className="mt-0.5 !min-h-[38px] w-full text-xs font-bold"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-gray-700">Nb emplacements perso</label>
            <Input
              disabled={traceurReadOnly}
              type="number"
              min={0}
              value={nbEmplacements}
              onChange={(e) => setNbEmplacements(e.target.value)}
              placeholder="Ex: 2"
              className="mt-0.5 !min-h-[38px] w-full text-xs"
            />
          </div>
        </div>
        {ex.tech_details_by_role && (
          <div className="text-[11px] font-semibold text-amber-900">
            👤 Détails techniques saisis par : <strong>{ex.tech_details_by_role}</strong>
          </div>
        )}
        <Input
          disabled={traceurReadOnly}
          value={besoinNote}
          onChange={(e) => setBesoinNote(e.target.value)}
          placeholder="Note tissu à préparer depuis stock pour Matelassage / Coupe…"
          className="!min-h-[38px] text-xs"
        />
      </div>

      {/* Fichier de tracé (joint par le Traceur uniquement) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {fichierUrl ? (
          <a href={fichierUrl} target="_blank" rel="noreferrer" download={fichierNom || undefined} className="text-xs font-semibold text-brand underline">
            📎 {fichierNom || 'Ouvrir le fichier de tracé'}
          </a>
        ) : (
          <span className="text-xs text-gray-400">Aucun fichier de tracé joint</span>
        )}
        {!traceurReadOnly && (
          <label className="cursor-pointer rounded border border-dashed border-gray-400 px-3 py-2 text-xs font-semibold text-ink hover:border-brand">
            {uploading ? 'Envoi…' : fichierUrl ? 'Remplacer fichier tracé' : '📎 Joindre fichier de tracé (.plt / PDF / Image)'}
            <input type="file" accept=".plt,.PLT,application/pdf,image/*" className="hidden" disabled={uploading} onChange={handleTraceUpload} />
          </label>
        )}
      </div>

      <div className="no-print flex flex-wrap gap-2 pt-1">
        {!isDone && (
          <>
            {task.statut === 'a_faire' && (
              <Btn variant="orange" disabled={saving} onClick={() => saveFiche('en_cours')} className="flex-1">
                ▶ Démarrer
              </Btn>
            )}
            <Btn variant="ghost" disabled={saving} onClick={() => saveFiche()} className="text-xs">
              💾 Enregistrer
            </Btn>
            <Btn variant="green" disabled={saving} onClick={() => saveFiche('termine')} className="flex-1">
              ✔ Terminer → Matelassage
            </Btn>
          </>
        )}
        {isTraceur && (
          <Btn variant="ghost" disabled={addingTrace} onClick={addExtraTrace} className="border-dashed border-brand text-xs text-brand">
            {addingTrace ? 'Ajout…' : '+ Ajouter un tracé pour cette commande'}
          </Btn>
        )}
      </div>
    </Card>
  );
}

export default function Traceur() {
  const { session, hasRole } = useAuth();
  const [date, setDate] = useState(() => todayDateStr());
  const { data: tasks = [], isLoading } = useTachesJour(date);
  const { data: histoTraces = [] } = useTachesHistorique('traceur');
  const traceurTasks = tasks.filter((t) => t.role_cible === 'traceur');
  const cmdIds = traceurTasks.map((t) => t.commande_id).filter(Boolean) as string[];
  const { data: imagesByCmd } = useCommandeImages(cmdIds);
  const isTraceur = hasRole('traceur');

  const refTraces = histoTraces.filter(
    (t) => t.tache_details?.extras?.est_reference === '1' || Boolean(t.tache_details?.extras?.nt_ref),
  );

  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!min-h-[40px] text-xs font-semibold" />}>
        Fiche Traceur
      </PageTitle>

      {isLoading ? (
        <Spinner />
      ) : !traceurTasks.length ? (
        <Empty text="Aucune fiche de tracé prévue pour cette date." />
      ) : (
        traceurTasks.map((t) => (
          <FicheTraceurCard
            key={t.id}
            task={t}
            userId={session?.user.id ?? ''}
            isTraceur={isTraceur}
            refTraces={refTraces.filter((r) => r.id !== t.id)}
            cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
          />
        ))
      )}
    </div>
  );
}
