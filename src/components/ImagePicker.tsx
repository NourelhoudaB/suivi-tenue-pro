import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useCatalogueProduits } from '../lib/planJour';
import { sanitizeHttpUrl } from '../lib/format';
import { useToast } from './Toast';
import { Btn, Input } from './ui';
import type { CatalogueProduit, SourceImage } from '../lib/types';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const BLOCKED_UPLOAD_EXTS = new Set(['html', 'htm', 'js', 'mjs', 'cjs', 'exe', 'bat', 'cmd', 'sh', 'php', 'jsp']);

/** Formats acceptés pour les fichiers logo (sans `image/*` qui force la galerie photo sur mobile/Windows et masque .ai/.psd/.pdf). */
export const ACCEPTED_LOGO_FORMATS =
  '.ai,.AI,.pdf,.PDF,.psd,.PSD,.png,.PNG,.jpg,.JPG,.jpeg,.JPEG,.webp,.WEBP,.svg,.SVG,.eps,.EPS';

const PREVIEWABLE_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']);
const PREVIEWABLE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);

/** Indique si un fichier logo peut être affiché dans une balise <img> (exclut .psd/.ai/.pdf/.eps même si le navigateur renvoie image/x-photoshop). */
export function isPreviewableLogoFile(fileNameOrExt?: string | null, mimeType?: string | null): boolean {
  const raw = (fileNameOrExt || '').trim().toLowerCase();
  const ext = raw.includes('.') ? (raw.split('.').pop() ?? '') : raw;
  if (ext) return PREVIEWABLE_IMAGE_EXTS.has(ext);
  return PREVIEWABLE_IMAGE_MIMES.has((mimeType || '').trim().toLowerCase());
}

export interface PickedImage {
  source: SourceImage;
  url: string;
  titre: string;
  produit_url?: string | null;
}

/** Compresse une image côté client en haute netteté (2000px max, JPEG 0.92) pour impression atelier claire. */
export async function compressImage(file: File, maxDim = 2000): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, w, h);
    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((blob) => resolve(blob ?? file), 'image/jpeg', 0.92);
    });
  } finally {
    bitmap.close();
  }
}

/** Upload un fichier (image compressée, PDF ou fichier .plt / .hpgl) dans le bucket task-images. */
export async function uploadToTaskImages(file: File, folder = 'tasks'): Promise<string> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Fichier trop volumineux (maximum 50 Mo).');
  }
  const lowerName = file.name.toLowerCase();
  const rawExt = lowerName.includes('.') ? (lowerName.split('.').pop()?.replace(/[^a-z0-9]/g, '') ?? '') : '';
  if (rawExt && BLOCKED_UPLOAD_EXTS.has(rawExt)) {
    throw new Error(`Type de fichier non autorisé (.${rawExt}).`);
  }
  const isImage = file.type.startsWith('image/') && file.type !== 'image/svg+xml';
  const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
  const isPlt = lowerName.endsWith('.plt');
  const isHpgl = lowerName.endsWith('.hpgl');
  const payload = isImage ? await compressImage(file, 2000) : file;
  const ext = isImage ? 'jpg' : isPdf ? 'pdf' : isPlt ? 'plt' : isHpgl ? 'hpgl' : (rawExt || 'bin');
  const contentType = isImage
    ? 'image/jpeg'
    : isPdf
      ? 'application/pdf'
      : isPlt || isHpgl
        ? 'application/octet-stream'
        : (file.type || 'application/octet-stream');
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('task-images').upload(path, payload, {
    contentType,
    upsert: false,
  });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from('task-images').getPublicUrl(path);
  return data.publicUrl;
}

/**
 * Upload d'un fichier conception logo (.ai, .pdf, .svg, .png, .jpg, .jpeg, .eps, .psd, .webp…)
 * SANS compression ni conversion, afin de conserver le fichier vectoriel / haute définition d'origine.
 */
