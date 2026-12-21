import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { downloadLogoFile, ImageLightbox } from './ImagePicker';
import { formatDateTime } from '../lib/format';
import type { ConceptionLogo, DestinationLogo } from '../lib/types';

export function isPreviewableImage(c: Pick<ConceptionLogo, 'file_ext' | 'mime_type'>): boolean {
  const ext = (c.file_ext || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) return true;
  return (c.mime_type || '').startsWith('image/');
}

export const DESTINATION_LOGO_LABELS: Record<DestinationLogo, string> = {
  broderie: '🧵 Broderie + Picage',
  impression: '🖨 Impression DTF',
  tous: '🧵 Broderie + Picage & 🖨 Impression DTF',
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
  const [downloading, setDownloading] = useState(false);
  const canPreview = isPreviewableImage(logo);
  const extLabel = (logo.file_ext || 'FILE').toUpperCase();

  async function handleDownload() {
    setDownloading(true);
    try {
      await downloadLogoFile(logo.file_url, logo.file_name);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="flex flex-col justify-between gap-2 rounded border border-purple-200 bg-white p-2 text-xs shadow-sm">
      <div className="flex items-start gap-2">
        {canPreview ? (
          <button
            type="button"
            onClick={() => onZoom(logo)}
            className="h-12 w-12 shrink-0 overflow-hidden rounded border border-gray-200 bg-surface"
            title="Agrandir l'aperçu"
          >
            <img src={logo.file_url} alt={logo.file_name} className="h-full w-full object-contain" loading="lazy" />
          </button>
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-purple-300 bg-purple-100 font-mono text-[11px] font-extrabold text-purple-900">
            .{extLabel}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-bold text-ink" title={logo.titre || logo.file_name}>
            {logo.titre || logo.file_name}
          </div>
          <div className="truncate text-[10px] text-gray-500" title={logo.file_name}>
            {logo.file_name} · <span className="font-mono font-bold text-purple-800">{extLabel}</span>
          </div>
          {logo.emplacement && (
            <div className="truncate text-[10px] font-semibold text-brand">📍 {logo.emplacement}</div>
          )}
          {logo.notes && (
            <div className="line-clamp-2 text-[10px] text-gray-600">{logo.notes}</div>
          )}
        </div>
      </div>
      <button
        type="button"
        disabled={downloading}
        onClick={handleDownload}
        className="flex min-h-[34px] w-full items-center justify-center gap-1 rounded bg-purple-700 px-2.5 py-1 text-[11px] font-bold text-white transition-colors hover:bg-purple-800 disabled:opacity-60"
      >
        {downloading ? 'Téléchargement…' : '⬇ Télécharger logo'}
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

  const list = useMemo(
    () => (commandeId ? conceptions.filter((c) => c.commande_id === commandeId) : []),
    [commandeId, conceptions],
  );

  if (!list.length) return null;

  return (
    <div className="flex flex-col gap-2 rounded border border-purple-300 bg-purple-50/60 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-purple-950">
          🎨 Conceptions logo reçues du Graphiste ({list.length})
        </div>
        {list.length > 4 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-[11px] font-semibold text-purple-800 underline"
          >
            {expanded ? 'Réduire' : `Afficher les ${list.length} logos`}
          </button>
        )}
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
 * Panneau dédié en haut/bas de Broderie, Picage et Impression listant toutes les commandes
 * qui ont reçu des conceptions logo du Graphiste (même si aucune tâche n'est encore ouverte).
 */
export function StandaloneConceptionsLogoPanel({
  conceptions,
  excludeCommandeIds,
  title = '🎨 Conceptions logo envoyées par le Graphiste',
}: {
  conceptions: ConceptionLogo[];
  excludeCommandeIds?: Set<string>;
  title?: string;
}) {
  const [openCmdId, setOpenCmdId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<ConceptionLogo | null>(null);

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

  if (!grouped.length) return null;

  return (
    <div className="flex flex-col gap-2 rounded-lg border-2 border-purple-300 bg-purple-50/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-serif text-sm font-bold text-purple-950">
          {title} ({grouped.length} commande{grouped.length > 1 ? 's' : ''})
        </h2>
      </div>
      <div className="flex flex-col gap-2">
        {grouped.map(([cmdId, grp]) => {
          const isOpen = openCmdId === cmdId || grouped.length === 1;
          return (
            <div key={cmdId} className="rounded border border-purple-200 bg-white p-2.5">
              <button
                type="button"
                onClick={() => setOpenCmdId(isOpen ? null : cmdId)}
                className="flex w-full items-center justify-between gap-2 text-left text-xs"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-ink px-2 py-0.5 font-mono font-bold text-white">{grp.ref}</span>
                  {grp.client && <span className="font-bold text-ink">{grp.client}</span>}
                  <span className="rounded bg-purple-100 px-2 py-0.5 font-bold text-purple-900">
                    {grp.items.length} logo{grp.items.length > 1 ? 's' : ''}
                  </span>
                  <span className="text-[10px] text-gray-500">{formatDateTime(grp.latestAt)}</span>
                </div>
                <span className="font-bold text-purple-800">{isOpen ? '▾' : '▸'}</span>
              </button>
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
