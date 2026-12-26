import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import {
  formatTailles, inferNatureProductionFromCommande, parsePltFiles, parseTaillesInput, resolveTaskNatureProduction, todayDateStr,
  useCommandeImages, useTachesHistorique, useTachesRoleJourOuPeriode,
} from '../lib/planJour';
import { getTaskPlannedDate, groupMatelassageTasks } from '../lib/matelassageJournee';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { formatDate, formatDateTime, formatTaskDuration, num } from '../lib/format';
import { calculerBesoin } from '../lib/besoin';
import {
  NATURE_PRODUCTION_CLASSES,
  NATURE_PRODUCTION_ICONS,
  NATURE_PRODUCTION_LABELS,
  NATURE_PRODUCTION_OPTIONS,
  STATUT_JOUR_CLASSES,
  STATUT_JOUR_LABELS,
} from '../lib/constants';
import type { ConsoModele, DemandeTissu, Matiere, NatureProduction, Override, TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn, type FicheHeaderData } from '../components/FicheTenuePro';
import { ArticleSpecsBadges } from '../components/ArticleSpecsBadges';
import { extractSpecsFromTask } from '../lib/articleSpecs';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import ImagePicker, { uploadToTaskImages, type PickedImage } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

interface RelatedCmdTraceRow {
  id: string;
  commande_id: string | null;
  role_cible: string;
  statut: string;
  date: string;
  titre: string;
  modele: string;
  tache_details?: { extras?: Record<string, string> | null } | null;
  assigne?: { full_name: string } | null;
}