export async function uploadLogoFile(
  file: File,
  folder = 'logos',
): Promise<{ url: string; fileName: string; fileExt: string; mimeType: string }> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Fichier trop volumineux (maximum 50 Mo).');
  }
  const lowerName = file.name.toLowerCase();
  const rawExt = lowerName.includes('.') ? (lowerName.split('.').pop()?.replace(/[^a-z0-9]/g, '') ?? '') : '';
  if (rawExt && BLOCKED_UPLOAD_EXTS.has(rawExt)) {
    throw new Error(`Type de fichier non autorisé (.${rawExt}).`);
  }
  const ext = rawExt || 'bin';
  const mimeByExt: Record<string, string> = {
    ai: 'application/postscript',
    eps: 'application/postscript',
    pdf: 'application/pdf',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    psd: 'application/octet-stream',
  };
  const contentType = mimeByExt[ext] || file.type || 'application/octet-stream';
  const safeBase = file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 48) || 'logo';
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${safeBase}.${ext}`;
  const { error } = await supabase.storage.from('task-images').upload(path, file, {
    contentType,
    upsert: false,
  });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from('task-images').getPublicUrl(path);
  return {
    url: data.publicUrl,
    fileName: file.name,
    fileExt: ext.toUpperCase(),
    mimeType: contentType,
  };
}

/** Télécharge un fichier distant en conservant son nom exact (ex: logo.ai, logo.pdf). */
export async function downloadLogoFile(url: string, fileName: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Téléchargement impossible');
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName || 'logo';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
  } catch {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'logo';
    a.target = '_blank';
    a.rel = 'noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

/** Télécharge tous les fichiers d'une conception en conservant leur nom d'origine. */
export async function downloadAllLogoFiles(
  files: Array<{ file_url: string; file_name: string }>,
  onProgress?: (done: number, total: number) => void,
) {
  const total = files.length;
  for (let i = 0; i < total; i++) {
    const f = files[i];
    await downloadLogoFile(f.file_url, f.file_name);
    onProgress?.(i + 1, total);
    if (i < total - 1) {
      await new Promise((resolve) => setTimeout(resolve, 260));
    }
  }
}

/** Visionneuse plein écran au clic sur une miniature. */
export function ImageLightbox({ url, titre, produitUrl, onClose }: {
  url: string; titre?: string; produitUrl?: string | null; onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const safeProduitUrl = sanitizeHttpUrl(produitUrl);
  const safeImgUrl = sanitizeHttpUrl(url) ?? '';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div className="mb-3 flex w-full max-w-2xl items-center justify-between text-white" onClick={(e) => e.stopPropagation()}>
        <span className="truncate text-sm font-semibold">{titre || 'Aperçu image'}</span>
        <div className="flex items-center gap-2">
          {safeProduitUrl && (
            <a
              href={safeProduitUrl} target="_blank" rel="noreferrer"
              className="rounded border border-white/40 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
            >
              Voir sur tenuepro.tn
            </a>
          )}
          <button
            type="button" onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded bg-white/15 px-3 text-lg font-bold text-white"
            aria-label="Fermer"
          >✕</button>
        </div>
      </div>
      <img
        src={safeImgUrl} alt={titre || ''}
        referrerPolicy="no-referrer"
        className="max-h-[82vh] max-w-full rounded object-contain"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}

function isGenericFileCaption(raw?: string | null): boolean {
  if (!raw) return true;
  const s = raw.trim();
  if (!s) return true;
  if (/^whatsapp\s+image/i.test(s)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  if (/^(img|dsc|pxl|photo)[-_]?\d+/i.test(s)) return true;
  return false;
}

/** Ouvre une fenêtre d'impression pleine page A4 (1 grande photo nette par page). */
export function printClearImages(images: PickedImage[], title = 'Photos article') {
  if (!images.length) return;
  const w = window.open('', '_blank', 'width=960,height=800');
  if (!w) {
    window.print();
    return;
  }
  const safe = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pages = images
    .map((im, idx) => {
      const safeUrl = sanitizeHttpUrl(im.url);
      if (!safeUrl) return '';
      const cap = !isGenericFileCaption(im.titre) ? im.titre : '';
      const counter = images.length > 1 ? ` (${idx + 1}/${images.length})` : '';
      return `
      <section class="print-page">
        <div class="header">
          <h1>${safe(title)}${counter}</h1>
          ${cap ? `<div class="sub">${safe(cap)}</div>` : ''}
        </div>
        <div class="img-wrap">
          <img src="${safe(safeUrl)}" alt="${safe(cap || title)}" />
        </div>
      </section>`;
    })
    .join('');
  w.document.write(`<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>${safe(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 8mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #111; font-family: system-ui, -apple-system, sans-serif; }
    .print-page {
      width: 100%;
      height: 277mm;
      display: flex;
      flex-direction: column;
      page-break-after: always;
      break-after: page;
    }
    .print-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .header {
      flex: 0 0 auto;
      padding-bottom: 4mm;
      margin-bottom: 4mm;
      border-bottom: 2px solid #111;
    }
    h1 { font-size: 16pt; font-weight: 800; margin: 0; line-height: 1.2; }
    .sub { margin-top: 2mm; font-size: 11pt; font-weight: 600; color: #374151; }
    .img-wrap {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
    }
    .img-wrap img {
      width: 100%;
      height: 100%;
      max-width: 192mm;
      max-height: 252mm;
      object-fit: contain;
      display: block;
      image-rendering: auto;
    }
  </style>
</head>
<body>
  ${pages}
  <script>
    Promise.all(Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; })))
      .then(() => { window.focus(); window.print(); });
  </script>
