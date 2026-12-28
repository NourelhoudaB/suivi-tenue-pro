import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatTailles, useCommandeImages } from '../lib/planJour';
import { hasDTF, ROLE_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import { formatDate, formatDateTime, matchesOrderSearch } from '../lib/format';
import { getTaskDeliveryDate, getTaskOriginBadge, sortPersoTasks } from '../lib/impressionSort';
import type { CommandeAlerteChangement, ConceptionLogo, PresseRole, TacheJour, TaskImage } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ClearArticleImages, ImageLightbox, uploadToTaskImages } from '../components/ImagePicker';
import { HighlightedNotesBlock, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import {
  buildTirageSummaryFromLogos,
  StandaloneConceptionsLogoPanel,
  TaskConceptionsLogo,
  useConceptionsLogoByDestination,
} from '../components/ConceptionsLogoBlock';
import { CommandeClientPaletteBadge } from '../components/ClientPaletteBlock';
import { CommandeAlertesChangementBlock, useAlertesChangementMap } from '../components/CommandeAlertesChangementBlock';
import { useToast } from '../components/Toast';

type DtfMachineStatus =
  | 'envoye_test'
  | 'test_pret'
  | 'refuse'
  | 'valide'
  | 'tirage_envoye'
  | 'logos_prets'
  | '';

interface DtfTestHistoryEntry {
  tentative: number;
  photo_url?: string;
  note?: string;
  test_at?: string;
  statut: 'soumis' | 'valide' | 'refuse';
  motif_refus?: string;
  decision_at?: string;
}

function parseDtfHistory(raw?: string): DtfTestHistoryEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function MachineDtfTaskCard({
  task,
  conceptions,
  alertesChangement,
  cmdImages,
}: {
  task: TacheJour;
  conceptions: ConceptionLogo[];
  alertesChangement?: CommandeAlerteChangement[];
  cmdImages?: TaskImage[];
}) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const client = ex.client_nom || task.commandes?.clients?.nom || '';
  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const sizes = formatTailles(d?.tailles);
  const qte = d?.quantite_prevue ?? (d?.tailles ?? []).reduce((s, t) => s + (Number(t.quantite) || 0), 0);
  const originBadge = getTaskOriginBadge(task);
  const deliveryDate = getTaskDeliveryDate(task);
  const machineStatut = (ex.dtf_machine_statut || '') as DtfMachineStatus;
  const testValidated = ex.dtf_validation_logo === '1';
  const logosSortis = ex.dtf_lancement_logo === '1';
  const refusMotif = ex.dtf_refus_motif || '';
  const testPhotoUrl = ex.dtf_test_photo_url || '';
  const history = useMemo(() => parseDtfHistory(ex.dtf_test_historique), [ex.dtf_test_historique]);

  const cmdLogos = useMemo(
    () => (task.commande_id ? conceptions.filter((c) => c.commande_id === task.commande_id) : []),
    [task.commande_id, conceptions],
  );
  const autoTirage = useMemo(() => buildTirageSummaryFromLogos(cmdLogos), [cmdLogos]);
  const tirageDetail = ex.dtf_tirage_detail || autoTirage;

  const [testNote, setTestNote] = useState(ex.dtf_test_note ?? '');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [sortisQte, setSortisQte] = useState(ex.dtf_logos_sortis_qte || (qte > 0 ? String(qte) : ''));
  const [sortisNote, setSortisNote] = useState(ex.dtf_logos_sortis_note ?? '');
  const [busy, setBusy] = useState(false);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [showArticlePhotos, setShowArticlePhotos] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const articleImgs = useMemo(() => {
    const seen = new Set<string>();
    const out: { source: TaskImage['source']; url: string; titre: string; produit_url: string | null }[] = [];
    for (const im of [...(task.task_images ?? []), ...(cmdImages ?? [])]) {
      if (!im?.url || seen.has(im.url)) continue;
      seen.add(im.url);
      out.push({ source: im.source, url: im.url, titre: im.titre || task.titre, produit_url: im.produit_url });
    }
    return out;
  }, [task.task_images, cmdImages, task.titre]);

  async function notifyRoles(roles: string[], type: string, titre: string, corps: string, lien: string) {
    try {
      await supabase.rpc('notifier_roles_app', {
        p_roles: roles,
        p_type: type,
        p_titre: titre,
        p_corps: corps,
        p_lien: lien,
      });
    } catch {
      // non bloquant
    }
  }

  async function saveExtras(nextExtras: Record<string, string>) {
    const { error } = await supabase.from('tache_details').upsert(
      {
        tache_id: task.id,
        tissu_ref: d?.tissu_ref ?? '',
        tissu_couleur: d?.tissu_couleur ?? '',
        tissu_dispo_m: d?.tissu_dispo_m ?? null,
        laize_cm: d?.laize_cm ?? null,
        nb_plis: d?.nb_plis ?? null,
        fournisseur: d?.fournisseur ?? '',
        longueur_matelas: d?.longueur_matelas ?? null,
        lot: d?.lot ?? '',
        tailles: d?.tailles ?? [],
        quantite_prevue: d?.quantite_prevue ?? 0,
        extras: nextExtras,
      },
      { onConflict: 'tache_id' },
    );
    if (error) throw new Error(error.message);
  }

  async function handleSubmitTestLogo() {
    if (!photoFile && !testPhotoUrl) {
      toast('Ajoutez une photo du film DTF "test logo" avant d’alerter Responsable Impression', 'err');
      return;
    }
    setBusy(true);
    try {
      let uploadedUrl = testPhotoUrl;
      if (photoFile) {
        uploadedUrl = await uploadToTaskImages(photoFile, 'dtf-tests');
      }
      const nowIso = new Date().toISOString();
      const tentative = (parseInt(ex.dtf_test_tentative || '0', 10) || 0) + 1;
      const nextHistory: DtfTestHistoryEntry[] = [
        ...history,
        {
          tentative,
          photo_url: uploadedUrl,
          note: testNote.trim(),
          test_at: nowIso,
          statut: 'soumis',
        },
      ];
      const nextExtras: Record<string, string> = {
        ...ex,
        dtf_test_logo: '1',
        dtf_validation_logo: '',
        dtf_machine_statut: 'test_pret',
        dtf_test_photo_url: uploadedUrl,
        dtf_test_note: testNote.trim(),
        dtf_test_sortie_at: nowIso,
        dtf_test_tentative: String(tentative),
        dtf_refus_motif: '',
        dtf_test_historique: JSON.stringify(nextHistory),
      };
      await saveExtras(nextExtras);

      await notifyRoles(
        ['responsable_impression'],
        'dtf_test_pret',
        `🧪 Film DTF "test logo" prêt (${commandeRef || task.titre})`,
        `${profile?.full_name || 'Responsable Machine DTF'} a sorti le test logo #${tentative} avec photo. Validation attendue.`,
        '/etape/impression',
      );
      await recordLastUpdate(
        task.commande_id,
        task.id,
        `Machine DTF : sortie film "test logo" (#${tentative}) avec photo → alerte Resp. Impression`,
      );
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setPhotoFile(null);
      setPhotoPreview(null);
      if (photoInputRef.current) photoInputRef.current.value = '';
      toast('Sortie test logo + photo enregistrée et Responsable Impression alerté ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur envoi test logo', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmLogosSortis() {
    const qtyVal = parseInt(sortisQte, 10) || 0;
    if (qtyVal <= 0) {
      toast('Indiquez le nombre de logos sortis (> 0)', 'err');
      return;
    }
    setBusy(true);
    try {
      const nowIso = new Date().toISOString();
      const nextExtras: Record<string, string> = {
        ...ex,
        dtf_lancement_logo: '1',
        dtf_machine_statut: 'logos_prets',
        dtf_logos_sortis_qte: String(qtyVal),
        dtf_logos_sortis_note: sortisNote.trim(),
        dtf_logos_sortis_at: nowIso,
      };
      await saveExtras(nextExtras);

      const targetRoles = ['responsable_impression'];
      if (task.presse_assignee && ['presse_1', 'presse_2', 'presse_3'].includes(task.presse_assignee)) {
        targetRoles.push(task.presse_assignee);
      }
      await notifyRoles(
        targetRoles,
        'dtf_logos_sortis',
        `✔ Logos DTF sortis (${commandeRef || task.titre})`,
        `${qtyVal} logo(s) sorti(s) par Machine DTF${sortisNote.trim() ? ` — ${sortisNote.trim()}` : ''}. Les presses peuvent démarrer.`,
        '/etape/impression',
      );
      await recordLastUpdate(
        task.commande_id,
        task.id,
        `Machine DTF : ${qtyVal} logo(s) sorti(s) → alerte Resp. Impression`,
      );
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(`Logos sortis (${qtyVal}) enregistrés — Responsable Impression alerté ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur enregistrement sortie logos', 'err');
    } finally {
      setBusy(false);
    }
  }

  const needsTest = !testValidated && machineStatut !== 'test_pret';
  const waitingValidation = !testValidated && machineStatut === 'test_pret';
  const waitingTirageDetail = testValidated && !logosSortis && machineStatut !== 'tirage_envoye';
  const readyForTirage = testValidated && !logosSortis && machineStatut === 'tirage_envoye';

  return (
    <Card
      className={`flex flex-col gap-3 border-l-4 p-4 ${
        logosSortis
          ? 'border-l-emerald-600 bg-emerald-50/20'
          : machineStatut === 'refuse'
            ? 'border-l-brand bg-red-50/20'
            : readyForTirage
              ? 'border-l-indigo-600'
              : 'border-l-amber-500'
      }`}
    >
      {/* En-tête : Origine + Priorité + Urgence + Livraison + Statut */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {commandeRef && (
              <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                {commandeRef}
              </span>
            )}
            <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${originBadge.className}`}>
              {originBadge.label}
            </span>
            {task.priorite === 'haute' && (
              <span className="rounded bg-brand px-2 py-0.5 text-[11px] font-extrabold uppercase text-white">
                🔥 Urgent
              </span>
            )}
            {deliveryDate && (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                📅 Livr. {formatDate(deliveryDate)}
              </span>
            )}
            <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${STATUT_JOUR_CLASSES[task.statut]}`}>
              {STATUT_JOUR_LABELS[task.statut]}
            </span>
            {task.presse_assignee && (
              <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-950">
                🖨 {ROLE_LABELS[task.presse_assignee as PresseRole] ?? task.presse_assignee}
              </span>
            )}
          </div>
          <h3 className="mt-1.5 font-serif text-base font-bold text-ink">{task.titre}</h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-700">
            {client && <span>Client : <strong>{client}</strong></span>}
            {qte > 0 && <span>Qté : <strong className="text-brand">{qte} pcs</strong></span>}
            {sizes && <span>Tailles : <strong>{sizes}</strong></span>}
            {ex.emplacements && <span className="font-semibold text-brand">📍 {ex.emplacements}</span>}
          </div>
        </div>
      </div>

      {/* Palette de couleurs du client */}
      <CommandeClientPaletteBadge commandeId={task.commande_id} />

      {/* Alertes de changement */}
      <CommandeAlertesChangementBlock commandeId={task.commande_id} alertes={alertesChangement} compact />

      {/* Logos joints par Graphistes / Commerciaux (avec emplacements & quantités par taille) */}
      <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />

      {/* Images des articles de la commande */}
      {articleImgs.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {articleImgs.slice(0, 4).map((im, i) => (
                <button
                  key={`${im.url}-${i}`}
                  type="button"
                  onClick={() => setZoomUrl(im.url)}
                  className="h-12 w-12 overflow-hidden rounded-lg border border-gray-200 bg-surface hover:border-brand"
                  title={im.titre}
                >
                  <img src={im.url} alt={im.titre} className="h-full w-full object-cover" loading="lazy" />
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowArticlePhotos((v) => !v)}
                className="text-[11px] font-bold text-gray-600 hover:text-brand"
              >
                {showArticlePhotos ? '▾ Masquer galerie' : `🖼 Photos article (${articleImgs.length})`}
              </button>
            </div>
          </div>
          {showArticlePhotos && (
            <ClearArticleImages images={articleImgs} title={task.titre} label="Photos de l'article" compact />
          )}
        </div>
      )}

      {/* Motif de refus si un précédent test a été refusé */}
      {machineStatut === 'refuse' && refusMotif && (
        <div className="rounded-lg border-2 border-brand bg-red-50 p-3 text-xs text-red-950">
          <div className="font-extrabold uppercase text-brand">✕ Test logo refusé par Responsable Impression</div>
          <div className="mt-1 font-semibold">Motif : {refusMotif}</div>
          <div className="mt-1 text-[11px] text-red-800">
            Effectuez un nouveau test, ajoutez la nouvelle photo et renvoyez pour validation.
          </div>
        </div>
      )}

      {/* ÉTAPE 1 : Test logo + photo */}
      {needsTest && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-amber-300 bg-amber-50/50 p-3 text-xs">
          <div className="text-sm font-bold text-amber-950">
            1. Sortie film DTF « Test logo » &amp; Photo
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-bold text-gray-700">
              Photo du test logo * (obligatoire pour validation)
            </label>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setPhotoFile(f);
                setPhotoPreview(f ? URL.createObjectURL(f) : null);
              }}
              className="block w-full text-xs text-gray-700 file:mr-2 file:rounded file:border-0 file:bg-ink file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white"
            />
            {(photoPreview || testPhotoUrl) && (
              <button
                type="button"
                onClick={() => setZoomUrl(photoPreview || testPhotoUrl)}
                className="mt-2 inline-block overflow-hidden rounded-lg border border-gray-300 bg-white"
              >
                <img
                  src={photoPreview || testPhotoUrl}
                  alt="Aperçu test logo"
                  className="h-24 w-24 object-cover"
                />
              </button>
            )}
          </div>
          <Input
            value={testNote}
            onChange={(e) => setTestNote(e.target.value)}
            placeholder="Remarque sur le test logo (couleurs, réglage, film…)"
            className="!min-h-[38px] bg-white text-xs"
          />
          <Btn
            type="button"
            variant="orange"
            disabled={busy}
            onClick={() => void handleSubmitTestLogo()}
            className="!min-h-[42px] text-xs font-bold"
          >
            {busy ? 'Envoi en cours…' : '🧪 Noter sortie "Test logo" + alerter Resp. Impression'}
          </Btn>
        </div>
      )}

      {/* En attente de validation par Responsable Impression */}
      {waitingValidation && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-950">
          <div>
            <div className="font-bold">⏳ Test logo envoyé — en attente de validation par Responsable Impression</div>
            {ex.dtf_test_sortie_at && (
              <div className="text-[11px] text-blue-800">Envoyé le {formatDateTime(ex.dtf_test_sortie_at)}</div>
            )}
          </div>
          {testPhotoUrl && (
            <button
              type="button"
              onClick={() => setZoomUrl(testPhotoUrl)}
              className="overflow-hidden rounded-lg border border-blue-300 bg-white"
            >
              <img src={testPhotoUrl} alt="Photo test logo" className="h-14 w-14 object-cover" />
            </button>
          )}
        </div>
      )}

      {/* Validé, en attente du détail du tirage */}
      {waitingTirageDetail && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-950">
          ✔ <strong>Test logo validé</strong> — en attente de l&apos;envoi du détail du tirage par Responsable Impression.
        </div>
      )}

      {/* ÉTAPE 3 : Tirage envoyé → Noter les logos sortis */}
      {readyForTirage && (
        <div className="flex flex-col gap-2.5 rounded-xl border-2 border-indigo-400 bg-indigo-50/50 p-3 text-xs">
          <div className="text-sm font-bold text-indigo-950">
            3. Détail du tirage reçu — Sortie des logos DTF
          </div>
          {tirageDetail && (
            <div className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs font-semibold text-ink">
              📋 Détail du tirage : {tirageDetail}
            </div>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-gray-700">Nombre de logos sortis *</label>
              <Input
                type="number"
                min={1}
                value={sortisQte}
                onChange={(e) => setSortisQte(e.target.value)}
                placeholder="Ex: 25"
                className="!min-h-[38px] bg-white text-xs font-bold"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-bold text-gray-700">Remarque tirage (optionnel)</label>
              <Input
                value={sortisNote}
                onChange={(e) => setSortisNote(e.target.value)}
                placeholder="Ex: 15× 10cm + 10× 25cm prêts…"
                className="!min-h-[38px] bg-white text-xs"
              />
            </div>
          </div>
          <Btn
            type="button"
            variant="green"
            disabled={busy}
            onClick={() => void handleConfirmLogosSortis()}
            className="!min-h-[42px] text-xs font-bold"
          >
            {busy ? 'Enregistrement…' : '✔ Noter les logos sortis & alerter Resp. Impression'}
          </Btn>
        </div>
      )}

      {/* Logos sortis confirmés */}
      {logosSortis && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-950">
          <div>
            <strong>✔ Logos DTF sortis ({ex.dtf_logos_sortis_qte || qte || '?'} pcs)</strong>
            {ex.dtf_logos_sortis_note && <span> — {ex.dtf_logos_sortis_note}</span>}
            {ex.dtf_logos_sortis_at && (
              <div className="text-[11px] text-emerald-800">Confirmé le {formatDateTime(ex.dtf_logos_sortis_at)}</div>
            )}
          </div>
          <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
            Prêt pour Presse
          </span>
        </div>
      )}

      {/* Notes commande */}
      <HighlightedNotesBlock commandeId={task.commande_id} tacheId={task.id} legacyNote={task.instructions} collapseLegacy />

      {zoomUrl && <ImageLightbox url={zoomUrl} titre={`Test logo ${commandeRef || task.titre}`} onClose={() => setZoomUrl(null)} />}
    </Card>
  );
}

export default function MachineDtf() {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'a_traiter' | 'en_attente' | 'termines'>('a_traiter');
  const [showLogosPanel, setShowLogosPanel] = useState(true);

  const { data: rawTasks = [], isLoading } = useQuery({
    queryKey: ['taches_jour', 'machine_dtf'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('*, tache_details(*), task_images(*), commandes(reference, date_livraison, clients(nom))')
        .or('role_cible.in.(responsable_impression,responsable_machine_dtf,presse_1,presse_2,presse_3),presse_assignee.in.(presse_1,presse_2,presse_3)')
        .order('created_at', { ascending: false })
        .limit(250);
      if (error) throw error;
      return (data ?? []) as unknown as TacheJour[];
    },
  });

  const { data: conceptions = [] } = useConceptionsLogoByDestination('impression');

  const dtfQueue = useMemo(() => {
    const list = rawTasks.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      const marquage = ex.type_marquage;
      if (marquage && !hasDTF(marquage)) return false;
      // Exclure les tâches déjà terminées sans passage Machine DTF
      if (t.statut === 'termine' && ex.dtf_lancement_logo !== '1') return false;
      if (!search.trim()) return true;
      return matchesOrderSearch(search, [
        t.titre,
        t.modele,
        ex.commande_ref,
        t.commandes?.reference,
        ex.client_nom,
        t.commandes?.clients?.nom,
        ex.emplacements,
      ]);
    });
    return sortPersoTasks(list);
  }, [rawTasks, search]);

  const cmdIds = useMemo(
    () => [...new Set(dtfQueue.map((t) => t.commande_id).filter(Boolean) as string[])],
    [dtfQueue],
  );
  const taskCmdIds = useMemo(() => new Set(cmdIds), [cmdIds]);
  const standaloneLogosCount = useMemo(
    () => conceptions.filter((c) => !c.commande_id || !taskCmdIds.has(c.commande_id)).length,
    [conceptions, taskCmdIds],
  );
  const { data: alertesByCmd = {} } = useAlertesChangementMap(cmdIds);
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const aTraiter = useMemo(
    () =>
      dtfQueue.filter((t) => {
        const ex = t.tache_details?.extras ?? {};
        const ms = ex.dtf_machine_statut || '';
        return (
          t.statut !== 'termine' &&
          ex.dtf_lancement_logo !== '1' &&
          ms !== 'test_pret' &&
          ms !== 'valide'
        );
      }),
    [dtfQueue],
  );

  const enAttente = useMemo(
    () =>
      dtfQueue.filter((t) => {
        const ex = t.tache_details?.extras ?? {};
        const ms = ex.dtf_machine_statut || '';
        return ex.dtf_lancement_logo !== '1' && (ms === 'test_pret' || ms === 'valide');
      }),
    [dtfQueue],
  );

  const termines = useMemo(
    () => dtfQueue.filter((t) => (t.tache_details?.extras?.dtf_lancement_logo ?? '') === '1'),
    [dtfQueue],
  );

  const displayed = tab === 'a_traiter' ? aTraiter : tab === 'en_attente' ? enAttente : termines;

  return (
    <div className="flex flex-col gap-4 pb-8">
      <PageTitle>Responsable Machine DTF</PageTitle>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {([
            ['a_traiter', `À traiter (${aTraiter.length})`],
            ['en_attente', `Attente Resp. Impression (${enAttente.length})`],
            ['termines', `Logos sortis (${termines.length})`],
          ] as const).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-bold transition-colors ${
                tab === k
                  ? 'bg-brand text-white shadow-sm'
                  : 'border border-gray-200 bg-white text-ink hover:border-brand'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher commande, client, article…"
          className="!min-h-[38px] w-full text-xs sm:w-64"
        />
      </div>

      {standaloneLogosCount > 0 && (
        <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3">
          <button
            type="button"
            onClick={() => setShowLogosPanel((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left text-sm font-bold text-purple-950"
          >
            <span>🎨 Conceptions logo DTF reçues du Graphiste</span>
            <span className="flex items-center gap-2">
              <span className="rounded-full bg-purple-700 px-2.5 py-0.5 text-xs font-extrabold text-white">
                {standaloneLogosCount}
              </span>
              <span className="text-xs font-semibold">{showLogosPanel ? 'Masquer ▴' : 'Voir ▾'}</span>
            </span>
          </button>
          {showLogosPanel && (
            <div className="mt-3">
              <StandaloneConceptionsLogoPanel
                conceptions={conceptions}
                excludeCommandeIds={taskCmdIds}
                title="🎨 Conceptions logo DTF reçues du Graphiste"
              />
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <Spinner />
      ) : displayed.length === 0 ? (
        <Empty
          text={
            tab === 'a_traiter'
              ? 'Aucune commande en attente sur la machine DTF.'
              : tab === 'en_attente'
                ? 'Aucun test en attente de validation.'
                : 'Aucun tirage terminé.'
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {displayed.map((t) => (
            <MachineDtfTaskCard
              key={t.id}
              task={t}
              conceptions={conceptions}
              alertesChangement={t.commande_id ? alertesByCmd[t.commande_id] : undefined}
              cmdImages={t.commande_id ? imagesByCmd?.[t.commande_id] : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
