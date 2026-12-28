import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import {
  ACCEPTED_LOGO_FORMATS,
  downloadAllLogoFiles,
  downloadLogoFile,
  ImageLightbox,
  isPreviewableLogoFile,
  uploadLogoFile,
} from './ImagePicker';
import { useToast } from './Toast';
import { formatDateTime } from '../lib/format';
import type { ConceptionLogo, DestinationLogo, LogoTailleQty } from '../lib/types';

export const LOGO_TAILLES_RAPIDES = ['10 cm', '15 cm', '25 cm'] as const;

export function formatLogoTailles(tailles?: LogoTailleQty[] | null): string {
  if (!Array.isArray(tailles) || tailles.length === 0) return '';
  return tailles
    .filter((t) => t && t.taille && Number(t.quantite) > 0)
    .map((t) => `${t.taille} × ${t.quantite}`)
    .join(' · ');
}

export function buildTirageSummaryFromLogos(logos: ConceptionLogo[]): string {
  const parts: string[] = [];
  for (const l of logos) {
    const tStr = formatLogoTailles(l.tailles_logo);
    const seg = [l.titre || l.file_name, l.emplacement ? `(${l.emplacement})` : '', tStr].filter(Boolean).join(' — ');
    if (seg) parts.push(seg);
  }
  return parts.join(' | ');
}

export function isPreviewableImage(c: Pick<ConceptionLogo, 'file_ext' | 'mime_type'> & { file_name?: string }): boolean {
  return isPreviewableLogoFile(c.file_ext || c.file_name, c.mime_type);
}

export const DESTINATION_LOGO_LABELS: Record<DestinationLogo, string> = {
  broderie: 'Broderie & Picage',
  impression: 'Impression DTF',
  tous: 'Broderie & DTF',
};

/** Charge les conceptions logo destinées à 'broderie' (Broderie + Picage) ou 'impression' (Impression DTF). */
export function useConceptionsLogoByDestination(dest: 'broderie' | 'impression') {
  return useQuery({
    queryKey: ['conceptions_logo', dest],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('conceptions_logo')
        .select('*, commandes(reference, clients(nom))')
        .in('destination', [dest, 'tous'])
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) {
        console.warn('useConceptionsLogoByDestination:', error.message);
        return [] as ConceptionLogo[];
      }
      return (data ?? []) as unknown as ConceptionLogo[];
    },
  });
}

/** Charge les conceptions logo d'une commande donnée (ex: vue SuiviCommandes). */
export function useConceptionsLogoByCommande(commandeId: string | null | undefined) {
  return useQuery({
    queryKey: ['conceptions_logo', 'commande', commandeId ?? ''],
    enabled: Boolean(commandeId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('conceptions_logo')
        .select('*')
        .eq('commande_id', commandeId!)
        .order('created_at', { ascending: false });
      if (error) {
        console.warn('useConceptionsLogoByCommande:', error.message);
        return [] as ConceptionLogo[];
      }
      return (data ?? []) as unknown as ConceptionLogo[];
    },
  });
}

/** Affiche les logos déjà enregistrés d'une commande + le formulaire d'ajout rapide. */
export function CommandeConceptionsLogoSection({
  commandeId,
  defaultDestination = 'tous',
}: {
  commandeId: string | null | undefined;
  defaultDestination?: DestinationLogo;
}) {
  const { data: logos = [] } = useConceptionsLogoByCommande(commandeId);
  if (!commandeId) return null;
  return (
    <div className="flex flex-col gap-2">
      {logos.length > 0 && <TaskConceptionsLogo commandeId={commandeId} conceptions={logos} />}
      <QuickCompleteLogoBlock
        commandeId={commandeId}
        defaultDestination={defaultDestination}
        hasExistingLogos={logos.length > 0}
      />
    </div>
  );
}

