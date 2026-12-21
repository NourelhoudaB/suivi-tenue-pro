import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { hasBroderie, hasDTF } from '../lib/constants';
import { formatDateTime } from '../lib/format';
import type { Commande, ConceptionLogo, DestinationLogo } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { downloadLogoFile, ImageLightbox, uploadLogoFile } from '../components/ImagePicker';
import { DESTINATION_LOGO_LABELS, isPreviewableImage } from '../components/ConceptionsLogoBlock';
import { useToast } from '../components/Toast';

const ACCEPTED_LOGO_FORMATS = '.ai,.AI,.pdf,.PDF,.svg,.SVG,.png,.PNG,.jpg,.JPG,.jpeg,.JPEG,.webp,.WEBP,.eps,.EPS,.psd,.PSD,image/*,application/pdf';

function detectDefaultDestination(notes?: string | null): DestinationLogo {
  const n = notes ?? '';
  const brod = hasBroderie(n);
  const dtf = hasDTF(n) || /impression|s[ée]rigraphie|flocage/i.test(n);
  if (brod && dtf) return 'tous';
  if (brod) return 'broderie';
  if (dtf) return 'impression';
  return 'broderie';
}

export default function Graphiste() {
  const { session, profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const [searchCmd, setSearchCmd] = useState('');
  const [selectedCmdId, setSelectedCmdId] = useState('');
  const [destination, setDestination] = useState<DestinationLogo>('broderie');
  const [emplacement, setEmplacement] = useState('');
  const [notes, setNotes] = useState('');
  const [uploadingState, setUploadingState] = useState<{ done: number; total: number } | null>(null);
  const [zoom, setZoom] = useState<ConceptionLogo | null>(null);

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'graphiste_list'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, statut, notes, clients(nom), commande_lignes(quantite, couleur, taille, modeles(nom))')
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
    const q = searchCmd.trim().toLowerCase();
    if (!q) return commandes;
    return commandes.filter((c) => {
      const hay = `${c.reference} ${c.clients?.nom ?? ''} ${c.notes ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [commandes, searchCmd]);

  const selectedCmd = useMemo(
    () => commandes.find((c) => c.id === selectedCmdId) ?? null,
    [commandes, selectedCmdId],
  );

  const cmdConceptions = useMemo(
    () => (selectedCmdId ? conceptions.filter((c) => c.commande_id === selectedCmdId) : conceptions),
    [conceptions, selectedCmdId],
  );

  const countByCmd = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of conceptions) m.set(c.commande_id, (m.get(c.commande_id) ?? 0) + 1);
    return m;
  }, [conceptions]);

  function onSelectCommande(id: string) {
    setSelectedCmdId(id);
    const cmd = commandes.find((c) => c.id === id);
    if (cmd) setDestination(detectDefaultDestination(cmd.notes));
  }

  async function handleFilesUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    if (!selectedCmdId) {
      toast('Choisissez d\'abord une commande avant d\'insérer des logos', 'err');
      return;
    }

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
      created_by: string | null;
      created_by_name: string;
    }> = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const up = await uploadLogoFile(f, `logos/${selectedCmdId}`);
        uploadedRows.push({
          commande_id: selectedCmdId,
          titre: f.name.replace(/\.[^.]+$/, ''),
          emplacement: emplacement.trim(),
          notes: notes.trim(),
          destination,
          file_url: up.url,
          file_name: up.fileName,
          file_ext: up.fileExt,
          mime_type: up.mimeType,
          created_by: session?.user.id ?? null,
          created_by_name: profile?.full_name || 'Graphiste',
        });
        setUploadingState({ done: i + 1, total: files.length });
      }

      const { error: insErr } = await supabase.from('conceptions_logo').insert(uploadedRows);
      if (insErr) throw insErr;

      // Notifier en une seule fois Broderie+Picage et/ou Impression DTF
      await supabase.rpc('notifier_conceptions_logo', {
        p_commande_id: selectedCmdId,
        p_destination: destination,
        p_count: uploadedRows.length,
      });

      qc.invalidateQueries({ queryKey: ['conceptions_logo'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(
        `${uploadedRows.length} conception(s) logo envoyée(s) vers ${DESTINATION_LOGO_LABELS[destination]} ✔`,
        'ok',
      );
      setEmplacement('');
      setNotes('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur lors de l\'envoi des logos', 'err');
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

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              to="/nouvelle-commande"
              className="flex min-h-[38px] items-center rounded bg-brand px-3 text-xs font-bold text-white hover:bg-brand-dark"
            >
              + Nouvelle commande
            </Link>
            <Link
              to="/suivi-commandes"
              className="flex min-h-[38px] items-center rounded border border-gray-300 bg-white px-3 text-xs font-semibold text-ink hover:border-brand"
            >
              Liste commandes
            </Link>
          </div>
        }
      >
        🎨 Graphiste — Conceptions Logo
      </PageTitle>

      {/* Formulaire d'envoi de 1 à 20+ conceptions logo pour une commande */}
      <Card className="flex flex-col gap-3 border-2 border-purple-300 bg-purple-50/30 p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-serif text-base font-bold text-ink">
            Insérer &amp; envoyer des conceptions logo
          </div>
          <span className="rounded bg-purple-100 px-2 py-0.5 text-[11px] font-bold text-purple-900">
            Formats : .AI · .PDF · .SVG · .PNG · .JPEG · .EPS · .PSD (illimité / 20+ par commande)
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">
              Rechercher une commande
            </label>
            <Input
              type="search"
              value={searchCmd}
              onChange={(e) => setSearchCmd(e.target.value)}
              placeholder="N° commande (CMD-…), client…"
              className="!min-h-[38px] w-full text-xs"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">
              Commande cible *
            </label>
            <Select
              value={selectedCmdId}
              onChange={(e) => onSelectCommande(e.target.value)}
              className="!min-h-[38px] w-full text-xs font-semibold"
            >
              <option value="">— Choisir une commande —</option>
              {filteredCommandes.map((c) => {
                const cnt = countByCmd.get(c.id) ?? 0;
                return (
                  <option key={c.id} value={c.id}>
                    {c.reference}{c.clients?.nom ? ` · ${c.clients.nom}` : ''}{cnt > 0 ? ` (${cnt} logo${cnt > 1 ? 's' : ''})` : ''}
                  </option>
                );
              })}
            </Select>
          </div>
        </div>

        {selectedCmd && (
          <div className="rounded border border-gray-200 bg-white p-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-ink px-2 py-0.5 font-mono font-bold text-white">{selectedCmd.reference}</span>
              {selectedCmd.clients?.nom && <span className="font-bold text-ink">{selectedCmd.clients.nom}</span>}
              <span className="rounded bg-purple-100 px-2 py-0.5 font-bold text-purple-900">
                {countByCmd.get(selectedCmd.id) ?? 0} conception(s) déjà envoyée(s)
              </span>
            </div>
            {selectedCmd.notes && (
              <p className="mt-1 text-[11px] text-gray-600">{selectedCmd.notes}</p>
            )}
          </div>
        )}

        <div>
          <div className="mb-1 text-[11px] font-bold text-gray-700">
            Destination directe selon la personnalisation :
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {([
              { v: 'broderie', label: '🧵 Broderie → Broderie & Picage' },
              { v: 'impression', label: '🖨 Impression / DTF → Impression DTF' },
              { v: 'tous', label: '🧵+🖨 Les deux (Broderie/Picage + DTF)' },
            ] as { v: DestinationLogo; label: string }[]).map((opt) => {
              const active = destination === opt.v;
              return (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setDestination(opt.v)}
                  className={`min-h-[40px] rounded border px-3 py-1.5 text-left text-xs font-bold transition-colors ${
                    active
                      ? 'border-purple-700 bg-purple-700 text-white'
                      : 'border-gray-300 bg-white text-ink hover:border-purple-500'
                  }`}
                >
                  {active ? '✔ ' : ''}{opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">
              Emplacement (optionnel, ex: Cœur, Dos, Manche G)
            </label>
            <Input
              value={emplacement}
              onChange={(e) => setEmplacement(e.target.value)}
              placeholder="Cœur / Dos / Casquette…"
              className="!min-h-[38px] w-full text-xs"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[11px] font-semibold text-gray-600">
              Remarque technique (dimensions, couleurs fils/DTF…)
            </label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex: Largeur 9 cm, fond transparent…"
              className="!min-h-[38px] w-full text-xs"
            />
          </div>
        </div>

        <label
          className={`flex min-h-[64px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-3 text-center transition-colors ${
            selectedCmdId
              ? 'border-purple-500 bg-white hover:bg-purple-50'
              : 'cursor-not-allowed border-gray-300 bg-gray-100 opacity-70'
          }`}
        >
          <span className="text-sm font-bold text-purple-900">
            {uploadingState
              ? `⏳ Envoi en cours (${uploadingState.done} / ${uploadingState.total})…`
              : '📤 Sélectionner un ou plusieurs fichiers logo (vous pouvez en sélectionner 20+ à la fois)'}
          </span>
          <span className="text-[11px] text-gray-500">
            .AI, .PDF, .SVG, .PNG, .JPG, .JPEG, .EPS, .PSD, .WEBP — jusqu&apos;à 50 Mo / fichier
          </span>
          <input
            type="file"
            multiple
            accept={ACCEPTED_LOGO_FORMATS}
            disabled={!selectedCmdId || uploadingState !== null}
            onChange={handleFilesUpload}
            className="hidden"
          />
        </label>
      </Card>

      {/* Liste des conceptions envoyées (pour la commande sélectionnée ou toutes les commandes) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-base font-bold text-ink">
          {selectedCmd
            ? `Conceptions de ${selectedCmd.reference} (${cmdConceptions.length})`
            : `Toutes les conceptions récentes (${cmdConceptions.length})`}
        </h2>
        {selectedCmdId && (
          <Btn type="button" variant="ghost" onClick={() => setSelectedCmdId('')} className="!min-h-[34px] text-xs">
            Afficher toutes les commandes
          </Btn>
        )}
      </div>

      {loadingCmds || loadingLogos ? (
        <Spinner />
      ) : !cmdConceptions.length ? (
        <Empty text={selectedCmd ? 'Aucune conception logo encore insérée pour cette commande.' : 'Aucune conception logo envoyée.'} />
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {cmdConceptions.map((logo) => {
            const canPreview = isPreviewableImage(logo);
            return (
              <Card key={logo.id} className="flex flex-col justify-between gap-2 p-3 text-xs">
                <div className="flex items-start gap-2.5">
                  {canPreview ? (
                    <button
                      type="button"
                      onClick={() => setZoom(logo)}
                      className="h-14 w-14 shrink-0 overflow-hidden rounded border border-gray-200 bg-surface"
                    >
                      <img src={logo.file_url} alt={logo.file_name} className="h-full w-full object-contain" loading="lazy" />
                    </button>
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded border border-purple-300 bg-purple-100 font-mono text-xs font-extrabold text-purple-900">
                      .{(logo.file_ext || 'FILE').toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1">
                      {logo.commandes?.reference && (
                        <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                          {logo.commandes.reference}
                        </span>
                      )}
                      <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-bold text-purple-900">
                        {DESTINATION_LOGO_LABELS[logo.destination]}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-bold text-ink" title={logo.file_name}>
                      {logo.titre || logo.file_name}
                    </div>
                    <div className="truncate text-[10px] text-gray-500">
                      {logo.file_name} · {formatDateTime(logo.created_at)}
                    </div>
                    {logo.emplacement && (
                      <div className="text-[10px] font-semibold text-brand">📍 {logo.emplacement}</div>
                    )}
                    {logo.notes && (
                      <div className="text-[10px] text-gray-600">{logo.notes}</div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => downloadLogoFile(logo.file_url, logo.file_name)}
                    className="flex min-h-[34px] flex-1 items-center justify-center rounded bg-purple-700 px-3 text-[11px] font-bold text-white hover:bg-purple-800"
                  >
                    ⬇ Télécharger logo
                  </button>
                  <button
                    type="button"
                    disabled={deleteLogo.isPending}
                    onClick={() => {
                      if (confirm(`Supprimer la conception « ${logo.file_name} » ?`)) {
                        deleteLogo.mutate(logo.id);
                      }
                    }}
                    className="min-h-[34px] rounded border border-red-200 px-2.5 text-[11px] font-semibold text-brand hover:bg-red-50"
                  >
                    🗑
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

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