</body>
</html>`);
  w.document.close();
}

/** Galerie d'images d'articles grand format, très claire (zoom plein écran + impression A4 pleine page). */
export function ClearArticleImages({
  images,
  title = 'Photos article',
  label = '🖼 Photos de l’article',
  printable = true,
  compact = false,
}: {
  images: PickedImage[];
  title?: string;
  label?: string;
  printable?: boolean;
  compact?: boolean;
}) {
  const [zoom, setZoom] = useState<PickedImage | null>(null);
  if (!images.length) return null;

  return (
    <div className="clear-print-gallery flex flex-col gap-2.5 rounded-xl border border-gray-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wide text-ink">
          {label} ({images.length})
        </span>
        {printable && (
          <button
            type="button"
            onClick={() => printClearImages(images, title)}
            className="no-print inline-flex min-h-[36px] items-center gap-1 rounded-md border border-brand bg-brand px-3 py-1 text-xs font-bold text-white shadow-sm hover:bg-brand-dark"
          >
            🖨 Imprimer pleine page ({images.length})
          </button>
        )}
      </div>
      <div className={`grid gap-3 ${images.length === 1 ? 'grid-cols-1 max-w-xl' : compact ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'}`}>
        {images.map((img, i) => {
          const cap = !isGenericFileCaption(img.titre) ? img.titre : '';
          return (
            <button
              key={`${img.url}-${i}`}
              type="button"
              onClick={() => setZoom(img)}
              className="group flex flex-col overflow-hidden rounded-lg border-2 border-gray-200 bg-white p-2 text-left shadow-sm transition-colors hover:border-brand"
              title="Cliquer pour agrandir en plein écran"
            >
              <div className={`flex w-full items-center justify-center overflow-hidden rounded bg-[#FAFAFA] ${compact ? 'h-56 sm:h-64' : 'h-72 sm:h-96'}`}>
                <img
                  src={img.url}
                  alt={cap || title}
                  className="h-full w-full object-contain transition-transform group-hover:scale-[1.02]"
                />
              </div>
              {cap && (
                <div className="mt-1.5 truncate px-1 text-xs font-semibold text-ink">
                  {cap}
                </div>
              )}
            </button>
          );
        })}
      </div>
      {zoom && (
        <ImageLightbox
          url={zoom.url}
          titre={zoom.titre}
          produitUrl={zoom.produit_url}
          onClose={() => setZoom(null)}
        />
      )}
    </div>
  );
}

/** Grille de miniatures cliquables (zoom plein écran). */
export function ImageThumbs({ images, onRemove }: {
  images: PickedImage[];
  onRemove?: (idx: number) => void;
}) {
  const [zoom, setZoom] = useState<PickedImage | null>(null);
  if (!images.length) return null;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {images.map((img, i) => (
          <div key={`${img.url}-${i}`} className="relative h-16 w-16 overflow-hidden rounded border border-gray-200 bg-surface">
            <button type="button" onClick={() => setZoom(img)} className="h-full w-full">
              <img src={img.url} alt={img.titre} className="h-full w-full object-cover" loading="lazy" />
            </button>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(i)}
                className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-[10px] font-bold text-white"
                aria-label="Retirer l'image"
              >✕</button>
            )}
          </div>
        ))}
      </div>
      {zoom && (
        <ImageLightbox url={zoom.url} titre={zoom.titre} produitUrl={zoom.produit_url} onClose={() => setZoom(null)} />
      )}
    </>
  );
}

