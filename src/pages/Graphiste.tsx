import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { hasBroderie, hasDTF } from '../lib/constants';
import { formatDateTime, matchesOrderSearch } from '../lib/format';
import type { Commande, ConceptionLogo, DestinationLogo, LogoTailleQty } from '../lib/types';
import { Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import {
  ACCEPTED_LOGO_FORMATS,
  downloadLogoFile,
  ImageLightbox,
  isPreviewableLogoFile,
  uploadLogoFile,
} from '../components/ImagePicker';
import { DESTINATION_LOGO_LABELS, isPreviewableImage, LOGO_TAILLES_RAPIDES } from '../components/ConceptionsLogoBlock';
import { useToast } from '../components/Toast';

const EMPLACEMENTS_RAPIDES = ['Cœur', 'Dos', 'Manche G', 'Manche D', 'Casquette'];

interface PendingLogoFile {
  id: string;
  file: File;
  previewUrl: string | null;
  ext: string;
}

function isLocalPreviewable(file: File): boolean {
  return isPreviewableLogoFile(file.name, file.type);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function detectDefaultDestination(notes?: string | null): DestinationLogo {
  const n = notes ?? '';
  const brod = hasBroderie(n);
  const dtf = hasDTF(n) || /impression|s[ée]rigraphie|flocage/i.test(n);
  if (brod && dtf) return 'tous';
  if (brod) return 'broderie';
  if (dtf) return 'impression';
  return 'broderie';
}

function StepHeader({ num, title, hint }: { num: number; title: string; hint?: string }) {
  return (
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">
          {num}
        </span>
        <span className="text-xs font-bold uppercase tracking-wide text-ink">{title}</span>
      </div>
      {hint && <span className="text-[11px] text-gray-400">{hint}</span>}
    </div>
  );
}

export default function Graphiste() {
  const { session, profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const [searchCmd, setSearchCmd] = useState('');
  const [selectedCmdId, setSelectedCmdId] = useState('');
  const [destination, setDestination] = useState<DestinationLogo>('broderie');
  const [emplacement, setEmplacement] = useState('');
  const [logoTailles, setLogoTailles] = useState<LogoTailleQty[]>([{ taille: '10 cm', quantite: 1 }]);
  const [customLogoTaille, setCustomLogoTaille] = useState('');
  const [notes, setNotes] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingLogoFile[]>([]);
  const pendingRef = useRef<PendingLogoFile[]>([]);
  pendingRef.current = pendingFiles;
  const [destFilter, setDestFilter] = useState<'all' | DestinationLogo>('all');
  const [uploadingState, setUploadingState] = useState<{ done: number; total: number } | null>(null);
  const [zoom, setZoom] = useState<ConceptionLogo | null>(null);

  useEffect(() => {
    return () => {
      for (const item of pendingRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'graphiste_list'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, statut, notes, clients(nom, telephone, telephone_secours), commande_lignes(quantite, couleur, taille, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as Commande[];
    },
  });

  const { data: conceptions = [], isLoading: loadingLogos } = useQuery({
    queryKey: ['conceptions_logo', 'all'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('conceptions_logo')
        .select('*, commandes(reference, clients(nom))')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as unknown as ConceptionLogo[];
    },
  });

  const filteredCommandes = useMemo(() => {
    if (!searchCmd.trim()) return commandes;
    return commandes.filter((c) =>
      matchesOrderSearch(searchCmd, [
        c.reference,
        c.clients?.telephone,
        (c.clients as { telephone_secours?: string | null } | null | undefined)?.telephone_secours,
        c.clients?.nom,
        c.notes,
      ]),
    );
  }, [commandes, searchCmd]);

  const selectedCmd = useMemo(
    () => commandes.find((c) => c.id === selectedCmdId) ?? null,
    [commandes, selectedCmdId],
  );

  const countByCmd = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of conceptions) m.set(c.commande_id, (m.get(c.commande_id) ?? 0) + 1);
    return m;
  }, [conceptions]);

  const displayedConceptions = useMemo(() => {
    return conceptions.filter((c) => {
      if (selectedCmdId && c.commande_id !== selectedCmdId) return false;
      if (destFilter !== 'all' && c.destination !== destFilter) return false;
      return true;
    });
  }, [conceptions, selectedCmdId, destFilter]);

  function onSelectCommande(id: string) {
    setSelectedCmdId(id);
    const cmd = commandes.find((c) => c.id === id);
    if (cmd) setDestination(detectDefaultDestination(cmd.notes));
  }

  function addPendingFiles(files: File[]) {
    if (!files.length) return;
    const added: PendingLogoFile[] = files.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      previewUrl: isLocalPreviewable(file) ? URL.createObjectURL(file) : null,
      ext: (file.name.includes('.') ? file.name.split('.').pop() ?? '' : '').toUpperCase() || 'FILE',
    }));
    setPendingFiles((prev) => [...prev, ...added]);
  }

  function removePendingFile(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }

  function clearPendingFiles() {
    setPendingFiles((prev) => {
      for (const item of prev) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      return [];
    });
  }

  async function handleSendPending(targetDest?: DestinationLogo) {
    const dest = targetDest ?? destination;
    if (targetDest && targetDest !== destination) setDestination(targetDest);
    if (!pendingFiles.length) {
      toast('Insérez d\'abord au moins une image de conception.', 'err');
      return;
    }
    if (!selectedCmdId) {
      toast('Sélectionnez d\'abord une commande à l\'étape 1.', 'err');
      return;
    }

    const files = pendingFiles.map((p) => p.file);
    setUploadingState({ done: 0, total: files.length });
    const uploadedRows: Array<{
      commande_id: string;
      titre: string;
      emplacement: string;
      notes: string;
      destination: DestinationLogo;
      file_url: string;
      file_name: string;
      file_ext: string;
      mime_type: string;
      tailles_logo: LogoTailleQty[];
      created_by: string | null;
      created_by_name: string;
    }> = [];

    const cleanTailles = logoTailles.filter((t) => t.taille.trim() && Number(t.quantite) > 0);
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const up = await uploadLogoFile(f, `logos/${selectedCmdId}`);
        uploadedRows.push({
          commande_id: selectedCmdId,
          titre: f.name.replace(/\.[^.]+$/, ''),
          emplacement: emplacement.trim(),
          notes: notes.trim(),
          destination: dest,
          file_url: up.url,
          file_name: up.fileName,
          file_ext: up.fileExt,
          mime_type: up.mimeType,
          tailles_logo: cleanTailles,
          created_by: session?.user.id ?? null,
          created_by_name: profile?.full_name || 'Graphiste',
        });
        setUploadingState({ done: i + 1, total: files.length });
      }

      const { error: insErr } = await supabase.from('conceptions_logo').insert(uploadedRows);
      if (insErr) throw insErr;

      const { error: notifErr } = await supabase.rpc('notifier_conceptions_logo', {
        p_commande_id: selectedCmdId,
        p_destination: dest,
        p_count: uploadedRows.length,
      });
      if (notifErr) console.warn('notifier_conceptions_logo:', notifErr.message);

      qc.invalidateQueries({ queryKey: ['conceptions_logo'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(
        `${uploadedRows.length} conception(s) envoyée(s) vers ${DESTINATION_LOGO_LABELS[dest]}`,
        'ok',
      );
      clearPendingFiles();
      setEmplacement('');
      setNotes('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur lors de l\'envoi', 'err');
    } finally {
      setUploadingState(null);
    }
  }

  const deleteLogo = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('conceptions_logo').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['conceptions_logo'] });
      toast('Conception supprimée', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const uploadPct = uploadingState ? Math.round((uploadingState.done / uploadingState.total) * 100) : 0;

  return (
    <div className="flex flex-col gap-6">
      {/* En-tête épuré */}
      <PageTitle
        right={
          <div className="flex items-center gap-2">
            <Link
              to="/suivi-commandes"
              className="flex min-h-[38px] items-center rounded-md border border-gray-200 bg-white px-3 text-xs font-semibold text-ink transition-colors hover:border-gray-400"
            >
              Commandes
            </Link>
            <Link
              to="/nouvelle-commande"
              className="flex min-h-[38px] items-center rounded-md bg-brand px-3.5 text-xs font-semibold text-white transition-colors hover:bg-brand-dark"
            >
              + Nouvelle commande
            </Link>
          </div>
        }
      >
        Conceptions Logo
      </PageTitle>

      {/* Carte d'envoi structurée en 3 étapes claires */}
      <Card className="divide-y divide-gray-100 overflow-hidden border border-gray-200 p-0 shadow-sm">
        {/* Étape 1 : Commande */}
        <div className="p-4 sm:p-5">
          <StepHeader num={1} title="Commande" hint="Sélectionnez la commande cible" />
          <div className="grid gap-2.5 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <Input
                type="search"
                value={searchCmd}
                onChange={(e) => setSearchCmd(e.target.value)}
                placeholder="Rechercher par N° commande, tél ou client…"
                className="!min-h-[40px] w-full text-xs"
              />
            </div>
            <div className="sm:col-span-7">
              <Select
                value={selectedCmdId}
                onChange={(e) => onSelectCommande(e.target.value)}
                className="!min-h-[40px] w-full text-xs font-semibold"
              >
                <option value="">Choisir une commande ({filteredCommandes.length})…</option>
                {filteredCommandes.map((c) => {
                  const cnt = countByCmd.get(c.id) ?? 0;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.reference}
                      {c.clients?.nom ? ` — ${c.clients.nom}` : ''}
                      {cnt > 0 ? ` (${cnt} logo${cnt > 1 ? 's' : ''})` : ''}
                    </option>
                  );
                })}
              </Select>
            </div>
          </div>

          {selectedCmd && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-gray-200 bg-surface px-3 py-2 text-xs">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                  {selectedCmd.reference}
                </span>
                <span className="font-semibold text-ink">{selectedCmd.clients?.nom || 'Client'}</span>
                {selectedCmd.notes && (
                  <span className="truncate text-[11px] text-gray-500 max-w-md">{selectedCmd.notes}</span>
                )}
              </div>
              <span className="shrink-0 text-[11px] font-semibold text-gray-600">
                {countByCmd.get(selectedCmd.id) ?? 0} logo(s) envoyé(s)
              </span>
            </div>
          )}
        </div>

        {/* Étape 2 : Destination & options */}
        <div className="p-4 sm:p-5">
          <StepHeader num={2} title="Destination" hint="Routage automatique" />
          <div className="grid grid-cols-3 gap-2">
            {([
              { v: 'broderie', label: 'Broderie & Picage', sub: 'Personnalisation broderie' },
              { v: 'impression', label: 'Impression DTF', sub: 'Impression / transfert' },
              { v: 'tous', label: 'Les deux', sub: 'Broderie + DTF' },
            ] as { v: DestinationLogo; label: string; sub: string }[]).map((opt) => {
              const active = destination === opt.v;
              return (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setDestination(opt.v)}
                  className={`flex flex-col items-start rounded-md border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-ink bg-ink text-white shadow-sm'
                      : 'border-gray-200 bg-white text-ink hover:border-gray-400'
                  }`}
                >
                  <span className="text-xs font-bold leading-tight">{opt.label}</span>
                  <span className={`mt-0.5 text-[10px] leading-tight ${active ? 'text-gray-300' : 'text-gray-500'}`}>
                    {opt.sub}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-3">
            <button
              type="button"
              onClick={() => setShowOptions((v) => !v)}
              className="text-xs font-semibold text-gray-500 hover:text-ink"
            >
              {showOptions ? '▾ Masquer emplacement & remarque' : '▸ Ajouter un emplacement ou une remarque (optionnel)'}
            </button>

            {showOptions && (
              <div className="mt-2.5 flex flex-col gap-2.5 rounded-md border border-gray-100 bg-surface/60 p-3">
                <div className="flex flex-wrap gap-1.5">
                  {EMPLACEMENTS_RAPIDES.map((emp) => (
                    <button
                      key={emp}
                      type="button"
                      onClick={() => setEmplacement(emplacement === emp ? '' : emp)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        emplacement === emp
                          ? 'border-ink bg-ink text-white'
                          : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
                      }`}
                    >
                      {emp}
                    </button>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    value={emplacement}
                    onChange={(e) => setEmplacement(e.target.value)}
                    placeholder="Emplacement (ex: Cœur, Dos…)"
                    className="!min-h-[38px] w-full text-xs"
                  />
                  <Input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Remarque technique (dimensions, couleurs…)"
                    className="!min-h-[38px] w-full text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Étape 3 : Fichiers logo & envoi */}
        <div className="p-4 sm:p-5">
          <StepHeader num={3} title="Images de conception & Envoi" hint="Multi-fichiers · illimité" />
          <label
            onDragOver={(e) => {
              e.preventDefault();
              if (uploadingState === null) setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (uploadingState !== null) return;
              const dropped = Array.from(e.dataTransfer.files ?? []);
              if (dropped.length) addPendingFiles(dropped);
            }}
            className={`flex min-h-[84px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-4 py-4 text-center transition-colors ${
              uploadingState !== null
                ? 'cursor-not-allowed border-gray-200 bg-gray-50 text-gray-400'
                : dragOver
                  ? 'border-brand bg-red-50/40 text-ink'
                  : 'border-gray-300 bg-surface/50 text-ink hover:border-ink hover:bg-surface'
            }`}
          >
            {uploadingState ? (
              <div className="flex w-full max-w-xs flex-col gap-1.5">
                <span className="text-xs font-semibold text-ink">
                  Envoi en cours ({uploadingState.done} / {uploadingState.total})…
                </span>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
                  <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${uploadPct}%` }} />
                </div>
              </div>
            ) : (
              <>
                <span className="text-sm font-semibold">
                  {pendingFiles.length > 0
                    ? 'Ajouter d\'autres images de conception (glisser-déposer ou cliquer)'
                    : 'Insérer vos images de conception ici ou cliquer pour parcourir'}
                </span>
                <span className="text-[11px] text-gray-500">
                  .ai, .pdf, .psd, .png, .jpg, .jpeg, .svg, .eps, .webp · jusqu&apos;à 50 Mo / fichier
                </span>
              </>
            )}
            <input
              type="file"
              multiple
              accept={ACCEPTED_LOGO_FORMATS}
              disabled={uploadingState !== null}
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (picked.length) addPendingFiles(picked);
              }}
              className="hidden"
            />
          </label>

          {/* Aperçu des images insérées prêtes à être envoyées */}
          {pendingFiles.length > 0 && (
            <div className="mt-3 flex flex-col gap-2.5 rounded-lg border border-gray-200 bg-surface/60 p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-ink">
                  {pendingFiles.length} fichier{pendingFiles.length > 1 ? 's' : ''} prêt{pendingFiles.length > 1 ? 's' : ''} à envoyer
                </span>
                <button
                  type="button"
                  disabled={uploadingState !== null}
                  onClick={clearPendingFiles}
                  className="text-[11px] font-medium text-gray-500 hover:text-brand disabled:opacity-50"
                >
                  Tout retirer
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {pendingFiles.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-2.5 rounded-md border border-gray-200 bg-white p-2 text-xs"
                  >
                    {item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="h-11 w-11 shrink-0 rounded border border-gray-200 bg-surface object-contain"
                      />
                    ) : (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-gray-200 bg-surface font-mono text-[10px] font-bold text-ink">
                        .{item.ext}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-ink" title={item.file.name}>
                        {item.file.name}
                      </div>
                      <div className="text-[10px] text-gray-400">
                        {item.ext} · {formatFileSize(item.file.size)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={uploadingState !== null}
                      onClick={() => removePendingFile(item.id)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-gray-200 text-xs font-bold text-gray-500 transition-colors hover:border-red-300 hover:text-brand disabled:opacity-50"
                      title="Retirer ce fichier"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-2 border-t border-gray-200 pt-2.5">
                {/* Quantité par taille de logo (10 cm, 15 cm, 25 cm ou autre) */}
                <div className="rounded-md border border-indigo-200 bg-indigo-50/50 p-2.5 text-xs">
                  <div className="mb-1.5 text-[11px] font-bold text-indigo-950">
                    Quantité par taille de logo (10 cm, 15 cm, 25 cm ou autre)
                  </div>
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                    {LOGO_TAILLES_RAPIDES.map((sz) => {
                      const active = logoTailles.some((t) => t.taille === sz);
                      return (
                        <button
                          key={sz}
                          type="button"
                          onClick={() =>
                            setLogoTailles((prev) =>
                              active ? prev.filter((t) => t.taille !== sz) : [...prev, { taille: sz, quantite: 1 }],
                            )
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                            active
                              ? 'border-indigo-700 bg-indigo-700 text-white'
                              : 'border-gray-300 bg-white text-ink hover:border-indigo-500'
                          }`}
                        >
                          {active ? '✔ ' : '+ '}
                          {sz}
                        </button>
                      );
                    })}
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={customLogoTaille}
                        onChange={(e) => setCustomLogoTaille(e.target.value)}
                        placeholder="Autre (ex: 30 cm)"
                        className="w-32 rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const clean = customLogoTaille.trim();
                          if (!clean) return;
                          if (!logoTailles.some((t) => t.taille.toLowerCase() === clean.toLowerCase())) {
                            setLogoTailles((prev) => [...prev, { taille: clean, quantite: 1 }]);
                          }
                          setCustomLogoTaille('');
                        }}
                        className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] font-bold text-ink hover:border-ink"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  {logoTailles.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {logoTailles.map((lt, lti) => (
                        <div key={lti} className="flex items-center gap-1.5 rounded border border-indigo-200 bg-white px-2 py-1">
                          <span className="font-bold text-indigo-950">{lt.taille}</span>
                          <input
                            type="number"
                            min={1}
                            value={lt.quantite}
                            onChange={(e) =>
                              setLogoTailles((prev) =>
                                prev.map((x, xi) =>
                                  xi === lti ? { ...x, quantite: Math.max(1, parseInt(e.target.value, 10) || 1) } : x,
                                ),
                              )
                            }
                            className="w-14 rounded border border-gray-300 px-1.5 py-0.5 text-center text-xs font-bold"
                          />
                          <button
                            type="button"
                            onClick={() => setLogoTailles((prev) => prev.filter((_, xi) => xi !== lti))}
                            className="text-gray-400 hover:text-brand"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="text-[11px] text-gray-600">
                  {!selectedCmdId ? (
                    <span className="font-semibold text-brand">
                      Sélectionnez une commande à l&apos;étape 1 pour activer l&apos;envoi.
                    </span>
                  ) : (
                    <span>
                      Choisissez où envoyer ces <strong>{pendingFiles.length}</strong> fichier{pendingFiles.length > 1 ? 's' : ''}
                      {selectedCmd ? ` (${selectedCmd.reference})` : ''} :
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    disabled={!selectedCmdId || uploadingState !== null}
                    onClick={() => handleSendPending('broderie')}
                    className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-md px-4 text-xs font-bold shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      destination === 'broderie'
                        ? 'bg-brand text-white hover:bg-brand-dark'
                        : 'border-2 border-brand bg-white text-brand hover:bg-red-50'
                    }`}
                  >
                    {uploadingState
                      ? `Envoi (${uploadingState.done}/${uploadingState.total})…`
                      : `🧵 Envoyer vers Broderie (${pendingFiles.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={!selectedCmdId || uploadingState !== null}
                    onClick={() => handleSendPending('impression')}
                    className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-md px-4 text-xs font-bold shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      destination === 'impression'
                        ? 'bg-ink text-white hover:bg-gray-800'
                        : 'border-2 border-ink bg-white text-ink hover:bg-surface'
                    }`}
                  >
                    {uploadingState
                      ? `Envoi (${uploadingState.done}/${uploadingState.total})…`
                      : `🖨 Envoyer vers DTF (${pendingFiles.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={!selectedCmdId || uploadingState !== null}
                    onClick={() => handleSendPending('tous')}
                    className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-md px-4 text-xs font-bold shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      destination === 'tous'
                        ? 'bg-purple-700 text-white hover:bg-purple-800'
                        : 'border border-purple-300 bg-purple-50 text-purple-900 hover:bg-purple-100'
                    }`}
                  >
                    {uploadingState
                      ? `Envoi (${uploadingState.done}/${uploadingState.total})…`
                      : `🧵 + 🖨 Broderie & DTF (${pendingFiles.length})`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Liste des conceptions envoyées */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="font-serif text-base font-bold text-ink">
              {selectedCmd ? `Conceptions — ${selectedCmd.reference}` : 'Conceptions récentes'}
            </h2>
            <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-gray-600">
              {displayedConceptions.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', 'Toutes'],
              ['broderie', 'Broderie'],
              ['impression', 'DTF'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setDestFilter(k)}
                className={`min-h-[32px] rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  destFilter === k
                    ? 'border-ink bg-ink text-white'
                    : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400'
                }`}
              >
                {lbl}
              </button>
            ))}
            {selectedCmdId && (
              <button
                type="button"
                onClick={() => setSelectedCmdId('')}
                className="min-h-[32px] rounded-md border border-gray-200 bg-white px-2.5 text-xs font-medium text-gray-600 hover:border-gray-400"
              >
                Toutes les commandes
              </button>
            )}
          </div>
        </div>

        {loadingCmds || loadingLogos ? (
          <Spinner />
        ) : !displayedConceptions.length ? (
          <Empty
            text={
              selectedCmd
                ? 'Aucune conception logo pour cette commande.'
                : 'Aucune conception logo enregistrée.'
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {displayedConceptions.map((logo) => {
              const canPreview = isPreviewableImage(logo);
              return (
                <Card
                  key={logo.id}
                  className="flex flex-col justify-between gap-3 border border-gray-200 p-3 text-xs transition-colors hover:border-gray-300"
                >
                  <div className="flex items-start gap-3">
                    {canPreview ? (
                      <button
                        type="button"
                        onClick={() => setZoom(logo)}
                        className="h-12 w-12 shrink-0 overflow-hidden rounded-md border border-gray-200 bg-surface"
                        title="Aperçu"
                      >
                        <img
                          src={logo.file_url}
                          alt={logo.file_name}
                          className="h-full w-full object-contain"
                          loading="lazy"
                        />
                      </button>
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-gray-200 bg-surface font-mono text-[11px] font-bold text-ink">
                        .{(logo.file_ext || 'FILE').toUpperCase()}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {logo.commandes?.reference && (
                          <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                            {logo.commandes.reference}
                          </span>
                        )}
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-gray-700">
                          {DESTINATION_LOGO_LABELS[logo.destination]}
                        </span>
                      </div>
                      <div className="mt-1 truncate font-semibold text-ink" title={logo.file_name}>
                        {logo.titre || logo.file_name}
                      </div>
                      <div className="truncate text-[11px] text-gray-400">
                        {logo.file_name} · {formatDateTime(logo.created_at)}
                      </div>
                      {(logo.emplacement || logo.notes) && (
                        <div className="mt-1 truncate text-[11px] text-gray-600">
                          {logo.emplacement && <span className="font-semibold text-ink">{logo.emplacement}</span>}
                          {logo.emplacement && logo.notes ? ' · ' : ''}
                          {logo.notes}
                        </div>
                      )}
                      {Array.isArray(logo.tailles_logo) && logo.tailles_logo.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {logo.tailles_logo
                            .filter((t) => t && t.taille && Number(t.quantite) > 0)
                            .map((t, ti) => (
                              <span
                                key={ti}
                                className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900"
                              >
                                {t.taille} × {t.quantite}
                              </span>
                            ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 border-t border-gray-100 pt-2">
                    <button
                      type="button"
                      onClick={() => downloadLogoFile(logo.file_url, logo.file_name)}
                      className="flex min-h-[34px] flex-1 items-center justify-center rounded-md bg-ink px-3 text-[11px] font-semibold text-white transition-colors hover:bg-gray-800"
                    >
                      Télécharger logo
                    </button>
                    <button
                      type="button"
                      disabled={deleteLogo.isPending}
                      onClick={() => {
                        if (confirm(`Supprimer « ${logo.file_name} » ?`)) {
                          deleteLogo.mutate(logo.id);
                        }
                      }}
                      className="min-h-[34px] rounded-md border border-gray-200 px-2.5 text-[11px] font-medium text-gray-500 transition-colors hover:border-red-300 hover:text-brand"
                    >
                      Supprimer
                    </button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {zoom && (
        <ImageLightbox
          url={zoom.file_url}
          titre={zoom.titre || zoom.file_name}
          onClose={() => setZoom(null)}
        />
      )}
    </div>
  );
}
