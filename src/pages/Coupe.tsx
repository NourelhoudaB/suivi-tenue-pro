import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow, usePatched } from '../lib/offline';
import { mergeTaskAndCommandeImages, todayDateStr, useCommandeImages, useTachesJourOuPeriode } from '../lib/planJour';
import { DateOrPeriodPicker, useDateOrPeriodState } from '../components/DateOrPeriodPicker';
import { PRIORITE_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatTaskDuration, isLate } from '../lib/format';
import type { Priorite, Statut, TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, PrioTag, Seg, Spinner, StatusBadge } from '../components/ui';
import { StatusActions } from '../components/Ordre';
import { FicheCommandeCard, PrintFicheBtn } from '../components/FicheTenuePro';
import ImagePicker, { ClearArticleImages, type PickedImage } from '../components/ImagePicker';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { useToast } from '../components/Toast';

export interface CoupeLigne {
  article: string;
  taille: string;
  quantite: string;
}

export function parseCoupeLignes(raw: string | undefined, fallbackArticle: string, fallbackTailles?: { taille: string; quantite: number }[]): CoupeLigne[] {
  if (raw) {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) return arr as CoupeLigne[];
    } catch { /* fallback */ }
  }
  if (fallbackTailles?.length) {
    return fallbackTailles.map((t) => ({
      article: fallbackArticle,
      taille: t.taille,
      quantite: t.quantite > 0 ? String(t.quantite) : '',
    }));
  }
  return [{ article: fallbackArticle, taille: '', quantite: '' }];
}

