import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import type { EtapeRdVersion, RdCollection, RdCollectionVersion } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Spinner } from '../components/ui';
import { ImageLightbox, uploadToTaskImages } from '../components/ImagePicker';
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
  const [notesRd, setNotesRd] = useState(latest?.notes_rd ?? '');
  const [remarqueMgr, setRemarqueMgr] = useState('');
  const [uploadingSample, setUploadingSample] = useState(false);

  const canActRd = isRd || isManager;

  const createVersion = useMutation({
    mutationFn: async () => {
      const nextNum = (col.current_version || 0) + 1;
      const { error: vErr } = await supabase.from('rd_collection_versions').insert({
        collection_id: col.id,
        version_num: nextNum,
        etape: 'tentative',
        notes_rd: '',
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
      setNotesRd('');
      qc.invalidateQueries({ queryKey: ['rd_collections'] });
      toast(`Tentative V${v} créée ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const advanceVersion = useMutation({
    mutationFn: async ({
      versionId,
      nextEtape,
      sampleUrl,
      mgrNote,
    }: {
      versionId: string;
      nextEtape: EtapeRdVersion;
      sampleUrl?: string;
      mgrNote?: string;
    }) => {
      const patch: Record<string, unknown> = {
        etape: nextEtape,
        updated_at: new Date().toISOString(),
      };
      if (notesRd.trim() !== '') patch.notes_rd = notesRd.trim();
      if (sampleUrl !== undefined) patch.photo_echantillon_url = sampleUrl;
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
          p_message: notesRd.trim() || 'Échantillon terminé en chaîne R&D — validation Manager demandée',
        });
      }
    },
    onSuccess: () => {
      setRemarqueMgr('');
      qc.invalidateQueries({ queryKey: ['rd_collections'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast('Étape mise à jour ✔', 'ok');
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

  const curIdx = latest ? stepIndex(latest.etape) : -1;

  return (
    <Card className="flex flex-col gap-3.5">
      {/* En-tête collection + image de référence Manager */}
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
        <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-gray-300 bg-surface/60 p-3">
          <span className="text-xs font-medium text-gray-600">
            En attente de la première tentative R&amp;D d&apos;après l&apos;image Manager.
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

      {/* Parcours de la version active */}
      {latest && (
        <div className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-surface/50 p-3 text-xs">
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
                          : 'bg-white text-gray-400 border border-gray-200'
                    }`}
                  >
                    {done ? '✔ ' : `${idx + 1}. `}{s.label}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Photo échantillon si présente */}
          {latest.photo_echantillon_url && (
            <div className="flex items-center gap-2.5 rounded-md border border-gray-200 bg-white p-2">
              <button
                type="button"
                onClick={() => onZoom({ url: latest.photo_echantillon_url, titre: `${col.titre} — Échantillon V${latest.version_num}` })}
                className="h-14 w-14 shrink-0 overflow-hidden rounded border border-gray-200"
              >
                <img src={latest.photo_echantillon_url} alt="Échantillon" className="h-full w-full object-cover" />
              </button>
              <div className="text-xs">
                <div className="font-semibold text-ink">Photo échantillon V{latest.version_num}</div>
                <div className="text-[11px] text-gray-500">Cliquer pour agrandir</div>
              </div>
            </div>
          )}

          {/* Remarque de refus Manager */}
          {latest.etape === 'refuse' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 border-l-4 border-l-brand bg-red-50/70 p-2.5">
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

          {/* Actions R&D selon étape */}
          {canActRd && ['tentative', 'trace', 'chaine_rd'].includes(latest.etape) && (
            <div className="flex flex-col gap-2">
              <Input
                value={notesRd}
                onChange={(e) => setNotesRd(e.target.value)}
                placeholder="Notes R&D (tissu, patron, ajustements, mesures…)"
                className="!min-h-[38px] w-full text-xs"
              />
              <div className="flex flex-wrap items-center gap-2">
                {latest.etape === 'chaine_rd' && (
                  <label className="flex min-h-[38px] cursor-pointer items-center rounded-lg border border-gray-300 bg-white px-3 text-xs font-semibold text-ink hover:border-ink">
                    {uploadingSample ? 'Envoi…' : latest.photo_echantillon_url ? 'Changer photo échantillon' : '+ Photo échantillon'}
                    <input type="file" accept="image/*" className="hidden" disabled={uploadingSample} onChange={handleSamplePhoto} />
                  </label>
                )}
                {latest.etape === 'tentative' && (
                  <Btn
                    type="button"
                    disabled={advanceVersion.isPending}
                    onClick={() => advanceVersion.mutate({ versionId: latest.id, nextEtape: 'trace' })}
                    className="!min-h-[38px] flex-1 text-xs"
                  >
                    Passer à la création de tracé →
                  </Btn>
                )}
                {latest.etape === 'trace' && (
                  <Btn
                    type="button"
                    disabled={advanceVersion.isPending}
                    onClick={() => advanceVersion.mutate({ versionId: latest.id, nextEtape: 'chaine_rd' })}
                    className="!min-h-[38px] flex-1 text-xs"
                  >
                    Passer à la Chaîne R&amp;D →
                  </Btn>
                )}
                {latest.etape === 'chaine_rd' && (
                  <Btn
                    type="button"
                    variant="green"
                    disabled={advanceVersion.isPending}
                    onClick={() => advanceVersion.mutate({ versionId: latest.id, nextEtape: 'en_attente_validation' })}
                    className="!min-h-[38px] flex-1 text-xs"
                  >
                    Soumettre échantillon au Manager →
                  </Btn>
                )}
              </div>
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
                  disabled={advanceVersion.isPending}
                  onClick={() =>
                    advanceVersion.mutate({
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
                  disabled={advanceVersion.isPending}
                  onClick={() => {
                    if (!remarqueMgr.trim()) {
                      return toast('Ajoutez une remarque pour guider la nouvelle version R&D', 'err');
                    }
                    advanceVersion.mutate({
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

  const [tab, setTab] = useState<'en_cours' | 'tete_de_serie' | 'toutes'>('en_cours');
  const [showCreate, setShowCreate] = useState(false);
  const [titre, setTitre] = useState('');
  const [description, setDescription] = useState('');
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
    mutationFn: async () => {
      if (!titre.trim()) throw new Error('Indiquez le nom de la nouvelle collection / article');
      const { error } = await supabase.from('rd_collections').insert({
        titre: titre.trim(),
        description: description.trim(),
        image_url: imageUrl,
        statut: 'a_faire',
        current_version: 0,
        created_by_name: profile?.full_name || 'Manager',
      });
      if (error) throw error;
      await supabase.rpc('notifier_rd_collection', {
        p_action: 'nouvelle_collection',
        p_titre: titre.trim(),
        p_message: description.trim() || 'Nouvelle demande de création de collection par le Manager',
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rd_collections'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast('Demande envoyée au Responsable R&D (alerte déclenchée) ✔', 'ok');
      setTitre('');
      setDescription('');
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
      toast('Image de référence ajoutée ✔', 'ok');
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

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          isManager ? (
            <Btn
              type="button"
              variant={showCreate ? 'ghost' : 'primary'}
              onClick={() => setShowCreate((v) => !v)}
              className="!min-h-[38px] text-xs"
            >
              {showCreate ? 'Fermer' : '+ Nouvelle collection'}
            </Btn>
          ) : undefined
        }
      >
        R&amp;D — Nouvelle Collection
      </PageTitle>

      {isManager && showCreate && (
        <Card className="flex flex-col gap-3 border-2 border-brand">
          <h2 className="font-serif text-base font-bold text-ink">
            Créer une demande de nouvelle collection (alerte R&amp;D)
          </h2>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Input
              placeholder="Nom de l'article / collection *"
              value={titre}
              onChange={(e) => setTitre(e.target.value)}
              className="w-full text-sm"
            />
            <Input
              placeholder="Consignes / détails (tissu, coupe, finitions…)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {imageUrl && (
              <img src={imageUrl} alt="Aperçu" className="h-16 w-16 rounded-lg border object-cover" />
            )}
            <label className="flex min-h-[42px] cursor-pointer items-center rounded-lg border border-dashed border-gray-300 bg-surface px-4 text-xs font-semibold text-ink hover:border-ink">
              {uploadingImg ? 'Envoi image…' : imageUrl ? 'Changer l\'image de référence' : '+ Ajouter l\'image de référence (photo / croquis)'}
              <input type="file" accept="image/*" className="hidden" disabled={uploadingImg} onChange={handleRefImage} />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <Btn type="button" variant="ghost" onClick={() => setShowCreate(false)}>
              Annuler
            </Btn>
            <Btn
              type="button"
              disabled={createCollection.isPending || !titre.trim()}
              onClick={() => createCollection.mutate()}
            >
              {createCollection.isPending ? 'Envoi…' : 'Envoyer au R&D'}
            </Btn>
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
