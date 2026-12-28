import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatTailles, useCommandeImages } from '../lib/planJour';
import { hasDTF, ROLE_LABELS } from '../lib/constants';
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
  const [open, setOpen] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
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
  const titleHasClient = Boolean(client && task.titre.toLowerCase().includes(client.toLowerCase()));

  const stagePill = logosSortis
    ? { label: `✔ ${ex.dtf_logos_sortis_qte || qte || '?'} logos sortis`, cls: 'bg-green-100 text-green-800' }
    : readyForTirage
      ? { label: '📋 Tirage à sortir', cls: 'bg-indigo-600 text-white' }
      : machineStatut === 'refuse'
        ? { label: '✕ Test refusé', cls: 'bg-brand text-white' }
        : waitingValidation
          ? { label: '⏳ Attente validation', cls: 'bg-blue-100 text-blue-900' }
          : { label: '🧪 Test à sortir', cls: 'bg-amber-100 text-amber-950' };

  return (
    <Card
      className={`flex flex-col gap-2.5 border-l-4 p-3 ${
        logosSortis
          ? 'border-l-emerald-600'
          : machineStatut === 'refuse'
            ? 'border-l-brand'
            : readyForTirage
              ? 'border-l-indigo-600'
              : 'border-l-amber-500'
      }`}
    >
      {/* Ligne compacte unique (cliquable pour ouvrir/refermer) */}
      <div className="flex items-center gap-2.5">
        {articleImgs[0]?.url ? (
          <button
            type="button"
            onClick={() => setZoomUrl(articleImgs[0].url)}
            className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-surface"
            title="Agrandir photo article"
          >
            <img src={articleImgs[0].url} alt={task.titre} className="h-full w-full object-cover" loading="lazy" />
          </button>
        ) : (
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-gray-200 bg-surface text-sm text-gray-400">
            🖨
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1">
            {commandeRef && (
              <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                {commandeRef}
              </span>
            )}
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${stagePill.cls}`}>
              {stagePill.label}
            </span>
            {task.priorite === 'haute' && !logosSortis && (
              <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
                URGENT
              </span>
            )}
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${originBadge.className}`}>
              {originBadge.shortLabel}
            </span>
            {deliveryDate && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                📅 {formatDate(deliveryDate)}
              </span>
            )}
            {cmdLogos.length > 0 && (
              <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-bold text-purple-900">
                🎨 {cmdLogos.length}
              </span>
            )}
            {task.presse_assignee && (
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                🖨 {ROLE_LABELS[task.presse_assignee as PresseRole] ?? task.presse_assignee}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
            <h3 className="truncate font-serif text-sm font-bold text-ink">{task.titre}</h3>
            {!titleHasClient && client && <span className="text-[11px] font-semibold text-gray-600">{client}</span>}
            {qte > 0 && <span className="text-[11px] font-extrabold text-brand">{qte} pcs</span>}
            {ex.emplacements && <span className="text-[11px] font-semibold text-gray-600">📍 {ex.emplacements}</span>}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={`min-h-[34px] shrink-0 rounded-lg border px-2.5 text-xs font-bold transition-colors ${
            open
              ? 'border-ink bg-ink text-white'
              : 'border-gray-200 bg-surface text-ink hover:border-gray-400'
          }`}
        >
          {open ? '▴ Fermer' : '▸ Ouvrir'}
        </button>
      </div>

      {/* Corps détaillé (uniquement si ouvert) */}
      {open && (
        <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-2.5">
          {sizes && (
            <div className="text-xs text-gray-600">
              Tailles : <strong className="text-ink">{sizes}</strong>
            </div>
          )}

          {/* Palette client & Alertes changement */}
          <CommandeClientPaletteBadge commandeId={task.commande_id} />
          <CommandeAlertesChangementBlock commandeId={task.commande_id} alertes={alertesChangement} compact />

          {/* Logos joints (fichiers .ai, .pdf, .psd, .png, .jpeg…) */}
          <TaskConceptionsLogo commandeId={task.commande_id} conceptions={conceptions} />

          {/* Photos articles de la commande */}
          {articleImgs.length > 0 && (
            <div className="flex flex-col gap-1.5">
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
              {showArticlePhotos && (
                <ClearArticleImages images={articleImgs} title={task.titre} label="Photos de l'article" compact />
              )}
            </div>
          )}

          {/* Motif de refus si un précédent test a été refusé */}
          {machineStatut === 'refuse' && refusMotif && (
            <div className="rounded-lg border border-brand bg-red-50 p-2.5 text-xs text-red-950">
              <div className="font-bold text-brand">✕ Test refusé — Motif : {refusMotif}</div>
            </div>
          )}

          {/* ACTION 1 : Sortir test logo + photo */}
          {needsTest && (
            <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-surface/50 p-2.5 text-xs">
              <div className="font-bold text-ink">1. Sortie film « Test logo » &amp; Photo</div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setPhotoFile(f);
                    setPhotoPreview(f ? URL.createObjectURL(f) : null);
                  }}
                  className="min-w-0 flex-1 text-xs text-gray-700 file:mr-2 file:rounded file:border-0 file:bg-ink file:px-2.5 file:py-1.5 file:text-xs file:font-bold file:text-white"
                />
                {(photoPreview || testPhotoUrl) && (
                  <button
                    type="button"
                    onClick={() => setZoomUrl(photoPreview || testPhotoUrl)}
                    className="overflow-hidden rounded border border-gray-300 bg-white"
                  >
                    <img src={photoPreview || testPhotoUrl} alt="Aperçu test" className="h-11 w-11 object-cover" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={testNote}
                  onChange={(e) => setTestNote(e.target.value)}
                  placeholder="Remarque test (optionnel)"
                  className="!min-h-[34px] flex-1 bg-white text-xs"
                />
                <Btn
                  type="button"
                  variant="orange"
                  disabled={busy}
                  onClick={() => void handleSubmitTestLogo()}
                  className="!min-h-[36px] shrink-0 px-3 text-xs font-bold"
                >
                  {busy ? 'Envoi…' : '🧪 Envoyer test + photo'}
                </Btn>
              </div>
            </div>
          )}

          {/* En attente de validation par Responsable Impression */}
          {waitingValidation && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 p-2.5 text-xs text-blue-950">
              <div>
                <div className="font-bold">⏳ Test envoyé — en attente validation Resp. Impression</div>
                {ex.dtf_test_sortie_at && (
                  <div className="text-[11px] text-blue-800">{formatDateTime(ex.dtf_test_sortie_at)}</div>
                )}
              </div>
              {testPhotoUrl && (
                <button
                  type="button"
                  onClick={() => setZoomUrl(testPhotoUrl)}
                  className="overflow-hidden rounded border border-blue-300 bg-white"
                >
                  <img src={testPhotoUrl} alt="Photo test logo" className="h-12 w-12 object-cover" />
                </button>
              )}
            </div>
          )}

          {waitingTirageDetail && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5 text-xs text-emerald-950">
              ✔ <strong>Test validé</strong> — en attente du détail du tirage par Resp. Impression.
            </div>
          )}

          {/* ACTION 2 : Tirage reçu → Noter logos sortis */}
          {readyForTirage && (
            <div className="flex flex-col gap-2 rounded-lg border border-indigo-300 bg-indigo-50/50 p-2.5 text-xs">
              <div className="font-bold text-indigo-950">2. Tirage validé — Sortie des logos DTF</div>
              {tirageDetail && (
                <div className="rounded border border-indigo-200 bg-white px-2.5 py-1.5 font-semibold text-ink">
                  📋 {tirageDetail}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  value={sortisQte}
                  onChange={(e) => setSortisQte(e.target.value)}
                  placeholder="Qté sortis"
                  className="!min-h-[34px] w-24 bg-white text-center text-xs font-bold"
                />
                <Input
                  value={sortisNote}
                  onChange={(e) => setSortisNote(e.target.value)}
                  placeholder="Remarque tirage (optionnel)"
                  className="!min-h-[34px] flex-1 bg-white text-xs"
                />
                <Btn
                  type="button"
                  variant="green"
                  disabled={busy}
                  onClick={() => void handleConfirmLogosSortis()}
                  className="!min-h-[36px] shrink-0 px-3 text-xs font-bold"
                >
                  {busy ? '…' : '✔ Logos sortis'}
                </Btn>
              </div>
            </div>
          )}

          {/* Logos sortis confirmés */}
          {logosSortis && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-950">
              <div>
                <strong>✔ {ex.dtf_logos_sortis_qte || qte || '?'} logo(s) sorti(s)</strong>
                {ex.dtf_logos_sortis_note && <span> — {ex.dtf_logos_sortis_note}</span>}
              </div>
              {ex.dtf_logos_sortis_at && (
                <span className="text-[11px] text-emerald-800">{formatDateTime(ex.dtf_logos_sortis_at)}</span>
              )}
            </div>
          )}

          {/* Notes commande repliées par défaut */}
          <div className="border-t border-gray-100 pt-1.5">
            <button
              type="button"
              onClick={() => setShowNotes((v) => !v)}
              className="text-[11px] font-semibold text-gray-500 hover:text-ink"
            >
              {showNotes ? '▾ Masquer notes & consignes' : '▸ Notes & consignes'}
            </button>
            {showNotes && (
              <div className="mt-2">
                <HighlightedNotesBlock commandeId={task.commande_id} tacheId={task.id} legacyNote={task.instructions} collapseLegacy />
              </div>
            )}
          </div>
        </div>
      )}

      {zoomUrl && <ImageLightbox url={zoomUrl} titre={commandeRef || task.titre} onClose={() => setZoomUrl(null)} />}
    </Card>
  );
}