function FicheTraceurCard({
  task,
  userId,
  isTraceur,
  refTraces,
  fallbackImages,
  matelassagePlis,
  relatedCmdTraces,
  onAddTraceForCmd,
}: {
  task: TacheJour;
  userId: string;
  isTraceur: boolean;
  refTraces: TacheJour[];
  fallbackImages?: TaskImage[];
  matelassagePlis?: number | null;
  relatedCmdTraces?: RelatedCmdTraceRow[];
  onAddTraceForCmd: (prefill: { commandeId: string; commandeRef: string; clientNom: string; clientTel: string }) => void;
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
  const serverPlis = (ex.nb_plis_trace ?? '').trim() || (d?.nb_plis != null ? String(d.nb_plis) : '');
  const [plisTrace, setPlisTrace] = useState(serverPlis);
  useEffect(() => {
    if (serverPlis) setPlisTrace((prev) => (prev === '' ? serverPlis : prev));
  }, [serverPlis]);
  const [besoinM, setBesoinM] = useState(ex.besoin_tissu_m ?? '');
  const [besoinNote, setBesoinNote] = useState(ex.besoin_tissu_note ?? '');
  const [natureProd, setNatureProd] = useState<NatureProduction | ''>(() => resolveTaskNatureProduction(task) ?? '');
  const [sendingDemande, setSendingDemande] = useState(false);

  // Calcul de besoin matière de la commande (visible directement sur la fiche Traceur)
  const { data: cmdBesoin = [] } = useQuery({
    queryKey: ['besoin', 'traceur_card', task.commande_id],
    enabled: Boolean(task.commande_id),
    staleTime: 30_000,
    queryFn: async () => {
      const [l, c, s, o] = await Promise.all([
        supabase.from('commande_lignes').select('modele_id, quantite').eq('commande_id', task.commande_id!),
        supabase.from('besoins_matiere').select('*'),
        supabase.from('stock_matieres').select('*'),
        supabase.from('besoin_overrides').select('*').eq('commande_id', task.commande_id!),
      ]);
      if (l.error || c.error || s.error || o.error) return [];
      const stock = (s.data ?? []) as Matiere[];
      return calculerBesoin(
        ((l.data ?? []) as { modele_id: string; quantite: number }[]).map((x) => ({ modeleId: x.modele_id, quantite: x.quantite })),
        ((c.data ?? []) as ConsoModele[]).map((x) => ({ modeleId: x.modele_id, matiereId: x.matiere_id, consoParPiece: Number(x.conso_par_piece), pertePct: Number(x.perte_pct) })),
        stock.map((x) => ({ matiereId: x.id, nom: x.nom, unite: x.unite, dispo: Number(x.stock_dispo) })),
        ((o.data ?? []) as Override[]).map((x) => ({ matiereId: x.matiere_id, quantite: Number(x.quantite), note: x.note })),
      );
    },
  });

  // Demandes de tissu déjà envoyées au Magasin pour ce tracé
  const { data: demandesTissu = [] } = useQuery({
    queryKey: ['demandes_tissu', 'tache', task.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demandes_tissu')
        .select('*')
        .eq('tache_id', task.id)
        .order('created_at', { ascending: false });
      if (error) return [] as DemandeTissu[];
      return (data ?? []) as DemandeTissu[];
    },
  });
  const [nbEmplacements, setNbEmplacements] = useState(ex.nb_emplacements_perso ?? '');
  const [taillesTxt, setTaillesTxt] = useState(() => formatTailles(d?.tailles));
  const [taskImages, setTaskImages] = useState<PickedImage[]>(() =>
    (task.task_images ?? []).map((im) => ({
      source: im.source,
      url: im.url,
      titre: im.titre,
      produit_url: im.produit_url,
    })),
  );
  const [showImgEdit, setShowImgEdit] = useState(false);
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
    const p = parseInt(plisTrace, 10) || (matelassagePlis ?? NaN);
    if (!isNaN(l) && l > 0 && !isNaN(p) && p > 0) return (l * p).toFixed(2);
    return besoinM;
  })();

  const displayedPlis = plisTrace.trim() || (d?.nb_plis != null ? String(d.nb_plis) : (matelassagePlis != null ? String(matelassagePlis) : ''));

  async function sendDemandeMagasin() {
    const qteStr = (besoinM.trim() || computedBesoin || conso || (cmdBesoin[0] ? String(cmdBesoin[0].retenu) : '')).replace(',', '.');
    const qte = parseFloat(qteStr);
    const tissu = tissuRef.trim() || cmdBesoin[0]?.nom || '';
    if (!tissu) return toast('Indiquez la référence du tissu avant d\'envoyer au Magasin', 'err');
    if (!Number.isFinite(qte) || qte <= 0) return toast('Indiquez la quantité de tissu (m) selon le calcul de besoin', 'err');
    setSendingDemande(true);
    try {
      const { error } = await supabase.from('demandes_tissu').insert({
        commande_id: task.commande_id ?? null,
        tache_id: task.id,
        commande_ref: commandeRef,
        tissu_ref: tissu,
        tissu_couleur: tissuCouleur.trim(),
        laize_cm: laize !== '' ? Number(laize) : null,
        quantite_m: qte,
        statut: 'a_preparer',
        note: besoinNote.trim(),
        created_by: userId || null,
      });
      if (error) throw error;
      qc.invalidateQueries({ queryKey: ['demandes_tissu'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      await recordLastUpdate(task.commande_id, task.id, `Traceur : demande tissu envoyée au Magasin (${tissu} ${qte} m)`);
      toast(`Demande tissu (${qte} m) envoyée au Magasin ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur envoi demande', 'err');
    } finally {
      setSendingDemande(false);
    }
  }

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const parsedTailles = parseTaillesInput(taillesTxt);
      const finalTailles = parsedTailles.length > 0 ? parsedTailles : (d?.tailles ?? []);
      const finalQte = parsedTailles.length > 0
        ? parsedTailles.reduce((s, t) => s + t.quantite, 0)
        : (d?.quantite_prevue ?? 0);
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
        const cleanModele = header.modele.trim() || task.modele || task.titre;
        const nextTitre = header.client ? `${cleanModele} – ${header.client}` : cleanModele;
        const nextNature: NatureProduction | null = natureProd || null;
        if (cleanModele !== task.modele || nextTitre !== task.titre || nextNature !== (task.nature_production ?? null)) {
          await supabase
            .from('taches_jour')
            .update({ modele: cleanModele, titre: nextTitre, nature_production: nextNature })
            .eq('id', task.id);
        }
        const { error } = await supabase.from('tache_details').upsert({
          tache_id: task.id,
          tissu_ref: tissuRef.trim(),
          tissu_couleur: tissuCouleur.trim(),
          tissu_dispo_m: tissuDispo !== '' ? Number(tissuDispo) : null,
          laize_cm: laize !== '' ? Number(laize) : null,
          nb_plis: plisTrace !== '' ? parseInt(plisTrace, 10) || null : (d?.nb_plis ?? null),
          quantite_prevue: finalQte,
          tailles: finalTailles,
          extras: nextExtras,
        }, { onConflict: 'tache_id' });
        if (error) throw error;

        if (isTraceur) {
          await supabase.from('task_images').delete().eq('tache_id', task.id);
          if (taskImages.length > 0) {
            await supabase.from('task_images').insert(
              taskImages.map((im) => ({
                tache_id: task.id,
                commande_id: task.commande_id,
                source: im.source,
                url: im.url,
                titre: im.titre,
                produit_url: im.produit_url ?? null,
              })),
            );
          }
        }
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
    <Card id={`fiche-${task.id}`} className="fiche-card traceur-print-card flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          <ArticleSpecsBadges {...extractSpecsFromTask(task)} compact />
          <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
              📚 Nombre de plis : {displayedPlis || '—'}
            </span>
            {matelassagePlis != null && String(matelassagePlis) !== (plisTrace.trim() || (d?.nb_plis != null ? String(d.nb_plis) : '')) && (
              <span className="rounded bg-blue-100 px-2 py-0.5 font-bold text-blue-900">
                Matelassage : {matelassagePlis} plis
              </span>
            )}
            {natureProd ? (
              <span className={`rounded border px-2 py-0.5 font-bold ${NATURE_PRODUCTION_CLASSES[natureProd]}`}>
                {NATURE_PRODUCTION_ICONS[natureProd]} {NATURE_PRODUCTION_LABELS[natureProd]}
              </span>
            ) : ex.reassort_stock === '1' ? (
              <span className="rounded border border-blue-300 bg-blue-100 px-2 py-0.5 font-bold text-blue-900">
                🔄 Réassort stock
              </span>
            ) : null}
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

      {/* Nature de la tâche (préremplie depuis la commande : Réassort stock / Personnalisée / Mixte) */}
      <div className="no-print flex flex-wrap items-center gap-1.5 rounded-lg border border-gray-200 bg-surface/60 px-2.5 py-2 text-xs">
        <span className="text-[11px] font-bold text-gray-600">Nature :</span>
        {NATURE_PRODUCTION_OPTIONS.map((opt) => {
          const active = natureProd === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              disabled={traceurReadOnly}
              onClick={async () => {
                const nextVal: NatureProduction | '' = active ? '' : opt.value;
                setNatureProd(nextVal);
                if (navigator.onLine) {
                  await supabase.from('taches_jour').update({ nature_production: nextVal || null }).eq('id', task.id);
                  qc.invalidateQueries({ queryKey: ['taches_jour'] });
                }
              }}
              className={`min-h-[30px] rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors disabled:cursor-default disabled:opacity-70 ${
                active
                  ? NATURE_PRODUCTION_CLASSES[opt.value]
                  : 'border-gray-300 bg-white text-gray-600 hover:border-brand hover:text-brand'
              }`}
            >
              {opt.icon} {opt.label}
            </button>
          );
        })}
      </div>

      {/* Fichiers .plt / .hpgl, logiciel & travail transmis directement par le Modéliste */}
      {(parsePltFiles(ex).length > 0 || ex.travail_modeliste || ex.modeliste_nom || ex.logiciel_trace) && (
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
          {parsePltFiles(ex).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {parsePltFiles(ex).map((pf) => (
                <a
                  key={pf.url}
                  href={pf.url}
                  target="_blank"
                  rel="noreferrer"
                  download={pf.nom || undefined}
                  className="w-fit rounded border border-blue-300 bg-white px-2.5 py-1 font-semibold text-blue-800 hover:border-brand hover:text-brand"
                >
                  ⬇ Télécharger {pf.nom || 'fichier .plt'}
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tous les autres tracés & fichiers Modélistes liés à la même commande (même si différents modélistes) */}
      {(() => {
        const others = (relatedCmdTraces ?? []).filter((rt) => rt.id !== task.id);
        if (others.length === 0) return null;
        return (
          <div className="flex flex-col gap-2 rounded border border-indigo-200 bg-indigo-50/60 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-bold text-indigo-950">
                🔗 Autres tracés &amp; fichiers de la commande {commandeRef} ({others.length})
              </span>
              <span className="text-[10px] font-semibold text-indigo-700">
                Tous modélistes confondus
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              {others.map((rt) => {
                const rex = rt.tache_details?.extras ?? {};
                const rFiles = parsePltFiles(rex);
                const modNom = rex.modeliste_nom || (rt.role_cible === 'modeliste' ? rt.assigne?.full_name : '') || '';
                const stCls = STATUT_JOUR_CLASSES[rt.statut as keyof typeof STATUT_JOUR_CLASSES] ?? 'bg-gray-100 text-gray-700 border-gray-300';
                const stLbl = STATUT_JOUR_LABELS[rt.statut as keyof typeof STATUT_JOUR_LABELS] ?? rt.statut;
                return (
                  <div key={rt.id} className="flex flex-col gap-1 rounded border border-indigo-100 bg-white px-2.5 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                          {rt.role_cible === 'modeliste' ? '✂ Modéliste' : '📐 Traceur'}
                        </span>
                        <span className="font-bold text-ink">{rt.modele || rt.titre}</span>
                        {modNom && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
                            👤 {modNom}
                          </span>
                        )}
                        {rex.logiciel_trace && (
                          <span className="rounded bg-blue-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            {rex.logiciel_trace}
                          </span>
                        )}
                      </div>
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${stCls}`}>
                        {stLbl}
                      </span>
                    </div>
                    {(rFiles.length > 0 || rex.fichier_trace_url) && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {rFiles.map((pf) => (
                          <a
                            key={pf.url}
                            href={pf.url}
                            target="_blank"
                            rel="noreferrer"
                            download={pf.nom || undefined}
                            className="rounded border border-blue-200 bg-blue-50/70 px-2 py-0.5 text-[11px] font-semibold text-blue-900 hover:border-brand hover:text-brand"
                          >
                            ⬇ {pf.nom}
                          </a>
                        ))}
                        {rex.fichier_trace_url && (
                          <a
                            href={rex.fichier_trace_url}
                            target="_blank"
                            rel="noreferrer"
                            download={rex.fichier_trace_nom || undefined}
                            className="rounded border border-red-200 bg-red-50/70 px-2 py-0.5 text-[11px] font-semibold text-brand hover:underline"
                          >
                            📐 {rex.fichier_trace_nom || 'Fichier tracé'}
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Bloc Commande | Quantité | Photo propre à CET article (ou fallback si aucune image propre) */}
      <FicheCommandeCard
        client={header.client}
        telephone={header.telephone}
        typeMarquage={header.type_marquage}
        emplacements={ex.emplacements}
        dateMax={header.date_max}
        modele={header.modele}
        tailles={parseTaillesInput(taillesTxt).length > 0 ? parseTaillesInput(taillesTxt) : d?.tailles}
        images={
          taskImages.length > 0
            ? taskImages.map((im, idx) => ({
                id: `ti-${idx}`,
                tache_id: task.id,
                modele_id: null,
                commande_id: task.commande_id,
                source: im.source,
                url: im.url,
                titre: im.titre,
                produit_url: im.produit_url ?? null,
              }))
            : (fallbackImages ?? [])
        }
      />

      {!traceurReadOnly && (
        <div className="flex flex-col gap-2 rounded border border-gray-200 bg-white p-2.5 text-xs">
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label className="text-[10px] font-bold text-gray-600">Article / Modèle (modifiable)</label>
              <Input
                value={header.modele}
                onChange={(e) => setHeader({ ...header, modele: e.target.value })}
                placeholder="Nom de l'article pour ce tracé…"
                className="mt-0.5 !min-h-[38px] w-full text-xs font-semibold"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-gray-600">Tailles &amp; quantités (ex: S:2, M:4, L:2)</label>
              <Input
                value={taillesTxt}
                onChange={(e) => setTaillesTxt(e.target.value)}
                placeholder="S:1, M:2, L:2"
                className="mt-0.5 !min-h-[38px] w-full text-xs"
              />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-gray-500">
              🖼 Image(s) propre(s) à cet article : <strong>{taskImages.length}</strong>
            </span>
            <button
              type="button"
              onClick={() => setShowImgEdit((v) => !v)}
              className="rounded border border-gray-300 bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-brand hover:text-brand"
            >
              {showImgEdit ? 'Fermer photos' : '🖼 Modifier / ajouter photo de cet article'}
            </button>
          </div>
          {showImgEdit && (
            <ImagePicker images={taskImages} onChange={setTaskImages} />
          )}
        </div>
      )}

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
                {rt.tache_details?.laize_cm ? ` · Laize ${rt.tache_details.laize_cm} cm` : ''}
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

        {/* Calcul de besoin matière automatique de la commande */}
        {cmdBesoin.length > 0 && (
          <div className="rounded border border-amber-200 bg-white p-2">
            <div className="mb-1 text-[11px] font-bold text-amber-950">
              📊 Calcul de besoin commande ({commandeRef || 'Commande'})
            </div>
            <div className="flex flex-col gap-1">
              {cmdBesoin.map((r) => (
                <div key={r.matiereId} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-ink">{r.nom}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <span>Besoin : <strong>{num(r.retenu)} {r.unite}</strong></span>
                    <span className={r.penurie ? 'font-bold text-brand' : 'text-green-700'}>
                      Stock : {num(r.dispo)} {r.unite}{r.penurie ? ` (⚠ manque ${num(r.manque)})` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Envoi explicite de la demande tissu au Magasin */}
        <div className="flex flex-col gap-2 border-t border-amber-200/80 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-amber-950">
              Magasin — Demande de tissu après sortie du tracé
            </span>
            <Btn
              type="button"
              variant="orange"
              disabled={sendingDemande}
              onClick={sendDemandeMagasin}
              className="!min-h-[40px] px-3 text-xs font-bold"
            >
              {sendingDemande ? 'Envoi…' : '📤 Envoyer demande tissu au Magasin'}
            </Btn>
          </div>

          {demandesTissu.length > 0 && (
            <div className="flex flex-col gap-1">
              {demandesTissu.map((dm) => (
                <div
                  key={dm.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] ${
                    dm.statut === 'livree'
                      ? 'border-green-300 bg-green-50 text-green-900'
                      : 'border-amber-300 bg-white text-ink'
                  }`}
                >
                  <span>
                    <strong>{dm.tissu_ref}</strong>
                    {dm.tissu_couleur ? ` · ${dm.tissu_couleur}` : ''}
                    {' — '}<strong>{dm.quantite_m} m</strong>
                    <span className="ml-1.5 text-gray-500">({formatDateTime(dm.created_at)})</span>
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 font-bold ${
                      dm.statut === 'livree'
                        ? 'bg-green-600 text-white'
                        : 'bg-amber-200 text-amber-950'
                    }`}
                  >
                    {dm.statut === 'livree' ? '✔ Livrée' : '⏳ À préparer'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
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
            {uploading ? 'Envoi…' : fichierUrl ? 'Remplacer fichier tracé' : '📎 Joindre fichier de tracé (.plt / .hpgl / PDF / Image)'}
            <input type="file" accept=".plt,.PLT,.hpgl,.HPGL,application/pdf,image/*" className="hidden" disabled={uploading} onChange={handleTraceUpload} />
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
          <Btn
            variant="ghost"
            onClick={() =>
              onAddTraceForCmd({
                commandeId: task.commande_id ?? '',
                commandeRef,
                clientNom: header.client,
                clientTel: header.telephone,
              })
            }
            className="border-dashed border-brand text-xs text-brand"
          >
            + Ajouter un tracé (autre article)
          </Btn>
        )}
      </div>
    </Card>
  );
}

/** Carte compacte Traceur : affiche l'essentiel, bouton Démarrer (ouvre dans En cours) ou Ouvrir la fiche complète. */
function CompactTraceurRow({
  task,
  userId,
  isTraceur,
  refTraces,
  fallbackImages,
  matelassagePlis,
  relatedCmdTraces,
  showPlannedDate = false,
  onAddTraceForCmd,
}: {
  task: TacheJour;
  userId: string;
  isTraceur: boolean;
  refTraces: TacheJour[];
  fallbackImages?: TaskImage[];
  matelassagePlis?: number | null;
  relatedCmdTraces?: RelatedCmdTraceRow[];
  showPlannedDate?: boolean;
  onAddTraceForCmd: (prefill: { commandeId: string; commandeRef: string; clientNom: string; clientTel: string }) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);

  const d = task.tache_details;
  const ex = d?.extras ?? {};
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const sizes = formatTailles(d?.tailles);
  const fabric = [d?.tissu_ref, d?.tissu_couleur].filter(Boolean).join(' · ');
  const besoin = ex.besoin_tissu_m || ex.conso_estimee || '';
  const isDone = task.statut === 'termine';

  async function quickStart() {
    setStarting(true);
    try {
      const patch: Record<string, unknown> = { statut: 'en_cours' };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      if (navigator.onLine && ex.reassort_stock === '1' && ex.commande_ligne_id) {
        await supabase.from('commande_lignes').update({ statut_ligne: 'reassort_en_cours' }).eq('id', ex.commande_ligne_id);
      }
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, 'Traceur : tracé démarré');
      toast('Tracé démarré ▶ Fiche ouverte en haut', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setStarting(false);
    }
  }

  if (open) {
    return (
      <div className="flex flex-col gap-1.5">
        <div className="no-print flex justify-end">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 hover:text-ink"
          >
            ▾ Refermer la fiche
          </button>
        </div>
        <FicheTraceurCard
          task={task}
          userId={userId}
          isTraceur={isTraceur}
          refTraces={refTraces}
          fallbackImages={fallbackImages}
          matelassagePlis={matelassagePlis}
          relatedCmdTraces={relatedCmdTraces}
          onAddTraceForCmd={onAddTraceForCmd}
        />
      </div>
    );
  }

  return (
    <div
      className={`no-print rounded-xl border bg-white p-4 shadow-sm ${
        task.priorite === 'haute' && !isDone ? 'border-l-4 border-brand' : 'border-gray-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {commandeRef && (
            <span className="rounded-md bg-ink px-2.5 py-1 font-mono text-xs font-bold text-white">
              {commandeRef}
            </span>
          )}
          {task.priorite === 'haute' && (
            <span className="rounded-md bg-brand px-2 py-0.5 text-[11px] font-extrabold uppercase text-white">
              URGENT
            </span>
          )}
          {showPlannedDate && (
            <span className="rounded-md bg-red-50 px-2 py-0.5 text-xs font-bold text-brand">
              {formatDate(getTaskPlannedDate(task))}
            </span>
          )}
          {ex.date_max && (
            <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">
              📅 {ex.date_max}
            </span>
          )}
          {ex.modeliste_nom && (
            <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800">
              👤 {ex.modeliste_nom}
            </span>
          )}
          {(relatedCmdTraces?.length ?? 0) > 1 && (
            <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-900">
              🔗 {relatedCmdTraces!.length} tracés / modélistes sur cette cmd
            </span>
          )}
        </div>
        <span className={`rounded-md border px-2 py-0.5 text-xs font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
          {STATUT_JOUR_LABELS[task.statut]}
        </span>
      </div>

      <h3 className="mt-2 font-serif text-base font-bold leading-snug text-ink sm:text-lg">
        {task.titre}
      </h3>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-700 sm:text-sm">
        {client && (
          <span><span className="text-gray-500">Client :</span> <strong>{client}</strong></span>
        )}
        {sizes && (
          <span><span className="text-gray-500">Tailles :</span> <strong>{sizes}</strong></span>
        )}
        {fabric && (
          <span><span className="text-gray-500">Tissu :</span> <strong>{fabric}</strong></span>
        )}
        {d?.laize_cm != null && (
          <span><span className="text-gray-500">Laize :</span> <strong>{d.laize_cm} cm</strong></span>
        )}
        {besoin && (
          <span className="rounded bg-amber-50 px-2 py-0.5 font-extrabold text-amber-950">
            Besoin : {besoin} m
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {!isDone ? (
          <Btn
            variant="orange"
            disabled={starting}
            onClick={quickStart}
            className="!min-h-[46px] w-full text-sm font-bold sm:w-auto sm:min-w-[180px]"
          >
            {starting ? '…' : '▶ Démarrer'}
          </Btn>
        ) : (
          <span className="text-xs font-semibold text-green-700">
            ✔ Terminé {task.finished_at ? `(${formatDateTime(task.finished_at)})` : ''}
          </span>
        )}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-gray-200 px-3 text-xs font-semibold text-gray-700 hover:bg-gray-50 hover:text-ink"
        >
          📋 {isDone ? 'Voir fiche / Demande tissu' : 'Ouvrir la fiche'}
        </button>
      </div>
    </div>
  );
}

export default function Traceur() {
  const { session, hasRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const dp = useDateOrPeriodState();
  const date = dp.date;
  const [searchCmd, setSearchCmd] = useState('');
  const [retardOpen, setRetardOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const { data: tasks = [], isLoading } = useTachesRoleJourOuPeriode('traceur', dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: histoTraces = [] } = useTachesHistorique('traceur');
  const isTraceur = hasRole('traceur');

  // Formulaire "+ Nouveau tracé (article)" pour le Traceur
  const [showNewTrace, setShowNewTrace] = useState(false);
  const [newCmdId, setNewCmdId] = useState('');
  const [newCmdRef, setNewCmdRef] = useState('');
  const [newClient, setNewClient] = useState('');
  const [newClientTel, setNewClientTel] = useState('');
  const [newArticle, setNewArticle] = useState('');
  const [selectedArticles, setSelectedArticles] = useState<string[]>([]);
  const [newCouleur, setNewCouleur] = useState('');
  const [newTailles, setNewTailles] = useState('');
  const [newNbPlis, setNewNbPlis] = useState('');
  const [newNatureProd, setNewNatureProd] = useState<NatureProduction | ''>('');
  const [newImages, setNewImages] = useState<PickedImage[]>([]);
  const [creatingTrace, setCreatingTrace] = useState(false);

  const { data: commandesMini = [] } = useQuery({
    queryKey: ['commandes', 'traceur_mini'],
    enabled: showNewTrace,
    queryFn: async () => {
      const { data } = await supabase
        .from('commandes')
        .select('id, reference, clients(nom, telephone), commande_lignes(taille, couleur, quantite, type_ligne, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(80);
      return (data ?? []) as unknown as {
        id: string;
        reference: string;
        clients?: { nom: string; telephone?: string | null } | null;
        commande_lignes?: { taille: string; couleur: string; quantite: number; type_ligne?: string | null; modeles?: { nom: string } | null }[];
      }[];
    },
  });

  const selectedCmdObj = commandesMini.find((c) => c.id === newCmdId);
  const selectedCmdArticles = useMemo(() => {
    const map = new Map<string, { taille: string; couleur: string; quantite: number }[]>();
    for (const l of selectedCmdObj?.commande_lignes ?? []) {
      const k = l.modeles?.nom ?? 'Article';
      map.set(k, [...(map.get(k) ?? []), { taille: l.taille, couleur: l.couleur, quantite: l.quantite }]);
    }
    return [...map.entries()];
  }, [selectedCmdObj]);

  async function createNewTrace() {
    if (!newArticle.trim()) return toast("Indiquez le nom de l'article pour ce tracé", 'err');
    setCreatingTrace(true);
    try {
      const parsed = parseTaillesInput(newTailles);
      const qte = parsed.reduce((s, t) => s + t.quantite, 0);
      const titre = newClient.trim() ? `${newArticle.trim()} – ${newClient.trim()}` : newArticle.trim();
      const { data: newT, error: tErr } = await supabase
        .from('taches_jour')
        .insert({
          date,
          role_cible: 'traceur',
          assigne_a: session?.user.id || null,
          commande_id: newCmdId || null,
          modele: newArticle.trim(),
          titre,
          instructions: '',
          priorite: 'normale',
          statut: 'a_faire',
          origine: 'manuelle',
          type_travail: 'fabrication',
          nature_production: newNatureProd || null,
        })
        .select('id')
        .single();
      if (tErr) throw tErr;

      if (newT?.id) {
        const parsedPlis = newNbPlis.trim() !== '' ? parseInt(newNbPlis, 10) : null;
        const { error: detErr } = await supabase.from('tache_details').insert({
          tache_id: newT.id,
          tissu_couleur: newCouleur.trim(),
          nb_plis: parsedPlis != null && !isNaN(parsedPlis) ? parsedPlis : null,
          tailles: parsed,
          quantite_prevue: qte,
          extras: {
            client_nom: newClient.trim(),
            client_tel: newClientTel.trim(),
            commande_ref: newCmdRef.trim(),
            ...(newNbPlis.trim() ? { nb_plis_trace: newNbPlis.trim() } : {}),
          },
        });
        if (detErr) throw detErr;

        if (newImages.length > 0) {
          await supabase.from('task_images').insert(
            newImages.map((im) => ({
              tache_id: newT.id,
              commande_id: newCmdId || null,
              source: im.source,
              url: im.url,
              titre: im.titre,
              produit_url: im.produit_url ?? null,
            })),
          );
        }
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(newCmdId || null, newT?.id ?? null, `Traceur : nouveau tracé créé (${newArticle.trim()})`);
      toast(`Tracé « ${newArticle.trim()} » ajouté ✔`, 'ok');
      setShowNewTrace(false);
      setNewArticle('');
      setSelectedArticles([]);
      setNewCouleur('');
      setNewTailles('');
      setNewNbPlis('');
      setNewNatureProd('');
      setNewImages([]);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur création tracé', 'err');
    } finally {
      setCreatingTrace(false);
    }
  }

  const traceurTasks = useMemo(() => {
    const q = searchCmd.trim().toLowerCase();
    return tasks
      .filter((t) => t.role_cible === 'traceur')
      .filter((t) => {
        if (!q) return true;
        const ex = t.tache_details?.extras ?? {};
        const hay = `${t.titre} ${t.modele} ${ex.commande_ref ?? ''} ${t.commandes?.reference ?? ''} ${ex.client_nom ?? ''} ${t.commandes?.clients?.nom ?? ''}`.toLowerCase();
        return hay.includes(q);
      });
  }, [tasks, searchCmd]);

  const refTraces = histoTraces.filter(
    (t) => t.tache_details?.extras?.est_reference === '1' || Boolean(t.tache_details?.extras?.nt_ref),
  );

  const traceCmdIds = useMemo(
    () => [...new Set(traceurTasks.map((t) => t.commande_id).filter(Boolean) as string[])],
    [traceurTasks],
  );
  const traceIds = useMemo(() => traceurTasks.map((t) => t.id), [traceurTasks]);
  const { data: imagesByCmd } = useCommandeImages(traceCmdIds);

  // Récupérer le nombre de plis saisi en Matelassage pour ces tracés / commandes
  const { data: matPlisByTraceId = {} } = useQuery({
    queryKey: ['traceur_matelassage_plis', traceIds.join(','), traceCmdIds.join(',')],
    enabled: traceIds.length > 0,
    queryFn: async () => {
      type MatRow = {
        id: string;
        commande_id: string | null;
        tache_parent_id: string | null;
        modele: string;
        tache_details?: { nb_plis?: number | null; extras?: Record<string, string> | null } | null;
      };
      const rows: MatRow[] = [];
      const seen = new Set<string>();
      if (traceIds.length > 0) {
        const { data } = await supabase
          .from('taches_jour')
          .select('id, commande_id, tache_parent_id, modele, tache_details(nb_plis, extras)')
          .eq('role_cible', 'matelassage')
          .in('tache_parent_id', traceIds);
        for (const r of (data ?? []) as unknown as MatRow[]) {
          if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); }
        }
      }
      if (traceCmdIds.length > 0) {
        const { data } = await supabase
          .from('taches_jour')
          .select('id, commande_id, tache_parent_id, modele, tache_details(nb_plis, extras)')
          .eq('role_cible', 'matelassage')
          .in('commande_id', traceCmdIds);
        for (const r of (data ?? []) as unknown as MatRow[]) {
          if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); }
        }
      }
      const map: Record<string, number> = {};
      for (const t of traceurTasks) {
        const direct = rows.find(
          (m) => m.tache_parent_id === t.id || m.tache_details?.extras?.ref_trace_tache_id === t.id,
        );
        const byArticle = !direct && t.commande_id
          ? rows.find(
              (m) =>
                m.commande_id === t.commande_id &&
                m.modele.trim().toLowerCase() === t.modele.trim().toLowerCase() &&
                m.tache_details?.nb_plis != null,
            )
          : undefined;
        const matched = direct ?? byArticle;
        if (matched?.tache_details?.nb_plis != null) {
          map[t.id] = matched.tache_details.nb_plis;
        }
      }
      return map;
    },
  });

  // Récupérer TOUS les tracés & tâches Modéliste liés aux mêmes commandes (même si provenant de différents modélistes ou d'autres dates)
  const { data: relatedByCmdId = {} } = useQuery({
    queryKey: ['traceur_related_by_cmd', traceCmdIds.join(',')],
    enabled: traceCmdIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, commande_id, role_cible, statut, date, titre, modele, tache_details(extras), assigne:profiles!taches_jour_assigne_a_fkey(full_name)')
        .in('commande_id', traceCmdIds)
        .in('role_cible', ['traceur', 'modeliste'])
        .order('created_at', { ascending: true });
      if (error) return {} as Record<string, RelatedCmdTraceRow[]>;
      const map: Record<string, RelatedCmdTraceRow[]> = {};
      for (const row of (data ?? []) as unknown as RelatedCmdTraceRow[]) {
        if (!row.commande_id) continue;
        const arr = map[row.commande_id] ?? [];
        arr.push(row);
        map[row.commande_id] = arr;
      }
      return map;
    },
  });

  // Associer les images par (commande_id + modele) depuis TOUTES les tâches de ces commandes (objet plain JSON-safe pour le cache React Query)
  const { data: articleImgsByKey = {} } = useQuery({
    queryKey: ['traceur_article_images', traceCmdIds.join(',')],
    enabled: traceCmdIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase
        .from('taches_jour')
        .select('commande_id, modele, task_images(*)')
        .in('commande_id', traceCmdIds);
      const map: Record<string, TaskImage[]> = {};
      for (const t of (data ?? []) as unknown as { commande_id: string | null; modele: string; task_images?: TaskImage[] }[]) {
        if (!t.commande_id || !t.modele || !t.task_images?.length) continue;
        const k = `${t.commande_id}|${t.modele.trim().toLowerCase()}`;
        if (!map[k]) map[k] = t.task_images;
      }
      return map;
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print">
      <PageTitle
        right={
          <div className="flex items-center gap-2">
            {isTraceur && (
              <>
                <Link
                  to="/besoin?tab=demandes"
                  className="inline-flex min-h-[38px] items-center rounded-lg border border-amber-400 bg-amber-50 px-3 text-xs font-bold text-amber-950 hover:bg-amber-100"
                >
                  📤 Demandes tissu
                </Link>
                <Btn
                  type="button"
                  variant={showNewTrace ? 'ghost' : 'primary'}
                  onClick={() => setShowNewTrace((v) => !v)}
                  className="!min-h-[38px] text-xs"
                >
                  {showNewTrace ? 'Fermer' : '+ Nouveau tracé'}
                </Btn>
              </>
            )}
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
          </div>
        }
      >
        Fiche Traceur
      </PageTitle>
      </div>

      <Input
        type="search"
        placeholder="Rechercher par N° commande (ex: CMD-…), article, client…"
        value={searchCmd}
        onChange={(e) => setSearchCmd(e.target.value)}
        className="no-print !min-h-[40px] w-full text-xs"
      />

      {isTraceur && showNewTrace && (
        <Card className="no-print flex flex-col gap-3 border-2 border-brand p-4 text-xs">
          <div className="font-serif text-sm font-bold text-ink">+ Nouveau tracé (un ou plusieurs articles)</div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Commande (optionnel)</label>
              <Select
                value={newCmdId}
                onChange={(e) => {
                  const id = e.target.value;
                  setNewCmdId(id);
                  setSelectedArticles([]);
                  const c = commandesMini.find((x) => x.id === id);
                  if (c) {
                    setNewCmdRef(c.reference);
                    setNewClient(c.clients?.nom ?? '');
                    setNewClientTel(c.clients?.telephone ?? '');
                    setNewNatureProd(inferNatureProductionFromCommande(c.commande_lignes) ?? '');
                  }
                }}
                className="!min-h-[38px] w-full text-xs"
              >
                <option value="">— Choisir par N° commande —</option>
                {commandesMini.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.reference}{c.clients?.nom ? ` · ${c.clients.nom}` : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">N° commande (texte)</label>
              <Input value={newCmdRef} onChange={(e) => setNewCmdRef(e.target.value)} placeholder="CMD-…" className="!min-h-[38px] w-full text-xs" />
            </div>
          </div>

          {selectedCmdArticles.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded border border-blue-200 bg-blue-50/50 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-bold text-blue-900">
                  Articles de cette commande (sélection multiple possible : {selectedArticles.length}/{selectedCmdArticles.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const allSelected = selectedArticles.length === selectedCmdArticles.length;
                    const next = allSelected ? [] : selectedCmdArticles.map(([n]) => n);
                    setSelectedArticles(next);
                    const pickedLines = selectedCmdArticles
                      .filter(([n]) => next.includes(n))
                      .flatMap(([, ls]) => ls);
                    setNewArticle(next.join(' + '));
                    setNewCouleur([...new Set(pickedLines.map((l) => l.couleur).filter(Boolean))].join(', '));
                    const tailleMap = new Map<string, number>();
                    for (const l of pickedLines) {
                      tailleMap.set(l.taille, (tailleMap.get(l.taille) ?? 0) + l.quantite);
                    }
                    setNewTailles([...tailleMap.entries()].map(([t, q]) => `${t}:${q}`).join(', '));
                  }}
                  className="text-[11px] font-semibold text-blue-700 underline hover:text-brand"
                >
                  {selectedArticles.length === selectedCmdArticles.length ? 'Tout désélectionner' : 'Tout sélectionner'}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedCmdArticles.map(([artName, lines]) => {
                  const active = selectedArticles.includes(artName);
                  return (
                    <button
                      key={artName}
                      type="button"
                      onClick={() => {
                        const next = active
                          ? selectedArticles.filter((n) => n !== artName)
                          : [...selectedArticles, artName];
                        setSelectedArticles(next);
                        const pickedLines = selectedCmdArticles
                          .filter(([n]) => next.includes(n))
                          .flatMap(([, ls]) => ls);
                        setNewArticle(next.join(' + '));
                        setNewCouleur([...new Set(pickedLines.map((l) => l.couleur).filter(Boolean))].join(', '));
                        const tailleMap = new Map<string, number>();
                        for (const l of pickedLines) {
                          tailleMap.set(l.taille, (tailleMap.get(l.taille) ?? 0) + l.quantite);
                        }
                        setNewTailles([...tailleMap.entries()].map(([t, q]) => `${t}:${q}`).join(', '));
                      }}
                      className={`rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        active
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-blue-300 bg-white text-blue-900 hover:bg-blue-600 hover:text-white'
                      }`}
                    >
                      {active ? '✔ ' : '+ '}{artName} ({lines.reduce((s, l) => s + l.quantite, 0)} pcs)
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-4">
            <div>
              <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Article / Modèle *</label>
              <Input value={newArticle} onChange={(e) => setNewArticle(e.target.value)} placeholder="Ex: Veste Flexi" className="!min-h-[38px] w-full text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Couleur</label>
              <Input value={newCouleur} onChange={(e) => setNewCouleur(e.target.value)} placeholder="Ex: Noir" className="!min-h-[38px] w-full text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Tailles &amp; quantités</label>
              <Input value={newTailles} onChange={(e) => setNewTailles(e.target.value)} placeholder="S:1, M:2, L:2" className="!min-h-[38px] w-full text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">Nombre de plis</label>
              <Input type="number" min={0} value={newNbPlis} onChange={(e) => setNewNbPlis(e.target.value)} placeholder="Ex: 20" className="!min-h-[38px] w-full text-xs" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 rounded border border-gray-200 bg-surface/50 px-2.5 py-2">
            <span className="text-[11px] font-bold text-gray-600">Nature de la tâche :</span>
            {NATURE_PRODUCTION_OPTIONS.map((opt) => {
              const active = newNatureProd === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setNewNatureProd(active ? '' : opt.value)}
                  className={`min-h-[30px] rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? NATURE_PRODUCTION_CLASSES[opt.value]
                      : 'border-gray-300 bg-white text-gray-600 hover:border-brand hover:text-brand'
                  }`}
                >
                  {opt.icon} {opt.label}
                </button>
              );
            })}
          </div>

          <div className="rounded border border-gray-200 bg-surface/40 p-2.5">
            <div className="mb-1 text-[11px] font-bold text-ink">🖼 Image propre à cet article</div>
            <ImagePicker images={newImages} onChange={setNewImages} />
          </div>

          <div className="flex justify-end gap-2">
            <Btn type="button" variant="ghost" onClick={() => setShowNewTrace(false)}>Annuler</Btn>
            <Btn type="button" disabled={creatingTrace} onClick={createNewTrace}>
              {creatingTrace ? 'Création…' : '✔ Créer ce tracé'}
            </Btn>
          </div>
        </Card>
      )}

      {isLoading ? (
        <Spinner />
      ) : (() => {
        const today = todayDateStr();
        const grouped = groupMatelassageTasks(traceurTasks, {
          mode: dp.mode,
          date: dp.date,
          dateFrom: dp.dateFrom,
          dateTo: dp.dateTo,
          today,
        });
        const isViewingToday =
          (dp.mode === 'jour' && dp.date === today) ||
          (dp.mode === 'periode' && today >= dp.dateFrom && today <= dp.dateTo);
        const todoTitle = isViewingToday
          ? "À faire aujourd'hui"
          : dp.mode === 'jour'
            ? `À faire le ${formatDate(dp.date)}`
            : 'À faire sur la période';
        const doneTitle = isViewingToday ? "Terminées aujourd'hui" : 'Terminées';

        const getFallbackImgs = (t: TacheJour) => {
          const artKey = t.commande_id && t.modele ? `${t.commande_id}|${t.modele.trim().toLowerCase()}` : '';
          const matchedArtImgs = artKey ? articleImgsByKey[artKey] : undefined;
          const cmdAll = t.commande_id ? imagesByCmd?.[t.commande_id] : undefined;
          return matchedArtImgs ?? (cmdAll && cmdAll.length > 0 ? cmdAll : undefined);
        };
        const handleAddTraceForCmd = (prefill: { commandeId: string; commandeRef: string; clientNom: string; clientTel: string }) => {
          setNewCmdId(prefill.commandeId);
          setNewCmdRef(prefill.commandeRef);
          setNewClient(prefill.clientNom);
          setNewClientTel(prefill.clientTel);
          setNewArticle('');
          setNewCouleur('');
          setNewTailles('');
          setNewImages([]);
          setShowNewTrace(true);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        };

        return (
          <div className="flex flex-col gap-5 pb-8">
            {/* 1. À FAIRE AUJOURD'HUI : en haut */}
            <section aria-label={todoTitle} className="flex flex-col gap-3 print:block">
              <div className="no-print flex items-center justify-between gap-2">
                <h2 className="font-serif text-lg font-extrabold text-ink">{todoTitle}</h2>
                <span className="rounded-full bg-ink px-3 py-0.5 text-sm font-extrabold text-white">
                  {grouped.aFaireAujourdhui.length}
                </span>
              </div>
              {grouped.aFaireAujourdhui.length === 0 ? (
                <div className="no-print">
                  <Empty text="Aucun tracé à faire pour cette date." />
                </div>
              ) : (
                <div className="flex flex-col gap-3 print:block">
                  {grouped.aFaireAujourdhui.map((t) => (
                    <CompactTraceurRow
                      key={t.id}
                      task={t}
                      userId={session?.user.id ?? ''}
                      isTraceur={isTraceur}
                      refTraces={refTraces.filter((r) => r.id !== t.id)}
                      fallbackImages={getFallbackImgs(t)}
                      matelassagePlis={matPlisByTraceId[t.id] ?? null}
                      relatedCmdTraces={t.commande_id ? relatedByCmdId[t.commande_id] : undefined}
                      onAddTraceForCmd={handleAddTraceForCmd}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* 2. EN COURS : au milieu (Fiche complète prête à remplir) */}
            <section
              aria-label="Tracé en cours"
              className="rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3 sm:p-4 print:border-0 print:bg-transparent print:p-0"
            >
              <div className="no-print mb-3 flex items-center justify-between gap-2">
                <h2 className="font-serif text-lg font-extrabold text-orange-950">
                  ▶ En cours
                </h2>
                <span className="rounded-full bg-orange-600 px-3 py-0.5 text-sm font-extrabold text-white">
                  {grouped.enCours.length}
                </span>
              </div>
              {grouped.enCours.length === 0 ? (
                <p className="no-print rounded-xl border border-dashed border-orange-300 bg-white/80 px-4 py-3 text-sm text-orange-900">
                  Aucun tracé en cours. Appuyez sur <strong>▶ Démarrer</strong> ci-dessus pour ouvrir la fiche.
                </p>
              ) : (
                <div className="flex flex-col gap-4 print:block">
                  {grouped.enCours.map((t) => (
                    <FicheTraceurCard
                      key={t.id}
                      task={t}
                      userId={session?.user.id ?? ''}
                      isTraceur={isTraceur}
                      refTraces={refTraces.filter((r) => r.id !== t.id)}
                      fallbackImages={getFallbackImgs(t)}
                      matelassagePlis={matPlisByTraceId[t.id] ?? null}
                      relatedCmdTraces={t.commande_id ? relatedByCmdId[t.commande_id] : undefined}
                      onAddTraceForCmd={handleAddTraceForCmd}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* 3. EN RETARD (replié par défaut) */}
            <section aria-label="En retard" className="rounded-2xl border border-red-200 bg-red-50/40 print:border-0 print:bg-transparent">
              <button
                type="button"
                onClick={() => setRetardOpen((v) => !v)}
                aria-expanded={retardOpen}
                className="no-print flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-lg font-bold text-brand">{retardOpen ? '▾' : '▸'}</span>
                  <span className="font-serif text-lg font-extrabold text-ink">En retard</span>
                  <span className={`rounded-full px-3 py-0.5 text-sm font-extrabold ${grouped.enRetard.length > 0 ? 'bg-brand text-white' : 'bg-gray-200 text-gray-600'}`}>
                    {grouped.enRetard.length}
                  </span>
                </div>
                <span className="text-xs font-semibold text-gray-500">{retardOpen ? 'Masquer' : 'Afficher'}</span>
              </button>
              {retardOpen && (
                <div className="flex flex-col gap-3 border-t border-red-200/70 p-3 sm:p-4">
                  {grouped.enRetard.length === 0 ? (
                    <p className="text-sm text-gray-500">Aucun tracé en retard.</p>
                  ) : (
                    grouped.enRetard.map((t) => (
                      <CompactTraceurRow
                        key={t.id}
                        task={t}
                        userId={session?.user.id ?? ''}
                        isTraceur={isTraceur}
                        refTraces={refTraces.filter((r) => r.id !== t.id)}
                        fallbackImages={getFallbackImgs(t)}
                        matelassagePlis={matPlisByTraceId[t.id] ?? null}
                        relatedCmdTraces={t.commande_id ? relatedByCmdId[t.commande_id] : undefined}
                        showPlannedDate
                        onAddTraceForCmd={handleAddTraceForCmd}
                      />
                    ))
                  )}
                </div>
              )}
            </section>

            {/* 4. TERMINÉES AUJOURD'HUI (en bas, replié par défaut) */}
            <section aria-label={doneTitle} className="rounded-2xl border border-green-200 bg-green-50/40 print:border-0 print:bg-transparent">
              <button
                type="button"
                onClick={() => setDoneOpen((v) => !v)}
                aria-expanded={doneOpen}
                className="no-print flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-lg font-bold text-green-700">{doneOpen ? '▾' : '▸'}</span>
                  <span className="font-serif text-lg font-extrabold text-ink">{doneTitle}</span>
                  <span className={`rounded-full px-3 py-0.5 text-sm font-extrabold ${grouped.terminees.length > 0 ? 'bg-green-600 text-white' : 'bg-gray-200 text-gray-600'}`}>
                    {grouped.terminees.length}
                  </span>
                </div>
                <span className="text-xs font-semibold text-gray-500">{doneOpen ? 'Masquer' : 'Afficher'}</span>
              </button>
              {doneOpen && (
                <div className="flex flex-col gap-3 border-t border-green-200/70 p-3 sm:p-4">
                  {grouped.terminees.length === 0 ? (
                    <p className="text-sm text-gray-500">Aucun tracé terminé.</p>
                  ) : (
                    grouped.terminees.map((t) => (
                      <CompactTraceurRow
                        key={t.id}
                        task={t}
                        userId={session?.user.id ?? ''}
                        isTraceur={isTraceur}
                        refTraces={refTraces.filter((r) => r.id !== t.id)}
                        fallbackImages={getFallbackImgs(t)}
                        matelassagePlis={matPlisByTraceId[t.id] ?? null}
                        relatedCmdTraces={t.commande_id ? relatedByCmdId[t.commande_id] : undefined}
                        onAddTraceForCmd={handleAddTraceForCmd}
                      />
                    ))
                  )}
                </div>
              )}
            </section>
          </div>
        );
      })()}
    </div>
  );
}
