import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import {
  mergeTaskAndCommandeImages, parsePltFiles, serializePltFiles, todayDateStr,
  useCommandeImages, useTachesHistorique, useTachesJourOuPeriode, type PltFileItem,
} from '../lib/planJour';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { formatDateTime, formatTaskDuration } from '../lib/format';
import { LOGICIELS_TRACE, MODELE_BASE_LABELS, MODELE_BASE_TYPES, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import type { TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

function FicheModelisteCard({
  task,
  userId,
  userName,
  isManager,
  cmdImages,
}: {
  task: TacheJour;
  userId: string;
  userName: string;
  isManager: boolean;
  cmdImages?: TaskImage[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const telephone = ex.client_tel || '';
  const modele = task.modele || task.titre;
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const ofNumero = ex.of_numero || task.ordres_production?.numero || '';
  const auteurNom = ex.modeliste_nom || task.assigne?.full_name || '';

  const [ntRef, setNtRef] = useState(ex.nt_ref || '');
  const [tissuRef, setTissuRef] = useState(d?.tissu_ref ?? '');
  const [tissuCouleur, setTissuCouleur] = useState(d?.tissu_couleur ?? '');
  const [tissuDispo, setTissuDispo] = useState(d?.tissu_dispo_m != null ? String(d.tissu_dispo_m) : '');
  const [laize, setLaize] = useState(d?.laize_cm != null ? String(d.laize_cm) : '');
  const [travailFait, setTravailFait] = useState(ex.travail_modeliste ?? '');
  const [baseType, setBaseType] = useState(ex.modele_base_type ?? '');
  const [logicielTrace, setLogicielTrace] = useState(ex.logiciel_trace ?? '');
  const [consoEstimee, setConsoEstimee] = useState(ex.conso_estimee ?? '');
  const [rendement, setRendement] = useState(ex.rendement ?? '');
  const [besoinM, setBesoinM] = useState(ex.besoin_tissu_m ?? '');
  const [besoinNote, setBesoinNote] = useState(ex.besoin_tissu_note ?? '');
  const [nbEmplacements, setNbEmplacements] = useState(ex.nb_emplacements_perso ?? '');
  const [pltFiles, setPltFiles] = useState<PltFileItem[]>(() => parsePltFiles(ex));
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const isDone = task.statut === 'termine';
  const lockedByOther = Boolean(task.assigne_a && task.assigne_a !== userId && !isManager);
  const readOnly = isDone || lockedByOther;

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const hasTechUpdate = Boolean(
        consoEstimee.trim() || rendement.trim() || besoinM.trim() || nbEmplacements.trim(),
      );
      const nextExtras: Record<string, string> = {
        ...ex,
        client_nom: client,
        client_tel: telephone,
        nt_ref: ntRef.trim(),
        date_entree: ex.date_entree || task.date,
        date_sortie: nextStatut === 'termine' ? (ex.date_sortie || todayDateStr()) : (ex.date_sortie || ''),
        travail_modeliste: travailFait.trim(),
        modele_base_type: baseType,
        logiciel_trace: logicielTrace,
        conso_estimee: consoEstimee.trim(),
        rendement: rendement.trim(),
        besoin_tissu_m: besoinM.trim(),
        besoin_tissu_note: besoinNote.trim(),
        nb_emplacements_perso: nbEmplacements.trim(),
        ...(hasTechUpdate ? { tech_details_by_role: 'Modéliste', tech_details_by_name: userName || 'Modéliste' } : {}),
        ...serializePltFiles(pltFiles),
        modeliste_nom: userName || auteurNom || 'Modéliste',
        modeliste_id: userId,
      };
      if (navigator.onLine) {
        const { error } = await supabase.from('tache_details').upsert({
          tache_id: task.id,
          tissu_ref: tissuRef.trim(),
          tissu_couleur: tissuCouleur.trim(),
          tissu_dispo_m: tissuDispo !== '' ? Number(tissuDispo) : null,
          laize_cm: laize !== '' ? Number(laize) : null,
          nb_plis: d?.nb_plis ?? null,
          quantite_prevue: d?.quantite_prevue ?? 0,
          tailles: d?.tailles ?? [],
          extras: nextExtras,
        }, { onConflict: 'tache_id' });
        if (error) throw error;
        if (baseType && task.commande_id) {
          const ligneId = ex.commande_ligne_id;
          if (ligneId) {
            await supabase.from('commande_lignes').update({ modele_base_type: baseType }).eq('id', ligneId);
          } else {
            await supabase
              .from('commande_lignes')
              .update({ modele_base_type: baseType })
              .eq('commande_id', task.commande_id)
              .eq('type_ligne', 'personnalise');
          }
        }
      }

      const patch: Record<string, unknown> = {};
      if (nextStatut) patch.statut = nextStatut;
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      if (Object.keys(patch).length > 0) {
        await updateRow('taches_jour', task.id, patch);
      }

      const summaryParts = [
        nextStatut === 'termine' ? 'Modéliste : terminé → Traceur' : nextStatut === 'en_cours' ? 'Modéliste : démarré' : 'Modéliste : fiche mise à jour',
        logicielTrace ? `(${logicielTrace})` : '',
      ].filter(Boolean);
      await recordLastUpdate(task.commande_id, task.id, summaryParts.join(' '));

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(
        nextStatut === 'termine'
          ? 'Travail Modéliste terminé → Envoyé directement au Traceur ✔'
          : nextStatut === 'en_cours'
            ? 'Tâche démarrée ▶'
            : 'Fiche Modéliste enregistrée',
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handlePltUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    setUploading(true);
    try {
      const uploaded: PltFileItem[] = [];
      for (const file of files) {
        const url = await uploadToTaskImages(file, 'modeliste-plt');
        uploaded.push({ url, nom: file.name });
      }
      setPltFiles((prev) => [...prev, ...uploaded]);
      toast(
        uploaded.length === 1
          ? `Fichier ${uploaded[0].nom} joint ✔`
          : `${uploaded.length} fichiers joints ✔`,
        'ok',
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload fichier .plt / .hpgl', 'err');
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
            <span className={`rounded px-2 py-0.5 ${auteurNom ? 'bg-blue-50 text-blue-800' : 'bg-gray-100 text-gray-600'}`}>
              👤 {auteurNom || 'À prendre'}
            </span>
            {commandeRef && <span className="rounded bg-surface px-2 py-0.5 text-ink">Cmd : {commandeRef}</span>}
            {ofNumero && <span className="rounded bg-surface px-2 py-0.5 text-brand">OF : {ofNumero}</span>}
            {task.started_at && (
              <span className="rounded bg-surface px-2 py-0.5 text-gray-600">
                ⏱ {formatTaskDuration(task.started_at, task.finished_at)}
              </span>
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

      {/* Mêmes infos commande / quantités / photo que le Traceur */}
      <FicheCommandeCard
        client={client}
        telephone={telephone}
        typeMarquage={ex.type_marquage || ''}
        emplacements={ex.emplacements || ''}
        dateMax={ex.date_max || ''}
        modele={modele}
        tailles={d?.tailles}
        images={mergeTaskAndCommandeImages(task.task_images, cmdImages)}
      />

      {/* Type de travail & Logiciel de tracé (Modéliste) */}
      <div className="grid gap-3 rounded border border-gray-300 bg-white p-3 text-xs sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-brand">Type de travail</div>
          <div className="flex flex-wrap gap-1.5">
            {MODELE_BASE_TYPES.map((bt) => {
              const active = baseType === bt.v;
              return (
                <button
                  key={bt.v}
                  type="button"
                  disabled={readOnly}
                  onClick={() => setBaseType(active ? '' : bt.v)}
                  className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                    active ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-surface text-ink hover:border-brand'
                  } disabled:opacity-60`}
                >
                  {active ? '✔ ' : ''}{bt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-brand">Logiciel de tracé (envoyé au Traceur)</div>
          <div className="flex flex-wrap gap-1.5">
            {LOGICIELS_TRACE.map((soft) => {
              const active = logicielTrace === soft;
              return (
                <button
                  key={soft}
                  type="button"
                  disabled={readOnly}
                  onClick={() => setLogicielTrace(active ? '' : soft)}
                  className={`min-h-[36px] rounded-full border px-4 text-xs font-bold transition-colors ${
                    active ? 'border-blue-700 bg-blue-700 text-white' : 'border-gray-300 bg-surface text-ink hover:border-blue-600'
                  } disabled:opacity-60`}
                >
                  {active ? '✔ ' : ''}{soft}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Détails techniques partagés Modéliste / Traceur (visibles en Matelassage) */}
      <div className="flex flex-col gap-2 rounded border border-amber-300 bg-amber-50/50 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="font-bold text-amber-950">📐 Détails techniques partagés (Modéliste / Traceur)</span>
          {ex.tech_details_by_role && (
            <span className="rounded bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-amber-200">
              Saisi par : {ex.tech_details_by_role}
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div>
            <label className="text-[10px] font-bold text-gray-700">Quantité estimée (m)</label>
            <Input disabled={readOnly} value={consoEstimee} onChange={(e) => setConsoEstimee(e.target.value)} placeholder="Ex: 12.5" className="mt-0.5 !min-h-[38px] w-full text-xs" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-gray-700">Rendement (%)</label>
            <Input disabled={readOnly} value={rendement} onChange={(e) => setRendement(e.target.value)} placeholder="Ex: 85" className="mt-0.5 !min-h-[38px] w-full text-xs" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-brand">Calcul de besoin (m)</label>
            <Input disabled={readOnly} type="number" step="0.01" value={besoinM} onChange={(e) => setBesoinM(e.target.value)} placeholder="Ex: 70" className="mt-0.5 !min-h-[38px] w-full text-xs font-bold" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-gray-700">Nb emplacements perso</label>
            <Input disabled={readOnly} type="number" min={0} value={nbEmplacements} onChange={(e) => setNbEmplacements(e.target.value)} placeholder="Ex: 2" className="mt-0.5 !min-h-[38px] w-full text-xs" />
          </div>
        </div>
        <Input
          disabled={readOnly}
          value={besoinNote}
          onChange={(e) => setBesoinNote(e.target.value)}
          placeholder="Note calcul de besoin (optionnel)…"
          className="!min-h-[36px] text-xs"
        />
      </div>

      {task.instructions && (
        <div className="rounded border border-gray-200 bg-surface/60 px-3 py-2 text-xs text-ink">
          <span className="font-bold text-brand">Instructions : </span>
          {task.instructions}
        </div>
      )}

      {/* Informations techniques identiques au Traceur */}
      <div className="grid grid-cols-2 gap-2 rounded border border-gray-300 bg-surface/50 p-3 text-xs sm:grid-cols-3">
        <div>
          <label className="text-[10px] font-bold text-brand">N°T/Ref (Patron)</label>
          <Input disabled={readOnly} value={ntRef} onChange={(e) => setNtRef(e.target.value)} placeholder="Ex: P-2026-14" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Tissu (réf.)</label>
          <Input disabled={readOnly} value={tissuRef} onChange={(e) => setTissuRef(e.target.value)} placeholder="ABS / Crêpe…" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Couleur</label>
          <Input disabled={readOnly} value={tissuCouleur} onChange={(e) => setTissuCouleur(e.target.value)} placeholder="Marron / Noir…" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Laise (cm)</label>
          <Input disabled={readOnly} type="number" step="0.5" value={laize} onChange={(e) => setLaize(e.target.value)} placeholder="150" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Tissu dispo (m)</label>
          <Input disabled={readOnly} type="number" step="0.1" value={tissuDispo} onChange={(e) => setTissuDispo(e.target.value)} placeholder="m" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div className="col-span-2 sm:col-span-3">
          <label className="text-[10px] font-bold text-brand">Travail effectué / Remarques Modéliste</label>
          <textarea
            disabled={readOnly}
            rows={2}
            value={travailFait}
            onChange={(e) => setTravailFait(e.target.value)}
            placeholder="Détails du patronnage, gradation, modifications, consignes pour le Traceur…"
            className="mt-0.5 w-full rounded border border-gray-300 bg-white p-2 text-xs disabled:bg-gray-100"
          />
        </div>
      </div>

      {/* Fichiers .plt / .hpgl joints (transmis directement au Traceur) */}
      <div className="flex flex-col gap-2 rounded border border-dashed border-gray-300 bg-white px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-ink">
            📎 Fichiers .plt / .hpgl ({pltFiles.length})
          </span>
          {!readOnly && (
            <label className="cursor-pointer rounded border border-brand bg-red-50/40 px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand hover:text-white">
              {uploading ? 'Envoi…' : '+ Joindre fichier(s) .plt / .hpgl'}
              <input
                type="file"
                multiple
                accept=".plt,.PLT,.hpgl,.HPGL,application/pdf,image/*"
                className="hidden"
                disabled={uploading}
                onChange={handlePltUpload}
              />
            </label>
          )}
        </div>
        {pltFiles.length === 0 ? (
          <span className="text-xs text-gray-400">Aucun fichier .plt / .hpgl joint</span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {pltFiles.map((f, idx) => (
              <div key={f.url} className="inline-flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-xs">
                <a
                  href={f.url}
                  target="_blank"
                  rel="noreferrer"
                  download={f.nom || undefined}
                  className="font-semibold text-brand underline"
                >
                  📎 {f.nom || `Fichier #${idx + 1}`}
                </a>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => setPltFiles((prev) => prev.filter((x) => x.url !== f.url))}
                    className="ml-1 rounded px-1 text-[11px] font-bold text-gray-500 hover:bg-red-100 hover:text-brand"
                    aria-label={`Retirer ${f.nom}`}
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {lockedByOther && !isDone && (
        <p className="text-xs font-medium text-gray-500">
          Cette fiche est prise en charge par <strong>{auteurNom || 'un autre modéliste'}</strong>.
        </p>
      )}

      {!readOnly && (
        <div className="flex flex-wrap gap-2 pt-1">
          {task.statut === 'a_faire' && (
            <Btn variant="orange" disabled={saving} onClick={() => saveFiche('en_cours')} className="flex-1">
              ▶ Démarrer
            </Btn>
          )}
          <Btn variant="ghost" disabled={saving} onClick={() => saveFiche()} className="text-xs">
            💾 Enregistrer
          </Btn>
          <Btn variant="green" disabled={saving} onClick={() => saveFiche('termine')} className="flex-1">
            ✔ Terminer → Traceur
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Modeliste() {
  const { session, profile, hasAnyRole } = useAuth();
  const [tab, setTab] = useState<'jour' | 'historique'>('jour');
  const dp = useDateOrPeriodState();
  const [search, setSearch] = useState('');
  const [authorFilter, setAuthorFilter] = useState('all');

  const uid = session?.user.id ?? '';
  const isManager = hasAnyRole(['ordo', 'responsable', 'admin']);
  const { data: tasks = [], isLoading } = useTachesJourOuPeriode(dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const { data: rawHistorique = [], isLoading: loadingHisto } = useTachesHistorique('modeliste');
  // Un modéliste ne voit que les tâches qui lui sont explicitement assignées par Ordo
  const modelisteTasks = tasks.filter(
    (t) => t.role_cible === 'modeliste' && (isManager || t.assigne_a === uid),
  );
  const historique = isManager
    ? rawHistorique
    : rawHistorique.filter((t) => t.assigne_a === uid);
  const cmdIds = useMemo(
    () => modelisteTasks.map((t) => t.commande_id).filter(Boolean) as string[],
    [modelisteTasks],
  );
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const authors = useMemo(() => {
    const names = new Set<string>();
    for (const t of historique) {
      const nom = t.tache_details?.extras?.modeliste_nom || t.assigne?.full_name;
      if (nom) names.add(nom);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [historique]);

  const filteredHisto = useMemo(() => {
    const q = search.trim().toLowerCase();
    return historique.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      const auteur = ex.modeliste_nom || t.assigne?.full_name || '';
      if (authorFilter !== 'all' && auteur !== authorFilter) return false;
      if (!q) return true;
      const hay = [
        t.titre,
        t.modele,
        t.date,
        auteur,
        ex.client_nom,
        t.commandes?.clients?.nom,
        ex.commande_ref,
        t.commandes?.reference,
        ex.of_numero,
        t.ordres_production?.numero,
        ex.nt_ref,
        ex.travail_modeliste,
        ...parsePltFiles(ex).map((f) => f.nom),
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [historique, search, authorFilter]);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          tab === 'jour' ? (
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
          ) : (
            <span className="text-xs font-semibold text-gray-500">{filteredHisto.length} terminé(s)</span>
          )
        }
      >
        Fiche Modéliste
      </PageTitle>

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'jour', label: `Travail du jour (${modelisteTasks.length})` },
          { v: 'historique', label: `Historique (${historique.length})` },
        ]}
      />

      {tab === 'jour' ? (
        isLoading ? (
          <Spinner />
        ) : !modelisteTasks.length ? (
          <Empty text="Aucune fiche Modéliste prévue pour cette date." />
        ) : (
          modelisteTasks.map((t) => (
            <FicheModelisteCard
              key={t.id}
              task={t}
              userId={session?.user.id ?? ''}
              userName={profile?.full_name ?? 'Modéliste'}
              isManager={isManager}
              cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
            />
          ))
        )
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Input
              type="search"
              placeholder="Rechercher (modéliste, client, modèle, réf, .plt…)"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="!min-h-[42px] flex-1 text-xs"
            />
            {authors.length > 0 && (
              <Select
                value={authorFilter}
                onChange={(e) => setAuthorFilter(e.target.value)}
                className="!min-h-[42px] text-xs"
                aria-label="Filtrer par modéliste"
              >
                <option value="all">Tous les modélistes</option>
                {authors.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </Select>
            )}
          </div>
          {loadingHisto ? (
            <Spinner />
          ) : !filteredHisto.length ? (
            <Empty text="Aucun travail terminé dans l'historique." />
          ) : (
            filteredHisto.map((t) => {
              const d = t.tache_details;
              const ex = d?.extras ?? {};
              const client = ex.client_nom || t.commandes?.clients?.nom || '';
              const cmdRef = ex.commande_ref || t.commandes?.reference || '';
              const ofNum = ex.of_numero || t.ordres_production?.numero || '';
              const auteur = ex.modeliste_nom || t.assigne?.full_name || 'Non précisé';
              return (
                <Card key={t.id} className="flex flex-col gap-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-serif text-sm font-bold text-ink">{t.titre}</div>
                      <div className="text-gray-500">
                        {client} · {t.modele || '—'}
                        {cmdRef ? ` · Cmd ${cmdRef}` : ''}
                        {ofNum ? ` · OF ${ofNum}` : ''}
                      </div>
                    </div>
                    <span className="shrink-0 rounded border border-green-500 bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">
                      ✔ {t.finished_at ? formatDateTime(t.finished_at) : t.date}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-800">
                      👤 Modéliste : {auteur}
                    </span>
                    {ex.modele_base_type && (
                      <span className="rounded bg-purple-50 px-2 py-0.5 font-semibold text-purple-900">
                        Base : {MODELE_BASE_LABELS[ex.modele_base_type] ?? ex.modele_base_type}
                      </span>
                    )}
                    {ex.nt_ref && <span className="text-gray-600">Réf : <strong>{ex.nt_ref}</strong></span>}
                    {d?.tissu_ref && <span className="text-gray-600">Tissu : <strong>{d.tissu_ref} {d.tissu_couleur}</strong></span>}
                    {d?.laize_cm != null && <span className="text-gray-600">Laise : <strong>{d.laize_cm} cm</strong></span>}
                    {d?.quantite_prevue ? <span className="text-gray-600">Qté : <strong>{d.quantite_prevue} pcs</strong></span> : null}
                  </div>

                  {ex.travail_modeliste && (
                    <p className="rounded bg-surface p-2 text-ink">{ex.travail_modeliste}</p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    {parsePltFiles(ex).length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {parsePltFiles(ex).map((pf) => (
                          <a
                            key={pf.url}
                            href={pf.url}
                            target="_blank"
                            rel="noreferrer"
                            download={pf.nom || undefined}
                            className="font-semibold text-brand underline"
                          >
                            📎 {pf.nom || 'Télécharger fichier .plt'}
                          </a>
                        ))}
                      </div>
                    ) : (
                      <span className="text-gray-400">Sans fichier .plt / .hpgl</span>
                    )}
                    <span className="text-[11px] font-medium text-blue-700">→ Transmis au Traceur</span>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