/** Sélecteur d'images : Catalogue Tenue Pro + Upload caméra/galerie + URL. */
export default function ImagePicker({
  images,
  onChange,
  onSelectProductTitle,
  onSelectCatalogueProduct,
  defaultTab = 'catalogue',
}: {
  images: PickedImage[];
  onChange: (next: PickedImage[]) => void;
  onSelectProductTitle?: (title: string) => void;
  onSelectCatalogueProduct?: (product: CatalogueProduit, couleur?: string) => void;
  defaultTab?: 'catalogue' | 'upload' | 'url';
}) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'catalogue' | 'upload' | 'url'>(defaultTab);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [collection, setCollection] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlTitle, setUrlTitle] = useState('');

  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(id);
  }, [search]);

  const { data: produits, isLoading } = useCatalogueProduits(debouncedSearch, open);
  const isManager = profile?.role === 'admin' || profile?.role === 'responsable' || profile?.role === 'ordo';

  async function syncCatalogue() {
    setSyncing(true);
    setSyncError('');
    try {
      const { data, error } = await supabase.functions.invoke('fetch-catalog', {
        body: collection.trim() ? { collection: collection.trim() } : {},
      });
      if (error) throw new Error(error.message);
      if (data?.error) throw new Error(data.error);
      qc.invalidateQueries({ queryKey: ['catalogue_produits'] });
      toast(
        `Catalogue synchronisé (${data?.count ?? 0} articles · +${data?.added ?? 0} nouveau(x), ${data?.new_colors_count ?? 0} nouvelle(s) couleur(s), ${data?.not_found_count ?? 0} introuvable(s))`,
        'ok',
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Synchronisation impossible';
      setSyncError(`Catalogue Tenue Pro temporairement indisponible (${msg}). Utilisez l'import manuel ci-dessous.`);
    } finally {
      setSyncing(false);
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToTaskImages(file, 'tasks');
      onChange([...images, { source: 'upload', url, titre: file.name.replace(/\.[^.]+$/, '') }]);
      toast('Photo ajoutée', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Échec upload photo', 'err');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  function addUrl() {
    const u = sanitizeHttpUrl(urlInput);
    if (!u) {
      if (urlInput.trim()) toast('URL invalide (utilisez http:// ou https://)', 'err');
      return;
    }
    onChange([...images, { source: 'url', url: u, titre: urlTitle.trim() || 'Image' }]);
    setUrlInput('');
    setUrlTitle('');
    toast('Image ajoutée', 'ok');
  }

  return (
    <div className="flex flex-col gap-2">
      <ImageThumbs
        images={images}
        onRemove={(idx) => onChange(images.filter((_, i) => i !== idx))}
      />

      <div className="flex flex-wrap gap-2">
        <label className="inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-brand/50 bg-white px-3 text-xs font-bold text-ink transition-colors hover:border-brand hover:text-brand">
          <span>{uploading ? 'Compression et envoi…' : '📸 Importer une image (PC / Galerie)'}</span>
          <input type="file" accept="image/*" className="hidden" disabled={uploading} onChange={handleFile} />
        </label>
        <Btn
          type="button"
          variant="ghost"
          onClick={() => {
            if (open && tab === 'catalogue') {
              setOpen(false);
            } else {
              setTab('catalogue');
              setOpen(true);
            }
          }}
          className="!min-h-[40px] flex-1 text-xs"
        >
          {open && tab === 'catalogue' ? 'Fermer le catalogue' : '📦 Catalogue Tenue Pro / URL'}
        </Btn>
      </div>

      {open && (
        <div className="rounded border border-gray-200 bg-surface p-3">
          <div className="mb-3 flex gap-1">
            {([
              ['catalogue', 'Catalogue Tenue Pro'],
              ['upload', 'Caméra / Galerie'],
              ['url', 'Lien URL'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k} type="button" onClick={() => setTab(k)}
                className={`min-h-[42px] flex-1 rounded px-2 text-xs font-semibold ${tab === k ? 'bg-brand text-white' : 'bg-white text-gray-700 border border-gray-300'}`}
              >{lbl}</button>
            ))}
          </div>

          {tab === 'catalogue' && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                <Input
                  placeholder="Rechercher un produit Tenue Pro…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="min-w-0 flex-1"
                />
                {isManager && (
                  <Btn type="button" variant="ghost" disabled={syncing} onClick={syncCatalogue} className="text-xs">
                    {syncing ? 'Synchro…' : '↻ Synchroniser'}
                  </Btn>
                )}
              </div>
              {isManager && (
                <div className="flex items-center justify-between text-[11px] text-gray-500">
                  <span>{produits?.length ?? 0} article(s) affiché(s) depuis tenuepro.tn</span>
                  {produits?.[0]?.synced_at && (
                    <span>Synchro : {new Date(produits[0].synced_at).toLocaleDateString('fr-FR')}</span>
                  )}
                </div>
              )}
              {isManager && (
                <Input
                  placeholder="Collection Shopify optionnelle (ex: vestes-de-cuisine)"
                  value={collection}
                  onChange={(e) => setCollection(e.target.value)}
                  className="text-xs"
                />
              )}
              {syncError && (
                <div className="rounded border border-brand bg-red-50 p-2 text-xs text-brand">
                  {syncError}{' '}
                  <button type="button" className="underline font-semibold" onClick={() => setTab('upload')}>
                    Passer à l'import manuel
                  </button>
                </div>
              )}
              {isLoading ? (
                <p className="py-4 text-center text-xs text-gray-500">Chargement du catalogue…</p>
              ) : !produits?.length ? (
                <p className="py-4 text-center text-xs text-gray-500">
                  Aucun produit en cache. {isManager ? 'Cliquez sur « Synchroniser » ou utilisez l\'import manuel.' : 'Demandez à un responsable de synchroniser le catalogue.'}
                </p>
              ) : (
                <div className="grid max-h-72 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
                  {produits.flatMap((p) => {
                    const colors = Array.isArray(p.couleurs) && p.couleurs.length > 0 ? p.couleurs : [null];
                    return colors.map((col) => {
                      const imgUrl = (col && p.couleurs_images?.[col]) || p.image_url;
                      const label = col ? `${p.titre} — ${col}` : p.titre;
                      const isNewColor = Boolean(col && p.new_colors?.includes(col));
                      return (
                        <button
                          key={`${p.id}-${col ?? 'default'}`}
                          type="button"
                          onClick={() => {
                            onChange([...images, { source: 'catalogue', url: imgUrl, titre: label, produit_url: p.url }]);
                            onSelectProductTitle?.(p.titre);
                            onSelectCatalogueProduct?.(p, col ?? undefined);
                            toast(`Attaché : ${label}`, 'ok');
                          }}
                          className="flex flex-col overflow-hidden rounded border border-gray-200 bg-white text-left hover:border-brand"
                        >
                          {imgUrl ? (
                            <img src={imgUrl} alt={label} referrerPolicy="no-referrer" className="h-24 w-full object-cover" loading="lazy" />
                          ) : (
                            <div className="flex h-24 items-center justify-center bg-gray-100 text-xs text-gray-400">Sans image</div>
                          )}
                          <div className="p-2">
                            <div className="flex flex-wrap items-center gap-1">
                              {(p.is_new || isNewColor) && (
                                <span className="rounded bg-green-100 px-1.5 py-0.5 text-[9px] font-bold text-green-800">Nouveau</span>
                              )}
                              {p.statut_site === 'introuvable' && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-900">Introuvable sur le site</span>
                              )}
                            </div>
                            <div className="line-clamp-2 text-xs font-semibold text-ink">{p.titre}</div>
                            {col && (
                              <div className="mt-0.5 truncate text-[11px] font-bold text-brand">
                                🎨 {col}
                              </div>
                            )}
                            {p.prix && <div className="text-[11px] text-gray-500">{p.prix} DT</div>}
                          </div>
                        </button>
                      );
                    });
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'upload' && (
            <div className="flex flex-col gap-2">
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex min-h-[52px] cursor-pointer items-center justify-center rounded border-2 border-dashed border-gray-300 bg-white px-4 text-center text-sm font-semibold text-ink hover:border-brand">
                  <span>{uploading ? 'Compression et envoi…' : '🖼 Choisir une image (PC / Galerie)'}</span>
                  <input type="file" accept="image/*" className="hidden" disabled={uploading} onChange={handleFile} />
                </label>
                <label className="flex min-h-[52px] cursor-pointer items-center justify-center rounded border-2 border-dashed border-gray-300 bg-white px-4 text-center text-sm font-semibold text-ink hover:border-brand">
                  <span>{uploading ? 'Compression et envoi…' : '📸 Prendre une photo (Caméra)'}</span>
                  <input type="file" accept="image/*" capture="environment" className="hidden" disabled={uploading} onChange={handleFile} />
                </label>
              </div>
              <p className="text-[11px] text-gray-500">Compression automatique (~2000px) avant envoi vers Supabase Storage.</p>
            </div>
          )}

          {tab === 'url' && (
            <div className="flex flex-col gap-2">
              <Input placeholder="https://… (URL de l'image)" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} />
              <Input placeholder="Titre (optionnel)" value={urlTitle} onChange={(e) => setUrlTitle(e.target.value)} />
              <Btn type="button" onClick={addUrl} disabled={!urlInput.trim()}>Ajouter l'image</Btn>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