function FicheCoupeCard({ task, userId, cmdImages }: { task: TacheJour; userId: string; cmdImages?: TaskImage[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const telephone = ex.client_tel || '';
  const modele = task.modele || task.titre;
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const ofNumero = ex.of_numero || task.ordres_production?.numero || '';

  const [lignes, setLignes] = useState<CoupeLigne[]>(() =>
    parseCoupeLignes(ex.coupe_lignes, modele, d?.tailles),
  );
  const [remarqueCoupe, setRemarqueCoupe] = useState(ex.remarque_coupe ?? '');
  const [addedImages, setAddedImages] = useState<PickedImage[]>([]);
  const [saving, setSaving] = useState(false);

  const existingImgs: PickedImage[] = mergeTaskAndCommandeImages(task.task_images, cmdImages).map((im) => ({
    source: im.source,
    url: im.url,
    titre: im.titre,
    produit_url: im.produit_url,
  }));
  const allImages: PickedImage[] = [
    ...existingImgs,
    ...addedImages.filter((a) => !existingImgs.some((e) => e.url === a.url)),
  ];

  const isDone = task.statut === 'termine';
  const totalCoupees = lignes.reduce((s, l) => s + (parseInt(l.quantite, 10) || 0), 0);

  function updateLigne(idx: number, key: keyof CoupeLigne, val: string) {
    setLignes((prev) => prev.map((l, i) => (i === idx ? { ...l, [key]: val } : l)));
  }

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    const filledLignes = lignes.filter((l) => (parseInt(l.quantite, 10) || 0) > 0);
    if (nextStatut === 'termine') {
      if (totalCoupees <= 0) {
        return toast('Indiquez les pièces coupées par article et taille avant de terminer', 'err');
      }
      const missingInfo = filledLignes.some((l) => !l.article.trim() || !l.taille.trim());
      if (missingInfo) {
        return toast('Précisez l\'article et la taille pour chaque quantité coupée', 'err');
      }
    }
    setSaving(true);
    try {
      const cleanLignes = lignes.filter((l) => l.article.trim() || l.taille.trim() || l.quantite.trim());
      const nextExtras: Record<string, string> = {
        ...ex,
        coupe_lignes: JSON.stringify(cleanLignes),
        coupe_total: String(totalCoupees),
        remarque_coupe: remarqueCoupe.trim(),
      };
      const taillesSummary = cleanLignes
        .filter((l) => (parseInt(l.quantite, 10) || 0) > 0)
        .map((l) => ({
          taille: l.article.trim() && l.article.trim() !== modele
            ? `${l.article.trim()} (${l.taille.trim() || 'U'})`
            : (l.taille.trim() || 'U'),
          quantite: parseInt(l.quantite, 10) || 0,
        }));

      if (navigator.onLine) {
        // Si Coupe termine : ajouter d'abord les pièces coupées au stock semi-fini (état 'coupé')
        // et enregistrer leurs IDs dans extras AVANT de passer le statut à 'termine'
        // afin que la tâche Étiquetage auto-créée hérite directement des IDs semi-fini.
        if (nextStatut === 'termine' && filledLignes.length > 0 && !ex.coupe_sf_inserted) {
          const today = todayDateStr();
          const createdSfIds: string[] = [];
          for (const fl of filledLignes) {
            const qte = parseInt(fl.quantite, 10) || 0;
            if (qte <= 0) continue;
            const artLabel = client ? `${fl.article.trim()} - ${client}` : fl.article.trim();
            const { data: sfIns } = await supabase
              .from('semi_fini_stock')
              .insert({
                date_entree: today,
                article: artLabel,
                couleur: d?.tissu_couleur ?? '',
                taille: fl.taille.trim(),
                qte_coupe_initial: qte,
                etat: 'coupé',
                remarque: commandeRef ? `Coupé · ${commandeRef}` : 'Reçu de la Coupe',
                sorties: [],
              })
              .select('id')
              .maybeSingle();

            if (sfIns?.id) createdSfIds.push(sfIns.id);

            await supabase.from('semi_fini_mouvements').insert({
              date_mouvement: today,
              semi_fini_id: sfIns?.id ?? null,
              tache_id: task.id,
              commande_id: task.commande_id,
              type_mouvement: 'ajout',
              article: artLabel,
              couleur: d?.tissu_couleur ?? '',
              taille: fl.taille.trim(),
              quantite: qte,
              note: commandeRef ? `Ajout Coupe (${commandeRef})` : 'Ajout depuis Coupe',
            });
          }
          if (createdSfIds.length > 0) {
            nextExtras.semi_fini_stock_id = createdSfIds[0];
            nextExtras.semi_fini_stock_ids = createdSfIds.join(',');
            nextExtras.coupe_sf_inserted = '1';
          }
          qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
          qc.invalidateQueries({ queryKey: ['semi_fini_mouvements'] });
        }

        const { error } = await supabase.from('tache_details').upsert({
          tache_id: task.id,
          tissu_ref: d?.tissu_ref ?? '',
          tissu_couleur: d?.tissu_couleur ?? '',
          tissu_dispo_m: d?.tissu_dispo_m ?? null,
          laize_cm: d?.laize_cm ?? null,
          nb_plis: d?.nb_plis ?? null,
          fournisseur: d?.fournisseur ?? '',
          longueur_matelas: d?.longueur_matelas ?? null,
          lot: d?.lot ?? '',
          tailles: taillesSummary.length ? taillesSummary : (d?.tailles ?? []),
          quantite_prevue: d?.quantite_prevue ?? totalCoupees,
          extras: nextExtras,
        }, { onConflict: 'tache_id' });
        if (error) throw error;

        if (addedImages.length > 0) {
          const rowsToInsert = addedImages.map((im) => ({
            tache_id: task.id,
            commande_id: task.commande_id,
            source: im.source,
            url: im.url,
            titre: im.titre || modele,
            produit_url: im.produit_url ?? null,
          }));
          const { error: imgErr } = await supabase.from('task_images').insert(rowsToInsert);
          if (imgErr) throw imgErr;
          setAddedImages([]);
          qc.invalidateQueries({ queryKey: ['commande_images'] });
        }
      }

      if (nextStatut) {
        const patch: Record<string, unknown> = { statut: nextStatut };
        if (!task.assigne_a && userId) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['file_coupe'] });
      await recordLastUpdate(
        task.commande_id,
        task.id,
        nextStatut === 'termine'
          ? `Coupe : terminée (${totalCoupees} pcs coupées)`
          : nextStatut === 'en_cours'
            ? 'Coupe : démarrée'
            : `Coupe : fiche mise à jour (${totalCoupees} pcs)`,
      );
      toast(
        nextStatut === 'termine'
          ? `Coupe terminée (${totalCoupees} pcs) → Étiquetage déclenché ✔`
          : nextStatut === 'en_cours'
            ? 'Coupe démarrée ▶'
            : 'Fiche Coupe enregistrée',
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card id={`fiche-${task.id}`} className="fiche-card flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
          <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            {commandeRef && <span className="rounded bg-surface px-2 py-0.5 text-ink">Cmd : {commandeRef}</span>}
            {ofNumero && <span className="rounded bg-surface px-2 py-0.5 text-brand">OF : {ofNumero}</span>}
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

      {/* Infos commande + Personnalisation (Broderie / Impression & Places) */}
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

      {d && (d.tissu_ref || d.tissu_couleur || d.laize_cm != null || d.nb_plis != null || task.instructions) && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 rounded bg-surface/60 px-3 py-2 text-xs text-gray-700">
          {d.tissu_ref && <span>Tissu : <strong>{d.tissu_ref} {d.tissu_couleur}</strong></span>}
          {d.laize_cm != null && <span>Laise : <strong>{d.laize_cm} cm</strong></span>}
          {d.nb_plis != null && <span>Plis : <strong>{d.nb_plis}</strong></span>}
          {task.instructions && <span className="w-full text-ink">📝 {task.instructions}</span>}
        </div>
      )}

      {/* Photo(s) de l'article envoyée(s) vers Étiquetage */}
      <div className="flex flex-col gap-2">
        <ClearArticleImages
          images={allImages}
          title={`${commandeRef ? `${commandeRef} — ` : ''}${modele}`}
          label="🖼 Photo(s) envoyée(s) vers Étiquetage"
          compact
        />
        {!isDone && (
          <div className="no-print rounded-lg border border-dashed border-gray-300 bg-surface/50 p-2.5">
            <div className="mb-1 text-[11px] font-bold text-ink">
              📸 Joindre / ajouter une photo de l&apos;article pour l&apos;envoi vers Étiquetage
            </div>
            <ImagePicker images={addedImages} onChange={setAddedImages} />
          </div>
        )}
      </div>

      {/* Tableau Pièces coupées par article & taille */}
      <div className="overflow-hidden rounded border border-gray-300 bg-white">
        <div className="flex items-center justify-between border-b border-gray-300 bg-surface px-3 py-2 text-xs">
          <span className="font-bold text-brand">✂ Pièces coupées par article & taille</span>
          <span className="font-bold text-ink">Total : <span className="text-brand">{totalCoupees}</span> pcs</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 bg-surface/50 text-[11px] font-bold text-gray-600">
                <th className="border-r border-gray-200 px-2 py-1.5">Article</th>
                <th className="border-r border-gray-200 px-2 py-1.5 w-24">Taille</th>
                <th className="px-2 py-1.5 w-24">Qté coupée</th>
                {!isDone && <th className="w-8" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {lignes.map((l, i) => (
                <tr key={i}>
                  <td className="border-r border-gray-200">
                    <input
                      disabled={isDone}
                      value={l.article}
                      onChange={(e) => updateLigne(i, 'article', e.target.value)}
                      placeholder="Nom de l'article"
                      className="w-full bg-transparent px-2 py-2 text-xs font-medium text-ink focus:bg-red-50/40 focus:outline-none"
                    />
                  </td>
                  <td className="border-r border-gray-200">
                    <input
                      disabled={isDone}
                      value={l.taille}
                      onChange={(e) => updateLigne(i, 'taille', e.target.value)}
                      placeholder="S / M / L…"
                      className="w-full bg-transparent px-2 py-2 text-xs font-semibold text-ink focus:bg-red-50/40 focus:outline-none"
                    />
                  </td>
                  <td>
                    <input
                      disabled={isDone}
                      type="number"
                      min={0}
                      value={l.quantite}
                      onChange={(e) => updateLigne(i, 'quantite', e.target.value)}
                      placeholder="0"
                      className="w-full bg-transparent px-2 py-2 text-xs font-bold text-brand focus:bg-red-50/40 focus:outline-none"
                    />
                  </td>
                  {!isDone && (
                    <td className="text-center">
                      {lignes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLignes((p) => p.filter((_, idx) => idx !== i))}
                          className="px-1.5 text-brand"
                          aria-label="Supprimer ligne"
                        >
                          ✕
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!isDone && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-surface/50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10px] font-bold text-gray-500">Ajout rapide :</span>
              {(['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'U'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() =>
                    setLignes((p) => {
                      const emptyIdx = p.findIndex((x) => !x.taille.trim() && !x.quantite.trim());
                      if (emptyIdx >= 0) {
                        return p.map((x, idx) => (idx === emptyIdx ? { ...x, article: x.article || modele, taille: sz } : x));
                      }
                      return [...p, { article: modele, taille: sz, quantite: '' }];
                    })
                  }
                  className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-ink hover:border-brand hover:text-brand"
                >
                  +{sz}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setLignes((p) => [...p, { article: modele, taille: '', quantite: '' }])}
              className="rounded border border-brand bg-white px-2.5 py-1 text-xs font-semibold text-brand"
            >
              + Ajouter article / taille
            </button>
          </div>
        )}
      </div>

      <Input
        disabled={isDone}
        value={remarqueCoupe}
        onChange={(e) => setRemarqueCoupe(e.target.value)}
        placeholder="Remarque coupe (optionnel)…"
        className="!min-h-[40px] text-xs"
      />

      {!isDone && (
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
            ✔ Terminer → Étiquetage
          </Btn>
        </div>
      )}
    </Card>
  );
}

interface Row {
  id: string; numero: string; reference: string; client: string; modele_code: string; modele_nom: string;
  quantite: number; nb_plis: number | null; status: Statut; priority: Priorite; due_date: string | null;
  assigned_to: string | null; assigne_nom: string | null; position: number;
}

function Item({ r, manager, canMove, onMove }: { r: Row; manager: boolean; canMove: { up: boolean; down: boolean }; onMove: (d: number) => void }) {
  const { profile, hasRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const row = usePatched('ordres_production', { id: r.id, priority: r.priority });
  const mine = r.assigned_to === profile?.id || (!r.assigned_to && hasRole('coupe'));
  const setPrio = async (p: Priorite) => {
    try { await updateRow('ordres_production', r.id, { priority: p }); qc.invalidateQueries({ queryKey: ['file_coupe'] }); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card className={`flex gap-3 ${r.status === 'en_cours' ? 'border-2 border-orange-400' : ''}`}>
      <div className="flex w-12 flex-col items-center justify-start gap-1">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-ink font-serif text-xl font-bold text-white">{r.position}</div>
        {manager && (<>
          <button className="h-12 w-12 rounded border text-xl disabled:opacity-30" disabled={!canMove.up} onClick={() => onMove(-1)} aria-label="Monter">▲</button>
          <button className="h-12 w-12 rounded border text-xl disabled:opacity-30" disabled={!canMove.down} onClick={() => onMove(1)} aria-label="Descendre">▼</button>
        </>)}
      </div>
      <div className="flex flex-1 flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-serif text-lg font-bold">{r.numero} <span className="text-sm font-normal text-gray-600">· {r.modele_code}</span></div>
            <div className="text-sm text-gray-700">{r.client} · {r.reference}</div>
          </div>
          <StatusBadge status={r.status} />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Qté <b>{r.quantite}</b></span>
          <span>🧵 <b>{r.nb_plis ?? '—'}</b> plis</span>
          <span className={isLate(r.due_date) ? 'font-semibold text-brand' : ''}>📅 {formatDate(r.due_date)}</span>
          <PrioTag p={row.priority} />
        </div>
        <div className="text-sm text-gray-600">👤 {r.assigne_nom ?? 'Non assigné'}</div>
        {manager && <Seg value={row.priority} onChange={setPrio} options={(Object.keys(PRIORITE_LABELS) as Priorite[]).map((p) => ({ v: p, label: PRIORITE_LABELS[p] }))} />}
        {(mine || manager) && <StatusActions id={r.id} status={r.status} />}
      </div>
    </Card>
  );
}

export default function Coupe() {
  const { session, profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const manager = !!profile && ['admin', 'responsable'].includes(profile.role);
  const [tab, setTab] = useState<'fiches' | 'file'>('fiches');
  const dp = useDateOrPeriodState();

  const { data: tasks = [], isLoading: loadingTasks } = useTachesJourOuPeriode(dp.mode, dp.date, dp.dateFrom, dp.dateTo);
  const coupeTasks = tasks.filter((t) => t.role_cible === 'coupe');
  const cmdIds = coupeTasks.map((t) => t.commande_id).filter(Boolean) as string[];
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const { data: fileData, isLoading: loadingFile } = useQuery({
    queryKey: ['file_coupe'],
    queryFn: async () => {
      const { data, error } = await supabase.from('file_coupe').select('*').order('position');
      if (error) throw error;
      return data as Row[];
    },
  });

  const move = async (id: string, dir: number) => {
    const { error } = await supabase.rpc('deplacer_coupe', { p_ordre: id, p_dir: dir });
    if (error) toast(error.message, 'err'); else qc.invalidateQueries({ queryKey: ['file_coupe'] });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          tab === 'fiches' ? (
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
            <span className="text-sm text-gray-600">{fileData?.length ?? 0} ordre(s)</span>
          )
        }
      >
        Coupe
      </PageTitle>

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'fiches', label: `Fiches Coupe (${coupeTasks.length})` },
          { v: 'file', label: `File de coupe (${fileData?.length ?? 0})` },
        ]}
      />

      {tab === 'fiches' ? (
        loadingTasks ? (
          <Spinner />
        ) : !coupeTasks.length ? (
          <Empty text="Aucune fiche Coupe prévue pour cette date." />
        ) : (
          coupeTasks.map((t) => (
            <FicheCoupeCard
              key={t.id}
              task={t}
              userId={session?.user.id ?? ''}
              cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
            />
          ))
        )
      ) : (
        <>
          <p className="text-sm text-gray-600">Ordres sortis du matelassage, classés par priorité puis rang.</p>
          {loadingFile ? <Spinner /> : !fileData?.length ? <Empty text="La file est vide" /> :
            fileData.map((r, i) => <Item key={r.id} r={r} manager={manager} canMove={{ up: i > 0, down: i < fileData.length - 1 }} onMove={(d) => move(r.id, d)} />)}
          {manager && <Btn variant="ghost" onClick={() => qc.invalidateQueries({ queryKey: ['file_coupe'] })}>↻ Actualiser</Btn>}
        </>
      )}
    </div>
  );
}
