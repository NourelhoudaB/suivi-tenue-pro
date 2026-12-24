import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { downloadAllLogoFiles, downloadLogoFile, ImageLightbox } from './ImagePicker';
import { useToast } from './Toast';
import { formatDateTime } from '../lib/format';
import type { ConceptionLogo, DestinationLogo } from '../lib/types';

export function isPreviewableImage(c: Pick<ConceptionLogo, 'file_ext' | 'mime_type'>): boolean {
  const ext = (c.file_ext || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) return true;
  return (c.mime_type || '').startsWith('image/');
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
      if (error) return [] as ConceptionLogo[];
      return (data ?? []) as unknown as ConceptionLogo[];
    },
  });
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
            <div className="truncate text-[10px] font-medium text-brand">{logo.emplacement}</div>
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