function LogoFileTile({
  logo,
  onZoom,
}: {
  logo: ConceptionLogo;
  onZoom: (l: ConceptionLogo) => void;
}) {
  const toast = useToast();
  const [downloading, setDownloading] = useState(false);
  const canPreview = isPreviewableImage(logo);
  const extLabel = (logo.file_ext || 'FILE').toUpperCase();

  async function handleDownload() {
    setDownloading(true);
    try {
      await downloadLogoFile(logo.file_url, logo.file_name);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Échec du téléchargement', 'err');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="flex flex-col justify-between gap-2.5 rounded-md border border-gray-200 bg-white p-2.5 text-xs">
      <div className="flex items-start gap-2.5">
        {canPreview ? (
          <button
            type="button"
            onClick={() => onZoom(logo)}
            className="h-11 w-11 shrink-0 overflow-hidden rounded border border-gray-200 bg-surface"
            title="Agrandir l'aperçu"
          >
            <img src={logo.file_url} alt={logo.file_name} className="h-full w-full object-contain" loading="lazy" />
          </button>
        ) : (
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-gray-200 bg-surface font-mono text-[10px] font-bold text-ink">
            .{extLabel}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-ink" title={logo.titre || logo.file_name}>
            {logo.titre || logo.file_name}
          </div>
          <div className="truncate text-[10px] text-gray-500" title={logo.file_name}>
            {logo.file_name} · <span className="font-mono font-semibold text-ink">{extLabel}</span>
          </div>
          {logo.emplacement && (
            <div className="truncate text-[10px] font-medium text-brand">📍 {logo.emplacement}</div>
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
          {logo.notes && (
            <div className="line-clamp-2 text-[10px] text-gray-500">{logo.notes}</div>
          )}
        </div>
      </div>
      <button
        type="button"
        disabled={downloading}
        onClick={handleDownload}
        className="flex min-h-[34px] w-full items-center justify-center rounded-md bg-ink px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-gray-800 disabled:opacity-60"
      >
        {downloading ? 'Téléchargement…' : 'Télécharger logo'}
      </button>
    </div>
  );
}

/** Bloc affiché dans une fiche Broderie / Picage / Impression pour les logos liés à sa commande. */
export function TaskConceptionsLogo({
  commandeId,
  conceptions,
}: {
  commandeId: string | null | undefined;
  conceptions: ConceptionLogo[];
}) {
  const [expanded, setExpanded] = useState(true);
  const [zoom, setZoom] = useState<ConceptionLogo | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);

  const list = useMemo(
    () => (commandeId ? conceptions.filter((c) => c.commande_id === commandeId) : []),
    [commandeId, conceptions],
  );

  const toast = useToast();
  if (!list.length) return null;

  async function handleDownloadAll() {
    setBulkProgress({ done: 0, total: list.length });
    try {
      await downloadAllLogoFiles(list, (done, total) => setBulkProgress({ done, total }));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Échec du téléchargement groupé', 'err');
    } finally {
      setBulkProgress(null);
    }
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-gray-200 bg-surface/60 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-ink">
          Conceptions logo ({list.length})
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={bulkProgress !== null}
            onClick={handleDownloadAll}
            className="flex min-h-[34px] items-center justify-center rounded-md bg-brand px-3 py-1 text-[11px] font-bold text-white shadow-sm transition-colors hover:bg-brand-dark disabled:opacity-60"
          >
            {bulkProgress
              ? `Téléchargement (${bulkProgress.done}/${bulkProgress.total})…`
              : `⬇ Télécharger conception (${list.length} fichier${list.length > 1 ? 's' : ''})`}
          </button>
          {list.length > 4 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="text-[11px] font-semibold text-brand underline"
            >
              {expanded ? 'Réduire' : `Afficher les ${list.length} logos`}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(expanded ? list : list.slice(0, 4)).map((logo) => (
          <LogoFileTile key={logo.id} logo={logo} onZoom={setZoom} />
        ))}
      </div>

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

/**
 * Panneau dédié en haut de Broderie, Picage et Impression listant toutes les commandes
 * qui ont reçu des conceptions logo du Graphiste (même si aucune tâche n'est encore ouverte).
 */
export function StandaloneConceptionsLogoPanel({
  conceptions,
  excludeCommandeIds,
  title = 'Conceptions logo reçues',
}: {
  conceptions: ConceptionLogo[];
  excludeCommandeIds?: Set<string>;
  title?: string;
}) {
  const [openCmdId, setOpenCmdId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<ConceptionLogo | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<{ key: string; done: number; total: number } | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, { ref: string; client: string; latestAt: string; items: ConceptionLogo[] }>();
    for (const c of conceptions) {
      if (excludeCommandeIds?.has(c.commande_id)) continue;
      const existing = map.get(c.commande_id);
      if (existing) {
        existing.items.push(c);
      } else {
        map.set(c.commande_id, {
          ref: c.commandes?.reference || 'Commande',
          client: c.commandes?.clients?.nom || '',
          latestAt: c.created_at,
          items: [c],
        });
      }
    }
    return [...map.entries()];
  }, [conceptions, excludeCommandeIds]);

  const allItems = useMemo(() => grouped.flatMap(([, g]) => g.items), [grouped]);

  const toast = useToast();
  if (!grouped.length) return null;

  async function handleBulkDownload(key: string, items: ConceptionLogo[]) {
    setDownloadingKey({ key, done: 0, total: items.length });
    try {
      await downloadAllLogoFiles(items, (done, total) => setDownloadingKey({ key, done, total }));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Échec du téléchargement groupé', 'err');
    } finally {
      setDownloadingKey(null);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-surface/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-sm font-bold text-ink">
          {title} ({grouped.length} commande{grouped.length > 1 ? 's' : ''})
        </h2>
        {grouped.length > 1 && (
          <button
            type="button"
            disabled={downloadingKey !== null}
            onClick={() => handleBulkDownload('__all__', allItems)}
            className="flex min-h-[34px] items-center justify-center rounded-md bg-brand px-3 py-1 text-[11px] font-bold text-white shadow-sm transition-colors hover:bg-brand-dark disabled:opacity-60"
          >
            {downloadingKey?.key === '__all__'
              ? `Téléchargement (${downloadingKey.done}/${downloadingKey.total})…`
              : `⬇ Télécharger tout (${allItems.length} fichiers)`}
          </button>
        )}
      </div>
      <div className="flex flex-col gap-2">
        {grouped.map(([cmdId, grp]) => {
          const isOpen = openCmdId === cmdId || grouped.length === 1;
          const isDownloadingCmd = downloadingKey?.key === cmdId;
          return (
            <div key={cmdId} className="rounded-md border border-gray-200 bg-white p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setOpenCmdId(isOpen ? null : cmdId)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-ink px-2 py-0.5 font-mono font-bold text-white">{grp.ref}</span>
                    {grp.client && <span className="font-semibold text-ink">{grp.client}</span>}
                    <span className="rounded bg-surface px-2 py-0.5 font-semibold text-gray-700">
                      {grp.items.length} fichier{grp.items.length > 1 ? 's' : ''}
                    </span>
                    <span className="text-[10px] text-gray-400">{formatDateTime(grp.latestAt)}</span>
                  </div>
                  <span className="font-bold text-gray-500">{isOpen ? '▾' : '▸'}</span>
                </button>
                <button
                  type="button"
                  disabled={downloadingKey !== null}
                  onClick={() => handleBulkDownload(cmdId, grp.items)}
                  className="flex min-h-[34px] shrink-0 items-center justify-center rounded-md bg-brand px-3 py-1 text-[11px] font-bold text-white shadow-sm transition-colors hover:bg-brand-dark disabled:opacity-60"
                >
                  {isDownloadingCmd
                    ? `Téléchargement (${downloadingKey.done}/${downloadingKey.total})…`
                    : `⬇ Télécharger conception (${grp.items.length})`}
                </button>
              </div>
              {isOpen && (
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {grp.items.map((logo) => (
                    <LogoFileTile key={logo.id} logo={logo} onZoom={setZoom} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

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

const EMPLACEMENTS_LOGO_RAPIDES = ['Cœur / Poitrine', 'Dos', 'Manche G', 'Manche D', 'Col', 'Poche'];

/** Permet de compléter les détails logo (fichier, emplacement, quantités par taille 10/15/25 cm ou autre) sur une commande existante. */
export function QuickCompleteLogoBlock({
  commandeId,
  defaultDestination = 'impression',
  hasExistingLogos = false,
}: {
  commandeId: string | null | undefined;
  defaultDestination?: DestinationLogo;
  hasExistingLogos?: boolean;
}) {
  const { session, profile, hasAnyRole } = useAuth();
  const canEdit = hasAnyRole(['graphiste', 'commercial', 'responsable_impression', 'ordo', 'responsable', 'admin']);
  const qc = useQueryClient();
  const toast = useToast();

  const [open, setOpen] = useState(false);
  const [destination, setDestination] = useState<DestinationLogo>(defaultDestination);
  const [emplacement, setEmplacement] = useState('Cœur / Poitrine');
  const [notes, setNotes] = useState('');
  const [tailles, setTailles] = useState<LogoTailleQty[]>([{ taille: '10 cm', quantite: 1 }]);
  const [customTaille, setCustomTaille] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!commandeId || !canEdit) return null;

  function toggleQuickSize(sz: string) {
    setTailles((prev) => {
      const idx = prev.findIndex((x) => x.taille === sz);
      if (idx >= 0) return prev.filter((_, i) => i !== idx);
      return [...prev, { taille: sz, quantite: 1 }];
    });
  }

  function updateQty(idx: number, qty: number) {
    setTailles((prev) => prev.map((x, i) => (i === idx ? { ...x, quantite: Math.max(1, qty) } : x)));
  }

  function addCustomSize() {
    const clean = customTaille.trim();
    if (!clean) return;
    if (!tailles.some((x) => x.taille.toLowerCase() === clean.toLowerCase())) {
      setTailles((prev) => [...prev, { taille: clean, quantite: 1 }]);
    }
    setCustomTaille('');
  }

  async function handleSave() {
    if (!commandeId) return;
    if (!files.length) {
      toast('Veuillez choisir au moins un fichier logo (.ai, .pdf, .psd, .png, .jpeg…)', 'err');
      return;
    }
    const cleanTailles = tailles.filter((t) => t.taille.trim() && Number(t.quantite) > 0);
    setSaving(true);
    try {
      const rows = [];
      for (const f of files) {
        const up = await uploadLogoFile(f, `logos/${commandeId}`);
        rows.push({
          commande_id: commandeId,
          titre: up.fileName.replace(/\.[^.]+$/, ''),
          emplacement: emplacement.trim(),
          notes: notes.trim(),
          destination,
          file_url: up.url,
          file_name: up.fileName,
          file_ext: up.fileExt,
          mime_type: up.mimeType,
          tailles_logo: cleanTailles,
          created_by: session?.user.id ?? null,
          created_by_name: profile?.full_name ?? '',
        });
      }
      const { error } = await supabase.from('conceptions_logo').insert(rows);
      if (error) throw new Error(error.message);

      const { error: notifErr } = await supabase.rpc('notifier_conceptions_logo', {
        p_commande_id: commandeId,
        p_destination: destination,
        p_count: rows.length,
      });
      if (notifErr) console.warn('notifier_conceptions_logo:', notifErr.message);

      qc.invalidateQueries({ queryKey: ['conceptions_logo'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(`${rows.length} fichier(s) logo enregistré(s) (${DESTINATION_LOGO_LABELS[destination]}) ✔`, 'ok');
      setFiles([]);
      if (fileRef.current) fileRef.current.value = '';
      setNotes('');
      setOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur enregistrement logo', 'err');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-lg border border-dashed border-indigo-300 bg-indigo-50/40 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-indigo-950">
          {hasExistingLogos
            ? '📎 Ajouter un autre emplacement / logo sur cette commande'
            : '⚠ Aucun détail logo saisi — compléter maintenant'}
        </span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="min-h-[30px] rounded-md border border-indigo-400 bg-white px-2.5 text-[11px] font-bold text-indigo-900 hover:bg-indigo-700 hover:text-white"
        >
          {open ? '▴ Fermer' : '+ Ajouter emplacement / logo'}
        </button>
      </div>

      {open && (
        <div className="mt-2.5 flex flex-col gap-2.5 rounded-lg border border-indigo-200 bg-white p-3">
          <div>
            <label className="mb-1 block text-[11px] font-bold text-gray-700">
              Fichier(s) du logo * <span className="font-normal text-gray-500">(.ai, .pdf, .psd, .png, .jpg, .jpeg, .svg, .eps)</span>
            </label>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={ACCEPTED_LOGO_FORMATS}
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                if (picked.length) setFiles((prev) => [...prev, ...picked]);
                e.target.value = '';
              }}
              className="block w-full text-xs text-gray-700 file:mr-2 file:rounded file:border-0 file:bg-ink file:px-2.5 file:py-1.5 file:text-xs file:font-bold file:text-white"
            />
            {files.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {files.map((f, fi) => (
                  <span
                    key={`${f.name}-${fi}`}
                    className="inline-flex items-center gap-1.5 rounded border border-indigo-200 bg-indigo-50/60 px-2 py-0.5 text-[11px] font-semibold text-ink"
                  >
                    <span>📎 {f.name}</span>
                    <button
                      type="button"
                      onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== fi))}
                      className="font-bold text-brand"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-bold text-gray-700">Destination</label>
            <div className="flex flex-wrap gap-1.5">
              {([
                ['impression', '🖨 Impression DTF & Machine DTF'],
                ['broderie', '🧵 Broderie & Picage'],
                ['tous', '🧵 + 🖨 Broderie & DTF'],
              ] as const).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDestination(val)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                    destination === val
                      ? 'border-ink bg-ink text-white'
                      : 'border-gray-300 bg-white text-ink hover:border-ink'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-bold text-gray-700">Emplacement</label>
            <div className="mb-1.5 flex flex-wrap gap-1">
              {EMPLACEMENTS_LOGO_RAPIDES.map((emp) => (
                <button
                  key={emp}
                  type="button"
                  onClick={() => setEmplacement(emp)}
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    emplacement === emp
                      ? 'border-brand bg-brand text-white'
                      : 'border-gray-300 bg-white text-ink hover:border-brand'
                  }`}
                >
                  {emp}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={emplacement}
              onChange={(e) => setEmplacement(e.target.value)}
              placeholder="Ex: Cœur, Dos, Manche…"
              className="w-full rounded border border-gray-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-bold text-gray-700">Quantité par taille de logo</label>
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              {LOGO_TAILLES_RAPIDES.map((sz) => {
                const active = tailles.some((t) => t.taille === sz);
                return (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => toggleQuickSize(sz)}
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
                  value={customTaille}
                  onChange={(e) => setCustomTaille(e.target.value)}
                  placeholder="Autre (ex: 30 cm)"
                  className="w-32 rounded border border-gray-300 px-2 py-0.5 text-[11px]"
                />
                <button
                  type="button"
                  onClick={addCustomSize}
                  className="rounded border border-gray-300 bg-surface px-2 py-0.5 text-[11px] font-bold text-ink hover:border-ink"
                >
                  +
                </button>
              </div>
            </div>
            {tailles.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {tailles.map((t, ti) => (
                  <div key={ti} className="flex items-center gap-1.5 rounded border border-indigo-200 bg-indigo-50/60 px-2 py-1">
                    <span className="font-bold text-indigo-950">{t.taille}</span>
                    <input
                      type="number"
                      min={1}
                      value={t.quantite}
                      onChange={(e) => updateQty(ti, parseInt(e.target.value, 10) || 1)}
                      className="w-14 rounded border border-gray-300 bg-white px-1.5 py-0.5 text-center text-xs font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => setTailles((prev) => prev.filter((_, i) => i !== ti))}
                      className="text-gray-400 hover:text-brand"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Note complémentaire (optionnel)"
            className="w-full rounded border border-gray-300 px-2.5 py-1.5 text-xs"
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={saving || files.length === 0}
              onClick={() => void handleSave()}
              className="rounded bg-brand px-3.5 py-1.5 text-xs font-bold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              {saving ? 'Enregistrement…' : `✔ Enregistrer ${files.length > 1 ? `${files.length} logos` : 'détails logo'}`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
