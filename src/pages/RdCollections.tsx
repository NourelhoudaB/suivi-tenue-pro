import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import type { EtapeRdVersion, RdCollection, RdCollectionVersion } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Spinner } from '../components/ui';
import { ImageLightbox, uploadLogoFile, uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

const ETAPE_LABELS: Record<EtapeRdVersion, string> = {
  tentative: '1. Tentative R&D',
  trace: '2. Création de tracé',
  chaine_rd: '3. Chaîne R&D (Échantillon)',
  en_attente_validation: '4. En attente validation Manager',
  valide_tete_serie: 'Validé → Tête de série',
  refuse: 'Refusé — Nouvelle version requise',
};

const ETAPE_CLASSES: Record<EtapeRdVersion, string> = {
  tentative: 'border-gray-300 bg-gray-100 text-gray-800',
  trace: 'border-blue-300 bg-blue-50 text-blue-900',
  chaine_rd: 'border-amber-300 bg-amber-50 text-amber-900',
  en_attente_validation: 'border-purple-300 bg-purple-50 text-purple-900',
  valide_tete_serie: 'border-green-500 bg-green-100 text-green-900',
  refuse: 'border-red-300 bg-red-50 text-brand',
};

const PIPELINE_STEPS: { k: EtapeRdVersion; label: string }[] = [
  { k: 'tentative', label: 'Tentative' },
  { k: 'trace', label: 'Tracé' },
  { k: 'chaine_rd', label: 'Chaîne R&D' },
  { k: 'en_attente_validation', label: 'Validation Manager' },
];

function stepIndex(etape: EtapeRdVersion): number {
  if (etape === 'valide_tete_serie') return 4;
  if (etape === 'refuse') return 3;
  return PIPELINE_STEPS.findIndex((s) => s.k === etape);
}

function CollectionCard({
  col,
  isManager,
  isRd,
  userName,
  onZoom,
}: {
  col: RdCollection;
  isManager: boolean;
  isRd: boolean;
  userName: string;
  onZoom: (img: { url: string; titre: string }) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const versions = useMemo(
    () => [...(col.rd_collection_versions ?? [])].sort((a, b) => b.version_num - a.version_num),
    [col.rd_collection_versions],
  );
  const latest: RdCollectionVersion | undefined = versions[0];
  const det = latest?.details ?? {};

  const [tissu, setTissu] = useState(det.tissu ?? '');
  const [couleur, setCouleur] = useState(det.couleur ?? '');
  const [tailles, setTailles] = useState(det.tailles ?? '');
  const [refPatron, setRefPatron] = useState(det.ref_patron ?? '');
  const [notesRd, setNotesRd] = useState(latest?.notes_rd ?? '');
  const [remarqueMgr, setRemarqueMgr] = useState('');
  const [uploadingSample, setUploadingSample] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  useEffect(() => {
    const d = latest?.details ?? {};
    setTissu(d.tissu ?? '');
    setCouleur(d.couleur ?? '');
    setTailles(d.tailles ?? '');
    setRefPatron(d.ref_patron ?? '');
    setNotesRd(latest?.notes_rd ?? '');
  }, [latest?.id]);

  const canActRd = isRd || isManager;

  const createVersion = useMutation({
    mutationFn: async () => {
      const nextNum = (col.current_version || 0) + 1;
      const prevDet = latest?.details ?? {};
      const { error: vErr } = await supabase.from('rd_collection_versions').insert({
        collection_id: col.id,
        version_num: nextNum,
        etape: 'tentative',
        notes_rd: '',
        details: {
          tissu: prevDet.tissu ?? '',
          couleur: prevDet.couleur ?? '',
          tailles: prevDet.tailles ?? '',
          ref_patron: prevDet.ref_patron ?? '',
        },
      });
      if (vErr) throw vErr;
      const { error: cErr } = await supabase
        .from('rd_collections')
        .update({ statut: 'en_cours', current_version: nextNum, updated_at: new Date().toISOString() })
        .eq('id', col.id);
      if (cErr) throw cErr;
      return nextNum;
    },
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ['rd_collections'] });
      toast(`Tentative V${v} créée ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const saveOrAdvanceVersion = useMutation({
    mutationFn: async ({
      versionId,
      nextEtape,
      mgrNote,
    }: {
      versionId: string;
      nextEtape?: EtapeRdVersion;
      mgrNote?: string;
    }) => {
      const nextDetails: Record<string, string> = {
        ...(latest?.details ?? {}),
        tissu: tissu.trim(),
        couleur: couleur.trim(),
        tailles: tailles.trim(),
        ref_patron: refPatron.trim(),
      };
      const patch: Record<string, unknown> = {
        notes_rd: notesRd.trim(),
        details: nextDetails,
        updated_at: new Date().toISOString(),
      };
      if (nextEtape) patch.etape = nextEtape;
      if (mgrNote !== undefined) patch.remarque_manager = mgrNote.trim();

      const { error } = await supabase.from('rd_collection_versions').update(patch).eq('id', versionId);
      if (error) throw error;

      if (nextEtape === 'valide_tete_serie') {
        await supabase
          .from('rd_collections')
          .update({
            statut: 'tete_de_serie',
            validated_at: new Date().toISOString(),
            validated_by_name: userName || 'Manager',
            updated_at: new Date().toISOString(),
          })
          .eq('id', col.id);
        await supabase.rpc('notifier_rd_collection', {
          p_action: 'valide_tete_serie',
          p_titre: `${col.titre} (V${latest?.version_num ?? 1})`,
          p_message: mgrNote?.trim() || 'Échantillon validé → Accord création Tête de série',
        });
      } else if (nextEtape === 'refuse') {
        await supabase.rpc('notifier_rd_collection', {
          p_action: 'refuse',
          p_titre: `${col.titre} (V${latest?.version_num ?? 1})`,
          p_message: mgrNote?.trim() || 'À reprendre : créer une nouvelle version',
        });
      } else if (nextEtape === 'trace') {
        await supabase.rpc('notifier_rd_collection', {
          p_action: 'vers_trace',
          p_titre: `${col.titre} (V${latest?.version_num ?? 1})`,
          p_message: notesRd.trim() || 'Tentative R&D passée en création de tracé',
        });
      } else if (nextEtape === 'en_attente_validation') {
        await supabase.rpc('notifier_rd_collection', {
          p_action: 'demande_validation',
          p_titre: `${col.titre} (V${latest?.version_num ?? 1})`,
          p_message: notesRd.trim() || 'Échantillon prêt — validation Manager demandée pour accord tête de série',
        });
      }
      return nextEtape;
    },
    onSuccess: (nextEtape) => {
      setRemarqueMgr('');
      qc.invalidateQueries({ queryKey: ['rd_collections'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(
        nextEtape === 'en_attente_validation'
          ? 'Échantillon soumis au Manager pour validation ✔'
          : nextEtape === 'valide_tete_serie'
            ? 'Accord Tête de série validé ✔'
            : nextEtape === 'refuse'
              ? 'Refus enregistré — R&D notifié pour nouvelle version'
              : nextEtape
                ? 'Étape mise à jour ✔'
                : 'Détails R&D enregistrés ✔',
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  async function handleSamplePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !latest) return;
    setUploadingSample(true);
    try {
      const url = await uploadToTaskImages(file, 'rd-samples');
      await supabase
        .from('rd_collection_versions')
        .update({ photo_echantillon_url: url, updated_at: new Date().toISOString() })
        .eq('id', latest.id);
      qc.invalidateQueries({ queryKey: ['rd_collections'] });
      toast('Photo échantillon ajoutée ✔', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload', 'err');
    } finally {
      setUploadingSample(false);
    }
  }

  async function handleTechFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !latest) return;
    setUploadingDoc(true);
    try {
      const up = await uploadLogoFile(file, 'rd-docs');
      const nextDetails: Record<string, string> = {
        ...(latest.details ?? {}),
        tissu: tissu.trim(),
        couleur: couleur.trim(),
        tailles: tailles.trim(),
        ref_patron: refPatron.trim(),
        fichier_url: up.url,
        fichier_nom: up.fileName,
      };
      await supabase
        .from('rd_collection_versions')
        .update({ details: nextDetails, updated_at: new Date().toISOString() })
        .eq('id', latest.id);
      qc.invalidateQueries({ queryKey: ['rd_collections'] });
      toast(`Fichier « ${up.fileName} » joint ✔`, 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload fichier', 'err');
    } finally {
      setUploadingDoc(false);
    }
  }

  const curIdx = latest ? stepIndex(latest.etape) : -1;
  const isEditableRd = canActRd && latest && ['tentative', 'trace', 'chaine_rd'].includes(latest.etape);

  return (
    <Card className="flex flex-col gap-4">
      {/* En-tête collection + image de référence */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {col.image_url && (
            <button
              type="button"
              onClick={() => onZoom({ url: col.image_url, titre: col.titre })}
              className="h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-surface"
              title="Agrandir l'image de référence"
            >
              <img src={col.image_url} alt={col.titre} className="h-full w-full object-cover" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-serif text-base font-bold text-ink">{col.titre}</h2>
              {col.statut === 'tete_de_serie' ? (
                <span className="rounded-full bg-green-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                  ✔ Accord Tête de série
                </span>
              ) : latest ? (
                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${ETAPE_CLASSES[latest.etape]}`}>
                  V{latest.version_num} · {ETAPE_LABELS[latest.etape]}
                </span>
              ) : (
                <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                  Nouvelle demande Manager
                </span>
              )}
            </div>
            {col.description && <p className="mt-1 text-xs text-gray-600">{col.description}</p>}
            <div className="mt-1 text-[11px] text-gray-400">
              Créée par {col.created_by_name || 'Manager'} · {formatDateTime(col.created_at)}
              {col.validated_at && (
                <span className="ml-2 font-semibold text-green-700">
                  · Validée par {col.validated_by_name || 'Manager'} le {formatDateTime(col.validated_at)}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Aucune tentative encore : bouton Démarrer V1 */}
      {!latest && canActRd && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-gray-300 bg-surface/60 p-3">
          <span className="text-xs font-medium text-gray-600">
            En attente de la première tentative R&amp;D d&apos;après l&apos;image de référence.
          </span>
          <Btn
            type="button"
            disabled={createVersion.isPending}
            onClick={() => createVersion.mutate()}
            className="!min-h-[38px] text-xs"
          >
            + Créer Tentative V1
          </Btn>
        </div>
      )}

      {/* Parcours & détails techniques de la version active */}
      {latest && (
        <div className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-surface/50 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-ink">Parcours — Version V{latest.version_num}</span>
            <div className="flex flex-wrap items-center gap-1">
              {PIPELINE_STEPS.map((s, idx) => {
                const done = curIdx > idx || latest.etape === 'valide_tete_serie';
                const active = curIdx === idx && latest.etape !== 'refuse' && latest.etape !== 'valide_tete_serie';
                return (
                  <span
                    key={s.k}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      done
                        ? 'bg-green-100 text-green-800'
                        : active
                          ? 'bg-ink text-white'
                          : 'border border-gray-200 bg-white text-gray-400'
                    }`}
                  >
                    {done ? '✔ ' : `${idx + 1}. `}{s.label}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Détails techniques de la tentative (éditables par R&D, lecture seule sinon) */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-gray-500">Tissu</label>
              <Input
                disabled={!isEditableRd}
                value={tissu}
                onChange={(e) => setTissu(e.target.value)}
                placeholder="Ex: Serge, Crêpe…"
                className="!min-h-[36px] w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-gray-500">Couleur</label>
              <Input
                disabled={!isEditableRd}
                value={couleur}
                onChange={(e) => setCouleur(e.target.value)}
                placeholder="Ex: Bleu marine"
                className="!min-h-[36px] w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-gray-500">Taille(s) testée(s)</label>
              <Input
                disabled={!isEditableRd}
                value={tailles}
                onChange={(e) => setTailles(e.target.value)}
                placeholder="Ex: M, L"
                className="!min-h-[36px] w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-gray-500">Réf. Patron / Tracé</label>
              <Input
                disabled={!isEditableRd}
                value={refPatron}
                onChange={(e) => setRefPatron(e.target.value)}
                placeholder="Ex: PAT-RD-01"
                className="!min-h-[36px] w-full text-xs"
              />
            </div>
          </div>

          {/* Notes R&D */}
          <div>
            <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-gray-500">
              Détails du travail R&amp;D / Observations
            </label>
            <textarea
              disabled={!isEditableRd}
              rows={2}
              value={notesRd}
              onChange={(e) => setNotesRd(e.target.value)}
              placeholder="Patronnage, mesures, ajustements, finitions, remarques pour le tracé ou le Manager…"
              className="w-full rounded-lg border border-gray-300 bg-white p-2 text-xs text-ink focus:border-ink focus:outline-none disabled:bg-gray-100"
            />
          </div>

          {/* Pièces jointes de la version : photo échantillon + fichier patron/tracé */}
          <div className="flex flex-wrap items-center gap-2.5">
            {latest.photo_echantillon_url && (
              <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white p-1.5 pr-3">
                <button
                  type="button"
                  onClick={() => onZoom({ url: latest.photo_echantillon_url, titre: `${col.titre} — Échantillon V${latest.version_num}` })}
                  className="h-12 w-12 shrink-0 overflow-hidden rounded border border-gray-200"
                >
                  <img src={latest.photo_echantillon_url} alt="Échantillon" className="h-full w-full object-cover" />
                </button>
                <div>
                  <div className="font-semibold text-ink">Photo échantillon V{latest.version_num}</div>
                  <div className="text-[10px] text-gray-400">Cliquer pour agrandir</div>
                </div>
              </div>
            )}

            {det.fichier_url && (
              <a
                href={det.fichier_url}
                target="_blank"
                rel="noreferrer"
                download={det.fichier_nom || undefined}
                className="flex min-h-[36px] items-center rounded-lg border border-gray-300 bg-white px-3 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
              >
                ⬇ {det.fichier_nom || 'Fichier technique / Tracé'}
              </a>
            )}

            {isEditableRd && (
              <>
                <label className="flex min-h-[36px] cursor-pointer items-center rounded-lg border border-dashed border-gray-300 bg-white px-3 text-xs font-semibold text-ink hover:border-ink">
                  {uploadingSample ? 'Envoi photo…' : latest.photo_echantillon_url ? 'Changer photo échantillon' : '+ Photo échantillon'}
                  <input type="file" accept="image/*" className="hidden" disabled={uploadingSample} onChange={handleSamplePhoto} />
                </label>
                <label className="flex min-h-[36px] cursor-pointer items-center rounded-lg border border-dashed border-gray-300 bg-white px-3 text-xs font-semibold text-ink hover:border-ink">
                  {uploadingDoc ? 'Envoi fichier…' : det.fichier_url ? 'Remplacer fichier' : '+ Joindre fiche / tracé (.plt, .pdf…)'}
                  <input type="file" accept=".plt,.PLT,.pdf,.PDF,.ai,.AI,image/*" className="hidden" disabled={uploadingDoc} onChange={handleTechFile} />
                </label>
              </>
            )}
          </div>

          {/* Remarque de refus Manager */}
          {latest.etape === 'refuse' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 border-l-4 border-l-brand bg-red-50/70 p-3">
              <div>
                <div className="font-bold text-brand">Échantillon V{latest.version_num} non validé par le Manager</div>
                {latest.remarque_manager && <p className="mt-0.5 text-ink">{latest.remarque_manager}</p>}
              </div>
              {canActRd && (
                <Btn
                  type="button"
                  disabled={createVersion.isPending}
                  onClick={() => createVersion.mutate()}
                  className="!min-h-[38px] text-xs"
                >
                  + Créer Version V{latest.version_num + 1}
                </Btn>
              )}
            </div>
          )}

          {/* Boutons d'action R&D */}
          {isEditableRd && (
            <div className="flex flex-wrap items-center gap-2 border-t border-gray-200 pt-2.5">
              <Btn
                type="button"
                variant="ghost"
                disabled={saveOrAdvanceVersion.isPending}
                onClick={() => saveOrAdvanceVersion.mutate({ versionId: latest.id })}
                className="!min-h-[38px] text-xs"
              >
                Enregistrer
              </Btn>
              {latest.etape === 'tentative' && (
                <Btn
                  type="button"
                  disabled={saveOrAdvanceVersion.isPending}
                  onClick={() => saveOrAdvanceVersion.mutate({ versionId: latest.id, nextEtape: 'trace' })}
                  className="!min-h-[38px] flex-1 text-xs"
                >
                  Passer à la création de tracé →
                </Btn>
              )}
              {latest.etape === 'trace' && (
                <Btn
                  type="button"
                  disabled={saveOrAdvanceVersion.isPending}
                  onClick={() => saveOrAdvanceVersion.mutate({ versionId: latest.id, nextEtape: 'chaine_rd' })}
                  className="!min-h-[38px] flex-1 text-xs"
                >
                  Passer à la Chaîne R&amp;D →
                </Btn>
              )}
              <Btn
                type="button"
                variant="green"
                disabled={saveOrAdvanceVersion.isPending}
                onClick={() => saveOrAdvanceVersion.mutate({ versionId: latest.id, nextEtape: 'en_attente_validation' })}
                className="!min-h-[38px] flex-1 text-xs"
              >
                Soumettre au Manager (Validation) →
              </Btn>
            </div>
          )}

          {/* Message d'attente validation Manager (côté R&D) */}
          {latest.etape === 'en_attente_validation' && !isManager && (
            <div className="rounded-lg border border-purple-200 bg-purple-50/60 px-3 py-2 text-xs font-medium text-purple-900">
              Échantillon V{latest.version_num} envoyé au Manager — en attente de validation pour accord Tête de série.
            </div>
          )}

          {/* Décision Manager (Valider -> Tête de série OU Refuser -> Nouvelle version) */}
          {latest.etape === 'en_attente_validation' && isManager && (
            <div className="flex flex-col gap-2 rounded-lg border border-purple-200 bg-white p-3">
              <div className="font-bold text-ink">Décision Manager — Échantillon V{latest.version_num}</div>
              <Input
                value={remarqueMgr}
                onChange={(e) => setRemarqueMgr(e.target.value)}
                placeholder="Remarque Manager (obligatoire en cas de refus / retouches à faire)…"
                className="!min-h-[38px] w-full text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <Btn
                  type="button"
                  variant="green"
                  disabled={saveOrAdvanceVersion.isPending}
                  onClick={() =>
                    saveOrAdvanceVersion.mutate({
                      versionId: latest.id,
                      nextEtape: 'valide_tete_serie',
                      mgrNote: remarqueMgr,
                    })
                  }
                  className="!min-h-[40px] flex-1 text-xs"
                >
                  ✔ Valider → Accord Tête de série
                </Btn>
                <Btn
                  type="button"
                  variant="danger"
                  disabled={saveOrAdvanceVersion.isPending}
                  onClick={() => {
                    if (!remarqueMgr.trim()) {
                      return toast('Ajoutez une remarque pour guider la nouvelle version R&D', 'err');
                    }
                    saveOrAdvanceVersion.mutate({
                      versionId: latest.id,
                      nextEtape: 'refuse',
                      mgrNote: remarqueMgr,
                    });
                  }}
                  className="!min-h-[40px] flex-1 text-xs"
                >
                  ✕ Refuser → Nouvelle version R&amp;D
                </Btn>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Historique des versions précédentes */}
      {versions.length > 1 && (
        <div className="flex flex-col gap-1 border-t border-gray-100 pt-2 text-[11px] text-gray-500">
          <div className="font-semibold text-gray-600">Historique des versions ({versions.length})</div>
          {versions.slice(1).map((v) => (
            <div key={v.id} className="flex flex-wrap items-center justify-between gap-1 rounded bg-surface px-2.5 py-1">
              <span>
                <strong className="text-ink">V{v.version_num}</strong> · {ETAPE_LABELS[v.etape]}
                {v.remarque_manager ? ` — « ${v.remarque_manager} »` : ''}
              </span>
              <span>{formatDateTime(v.updated_at)}</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export default function RdCollections() {
  const { profile, hasRole, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const isManager = hasAnyRole(['responsable', 'ordo', 'admin']);
  const isRd = hasRole('rd') || hasRole('responsable_rd_express');
  const canCreate = isManager || isRd;

  const [tab, setTab] = useState<'en_cours' | 'tete_de_serie' | 'toutes'>('en_cours');
  const [showCreate, setShowCreate] = useState(false);
  const [titre, setTitre] = useState('');
  const [description, setDescription] = useState('');
  const [tissuInit, setTissuInit] = useState('');
  const [couleurInit, setCouleurInit] = useState('');
  const [taillesInit, setTaillesInit] = useState('');
  const [refPatronInit, setRefPatronInit] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [zoom, setZoom] = useState<{ url: string; titre: string } | null>(null);

  const { data: collections = [], isLoading } = useQuery({
    queryKey: ['rd_collections'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('rd_collections')
        .select('*, rd_collection_versions(*)')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as RdCollection[];
    },
  });

  const createCollection = useMutation({
    mutationFn: async (submitDirectlyToManager: boolean) => {
      if (!titre.trim()) throw new Error('Indiquez le nom de l\'article / nouvelle collection');
      const createdByRd = isRd && !isManager;
      const startWithV1 = createdByRd || Boolean(tissuInit.trim() || couleurInit.trim() || taillesInit.trim() || refPatronInit.trim());

      const { data: created, error } = await supabase
        .from('rd_collections')
        .insert({
          titre: titre.trim(),
          description: description.trim(),
          image_url: imageUrl,
          statut: startWithV1 ? 'en_cours' : 'a_faire',
          current_version: startWithV1 ? 1 : 0,
          created_by_name: profile?.full_name || (createdByRd ? 'Responsable R&D' : 'Manager'),
        })
        .select('id')
        .single();
      if (error) throw error;

      if (startWithV1 && created?.id) {
        const initialEtape: EtapeRdVersion = submitDirectlyToManager ? 'en_attente_validation' : 'tentative';
        const { error: vErr } = await supabase.from('rd_collection_versions').insert({
          collection_id: created.id,
          version_num: 1,
          etape: initialEtape,
          notes_rd: description.trim(),
          photo_echantillon_url: createdByRd ? imageUrl : '',
          details: {
            tissu: tissuInit.trim(),
            couleur: couleurInit.trim(),
            tailles: taillesInit.trim(),
            ref_patron: refPatronInit.trim(),
          },
        });
        if (vErr) throw vErr;
      }

      if (submitDirectlyToManager) {
        await supabase.rpc('notifier_rd_collection', {
          p_action: 'demande_validation',
          p_titre: `${titre.trim()} (V1)`,
          p_message: description.trim() || 'Nouveau travail R&D soumis pour validation Manager',
        });
      } else if (!createdByRd) {
        await supabase.rpc('notifier_rd_collection', {
          p_action: 'nouvelle_collection',
          p_titre: titre.trim(),
          p_message: description.trim() || 'Nouvelle demande de création de collection par le Manager',
        });
      }
      return submitDirectlyToManager;
    },
    onSuccess: (submittedToMgr) => {
      qc.invalidateQueries({ queryKey: ['rd_collections'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(
        submittedToMgr
          ? 'Travail R&D créé et soumis au Manager pour validation ✔'
          : isRd && !isManager
            ? 'Nouveau travail R&D créé (Tentative V1) ✔'
            : 'Demande envoyée au Responsable R&D (alerte déclenchée) ✔',
        'ok',
      );
      setTitre('');
      setDescription('');
      setTissuInit('');
      setCouleurInit('');
      setTaillesInit('');
      setRefPatronInit('');
      setImageUrl('');
      setShowCreate(false);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  async function handleRefImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingImg(true);
    try {
      const url = await uploadToTaskImages(file, 'rd-collections');
      setImageUrl(url);
      toast('Image ajoutée ✔', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload image', 'err');
    } finally {
      setUploadingImg(false);
    }
  }

  const displayed = useMemo(() => {
    if (tab === 'tete_de_serie') return collections.filter((c) => c.statut === 'tete_de_serie');
    if (tab === 'en_cours') return collections.filter((c) => c.statut !== 'tete_de_serie');
    return collections;
  }, [collections, tab]);

  const waitingManagerCount = collections.filter((c) => {
    const latest = [...(c.rd_collection_versions ?? [])].sort((a, b) => b.version_num - a.version_num)[0];
    return latest?.etape === 'en_attente_validation';
  }).length;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          canCreate ? (
            <Btn
              type="button"
              variant={showCreate ? 'ghost' : 'primary'}
              onClick={() => setShowCreate((v) => !v)}
              className="!min-h-[38px] text-xs"
            >
              {showCreate ? 'Fermer' : isRd && !isManager ? '+ Nouveau travail R&D' : '+ Nouvelle collection'}
            </Btn>
          ) : undefined
        }
      >
        R&amp;D — Nouvelle Collection
      </PageTitle>

      {/* KPIs rapides */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-gray-200 bg-white p-3 text-center">
          <div className="text-xl font-bold text-ink">{collections.filter((c) => c.statut !== 'tete_de_serie').length}</div>
          <div className="text-[11px] font-medium text-gray-500">En cours</div>
        </div>
        <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3 text-center">
          <div className="text-xl font-bold text-purple-900">{waitingManagerCount}</div>
          <div className="text-[11px] font-semibold text-purple-800">Attente Manager</div>
        </div>
        <div className="rounded-xl border border-green-200 bg-green-50/50 p-3 text-center">
          <div className="text-xl font-bold text-green-800">{collections.filter((c) => c.statut === 'tete_de_serie').length}</div>
          <div className="text-[11px] font-semibold text-green-800">Tête de série</div>
        </div>
      </div>

      {canCreate && showCreate && (
        <Card className="flex flex-col gap-3 border-2 border-brand">
          <h2 className="font-serif text-base font-bold text-ink">
            {isRd && !isManager
              ? 'Insérer un nouveau travail R&D (Prototype / Nouvelle collection)'
              : 'Créer une demande de nouvelle collection (alerte R&D)'}
          </h2>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Input
              placeholder="Nom de l'article / collection *"
              value={titre}
              onChange={(e) => setTitre(e.target.value)}
              className="w-full text-sm"
            />
            <Input
              placeholder="Consignes / détails techniques…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full text-sm"
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Input
              placeholder="Tissu (ex: Serge, Crêpe…)"
              value={tissuInit}
              onChange={(e) => setTissuInit(e.target.value)}
              className="!min-h-[38px] w-full text-xs"
            />
            <Input
              placeholder="Couleur (ex: Bleu marine)"
              value={couleurInit}
              onChange={(e) => setCouleurInit(e.target.value)}
              className="!min-h-[38px] w-full text-xs"
            />
            <Input
              placeholder="Tailles (ex: M, L)"
              value={taillesInit}
              onChange={(e) => setTaillesInit(e.target.value)}
              className="!min-h-[38px] w-full text-xs"
            />
            <Input
              placeholder="Réf. Patron / Tracé"
              value={refPatronInit}
              onChange={(e) => setRefPatronInit(e.target.value)}
              className="!min-h-[38px] w-full text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {imageUrl && (
              <img src={imageUrl} alt="Aperçu" className="h-16 w-16 rounded-lg border object-cover" />
            )}
            <label className="flex min-h-[42px] cursor-pointer items-center rounded-lg border border-dashed border-gray-300 bg-surface px-4 text-xs font-semibold text-ink hover:border-ink">
              {uploadingImg ? 'Envoi image…' : imageUrl ? 'Changer l\'image' : '+ Ajouter une photo / croquis'}
              <input type="file" accept="image/*" className="hidden" disabled={uploadingImg} onChange={handleRefImage} />
            </label>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Btn type="button" variant="ghost" onClick={() => setShowCreate(false)}>
              Annuler
            </Btn>
            <Btn
              type="button"
              disabled={createCollection.isPending || !titre.trim()}
              onClick={() => createCollection.mutate(false)}
            >
              {createCollection.isPending
                ? 'Envoi…'
                : isRd && !isManager
                  ? 'Créer Tentative V1'
                  : 'Envoyer au R&D'}
            </Btn>
            {isRd && !isManager && (
              <Btn
                type="button"
                variant="green"
                disabled={createCollection.isPending || !titre.trim()}
                onClick={() => createCollection.mutate(true)}
              >
                Créer &amp; soumettre au Manager →
              </Btn>
            )}
          </div>
        </Card>
      )}

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'en_cours', label: `En cours (${collections.filter((c) => c.statut !== 'tete_de_serie').length})` },
          { v: 'tete_de_serie', label: `Tête de série (${collections.filter((c) => c.statut === 'tete_de_serie').length})` },
          { v: 'toutes', label: `Toutes (${collections.length})` },
        ]}
      />

      {isLoading ? (
        <Spinner />
      ) : !displayed.length ? (
        <Empty text="Aucune collection R&D dans cette catégorie." />
      ) : (
        <div className="flex flex-col gap-3">
          {displayed.map((col) => (
            <CollectionCard
              key={col.id}
              col={col}
              isManager={isManager}
              isRd={isRd}
              userName={profile?.full_name ?? ''}
              onZoom={setZoom}
            />
          ))}
        </div>
      )}

      {zoom && <ImageLightbox url={zoom.url} titre={zoom.titre} onClose={() => setZoom(null)} />}
    </div>
  );
}