export default function MachineDtf() {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'a_traiter' | 'en_attente' | 'logos' | 'termines'>('a_traiter');
  const [actionFilter, setActionFilter] = useState<'all' | 'tirage' | 'test'>('all');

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
  const { data: alertesByCmd = {} } = useAlertesChangementMap(cmdIds);
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  // Priorité dans "À traiter" : 1) Tirage à sortir, 2) Test refusé, 3) Test à sortir
  const aTraiterAll = useMemo(() => {
    const list = dtfQueue.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      const ms = ex.dtf_machine_statut || '';
      return (
        t.statut !== 'termine' &&
        ex.dtf_lancement_logo !== '1' &&
        ms !== 'test_pret' &&
        ms !== 'valide'
      );
    });
    const rank = (t: TacheJour) => {
      const ms = t.tache_details?.extras?.dtf_machine_statut || '';
      if (ms === 'tirage_envoye') return 0;
      if (ms === 'refuse') return 1;
      return 2;
    };
    return [...list].sort((a, b) => rank(a) - rank(b));
  }, [dtfQueue]);

  const tirageCount = useMemo(
    () => aTraiterAll.filter((t) => (t.tache_details?.extras?.dtf_machine_statut || '') === 'tirage_envoye').length,
    [aTraiterAll],
  );
  const testCount = aTraiterAll.length - tirageCount;

  const aTraiter = useMemo(() => {
    if (actionFilter === 'tirage') {
      return aTraiterAll.filter((t) => (t.tache_details?.extras?.dtf_machine_statut || '') === 'tirage_envoye');
    }
    if (actionFilter === 'test') {
      return aTraiterAll.filter((t) => (t.tache_details?.extras?.dtf_machine_statut || '') !== 'tirage_envoye');
    }
    return aTraiterAll;
  }, [aTraiterAll, actionFilter]);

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
    <div className="flex flex-col gap-3 pb-8">
      <PageTitle>Responsable Machine DTF</PageTitle>

      {/* Barre d'onglets unique + recherche */}
      <div className="flex flex-col gap-2 rounded-xl border border-gray-200 bg-white p-2.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {([
              { key: 'a_traiter', label: 'À traiter', count: aTraiterAll.length, activeCls: 'bg-brand text-white' },
              { key: 'en_attente', label: 'Attente validation', count: enAttente.length, activeCls: 'bg-blue-700 text-white' },
              { key: 'logos', label: '🎨 Logos reçus', count: conceptions.length, activeCls: 'bg-purple-700 text-white' },
              { key: 'termines', label: 'Logos sortis', count: termines.length, activeCls: 'bg-green-700 text-white' },
            ] as const).map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setTab(item.key);
                    setActionFilter('all');
                  }}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors ${
                    active
                      ? `${item.activeCls} shadow-sm`
                      : 'border border-gray-200 bg-surface/60 text-ink hover:border-gray-400'
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${
                      active ? 'bg-white/20 text-white' : 'bg-white text-ink'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
          {tab !== 'logos' && (
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher commande, client, article…"
              className="!min-h-[36px] w-full text-xs sm:w-64"
            />
          )}
        </div>

        {/* Sous-filtre rapide dans À traiter */}
        {tab === 'a_traiter' && tirageCount > 0 && testCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-2">
            {([
              ['all', `Toutes (${aTraiterAll.length})`],
              ['tirage', `📋 Tirage à sortir (${tirageCount})`],
              ['test', `🧪 Test à sortir (${testCount})`],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setActionFilter(v)}
                className={`min-h-[28px] rounded-full border px-2.5 text-[11px] font-bold transition-colors ${
                  actionFilter === v
                    ? 'border-ink bg-ink text-white'
                    : 'border-gray-200 bg-white text-gray-700 hover:border-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <Spinner />
      ) : tab === 'logos' ? (
        conceptions.length === 0 ? (
          <Empty text="Aucune conception logo DTF reçue." />
        ) : (
          <StandaloneConceptionsLogoPanel
            conceptions={conceptions}
            title="🎨 Conceptions logo DTF reçues"
          />
        )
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
        <div className="flex flex-col gap-2">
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
