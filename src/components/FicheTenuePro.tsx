import { useState } from 'react';
import { ImageLightbox } from './ImagePicker';
import { mergeTaskAndCommandeImages, useCommandeImages } from '../lib/planJour';
import type { ArticleSpecs, TailleQte, TaskImage } from '../lib/types';
import { ArticleSpecsBadges } from './ArticleSpecsBadges';

export interface FicheMatelassageRow {
  taille: string;
  couleur: string;
  n_rolo: string;
  metrage: string;
  n_plis: string;
  rester: string;
  imp_bro: string;
}

export interface FicheHeaderData {
  client: string;
  telephone: string;
  nt_ref: string;
  modele: string;
  date_entree: string;
  date_sortie: string;
  rque: string;
  type_marquage: string; // Impression / Broderie / Sans
  date_max: string;
}

export function parseFicheRows(raw: string | undefined, fallbackTailles?: TailleQte[], fallbackCouleur?: string): FicheMatelassageRow[] {
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed as FicheMatelassageRow[];
    } catch { /* fallback */ }
  }
  if (fallbackTailles?.length) {
    return fallbackTailles.map((t) => ({
      taille: t.taille,
      couleur: fallbackCouleur ?? '',
      n_rolo: '',
      metrage: '',
      n_plis: '',
      rester: '',
      imp_bro: '',
    }));
  }
  return [{ taille: '', couleur: fallbackCouleur ?? '', n_rolo: '', metrage: '', n_plis: '', rester: '', imp_bro: '' }];
}

/**
 * Bloc « Commande | QUANTITÉ | PHOTO » fidèle aux fiches Tenue Pro (Impression / Broderie).
 */
export function FicheCommandeCard({
  client, telephone, typeMarquage, emplacements, dateMax, modele, tailles, images, commandeId, specs,
}: {
  client: string;
  telephone?: string;
  typeMarquage?: string;
  emplacements?: string;
  dateMax?: string;
  modele: string;
  tailles?: TailleQte[];
  images?: TaskImage[];
  commandeId?: string | null;
  specs?: ArticleSpecs | null;
}) {
  const [zoom, setZoom] = useState<TaskImage | null>(null);
  const { data: fallbackByCmd } = useCommandeImages(commandeId && (!images || images.length === 0) ? [commandeId] : []);
  const displayImages = mergeTaskAndCommandeImages(images, commandeId ? fallbackByCmd?.[commandeId] : undefined);
  return (
    <div className="overflow-hidden rounded border border-gray-300 bg-white">
      {/* Bandeau beige/gris clair identique à la fiche papier */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-300 bg-[#edeae1] px-3 py-2 text-xs">
        <div>
          <span className="font-bold text-ink">CLIENT : </span>
          <span className="font-bold text-brand">{client || '—'}</span>
          {telephone && <span className="ml-2 font-semibold text-brand">{telephone}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {typeMarquage && (
            <span className="rounded border border-brand/30 bg-white px-2 py-0.5 font-bold text-brand">
              🧵 {typeMarquage}
            </span>
          )}
          {emplacements && (
            <span className="rounded border border-gray-300 bg-white px-2 py-0.5 font-semibold text-ink">
              📍 {emplacements}
            </span>
          )}
          {dateMax && <span className="font-bold text-ink">{dateMax}</span>}
        </div>
      </div>

      {/* Tableau 3 colonnes : Commande | QUANTITÉ | PHOTO */}
      <div className="grid grid-cols-1 divide-y divide-gray-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="bg-[#f5f3ec] p-3">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-gray-500">Commande</div>
          <div className="text-base font-bold text-ink">{modele || '—'}</div>
          <ArticleSpecsBadges
            specs={{
              ...specs,
              marquage: specs?.marquage || typeMarquage || undefined,
              emplacement: specs?.emplacement || emplacements || undefined,
            }}
            compact
          />
        </div>

        <div className="p-3">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-brand">Quantité</div>
          {tailles?.length ? (
            <ul className="space-y-0.5 text-sm font-bold text-ink">
              {tailles.map((t, i) => (
                <li key={i}>{t.quantite > 0 ? `${t.quantite} / ${t.taille}` : t.taille}</li>
              ))}
            </ul>
          ) : (
            <span className="text-xs text-gray-400">Non renseignée</span>
          )}
        </div>

        <div className="p-3">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-brand">Photo</div>
          {displayImages.length ? (
            <div className="flex flex-wrap gap-2">
              {displayImages.map((im) => (
                <button key={im.id} type="button" onClick={() => setZoom(im)}>
                  <img
                    src={im.url}
                    alt={im.titre}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="h-20 w-20 rounded border bg-white object-cover"
                  />
                </button>
              ))}
            </div>
          ) : (
            <span className="text-xs text-gray-400">Aucune photo</span>
          )}
        </div>
      </div>

      {zoom && <ImageLightbox url={zoom.url} titre={zoom.titre} produitUrl={zoom.produit_url} onClose={() => setZoom(null)} />}
    </div>
  );
}

/**
 * Tableau de fiche Matelassage / Coupe identique à la fiche papier Tenue Pro :
 * En-tête : Client | N°T/Ref | Modèle / Date entrée | Date sortie | Rque
 * Colonnes : Taille | Couleur | N°Rolo | Métrage | N°plis | Rester | Imp/Bro
 */
export function FichePapierTable({
  header,
  onHeaderChange,
  rows,
  onRowsChange,
  readOnly = false,
}: {
  header: FicheHeaderData;
  onHeaderChange: (patch: Partial<FicheHeaderData>) => void;
  rows: FicheMatelassageRow[];
  onRowsChange: (next: FicheMatelassageRow[]) => void;
  readOnly?: boolean;
}) {
  const totalPlis = rows.reduce((s, r) => s + (parseInt(r.n_plis, 10) || 0), 0);
  const totalMetrage = rows.reduce((s, r) => s + (parseFloat(r.metrage.replace(',', '.')) || 0), 0);

  function updateCell(idx: number, key: keyof FicheMatelassageRow, val: string) {
    onRowsChange(rows.map((r, i) => (i === idx ? { ...r, [key]: val } : r)));
  }

  function addRow() {
    onRowsChange([...rows, { taille: '', couleur: '', n_rolo: '', metrage: '', n_plis: '', rester: '', imp_bro: '' }]);
  }

  function removeRow(idx: number) {
    if (rows.length <= 1) return;
    onRowsChange(rows.filter((_, i) => i !== idx));
  }

  const cellCls = 'w-full min-w-[64px] bg-transparent px-1.5 py-2 text-xs font-medium text-ink focus:bg-red-50/40 focus:outline-none';

  return (
    <div className="overflow-hidden rounded border border-gray-400 bg-white">
      {/* En-tête 2 lignes × 3 colonnes (identique à la fiche papier) */}
      <div className="grid grid-cols-3 divide-x divide-gray-300 border-b border-gray-300 text-xs">
        <div className="p-2">
          <div className="text-[10px] font-bold text-brand">Client</div>
          <input
            disabled={readOnly}
            value={header.client}
            onChange={(e) => onHeaderChange({ client: e.target.value })}
            placeholder="Client / Stock"
            className="mt-0.5 w-full font-semibold text-ink focus:outline-none"
          />
        </div>
        <div className="p-2">
          <div className="text-[10px] font-bold text-brand">N°T/Ref</div>
          <input
            disabled={readOnly}
            value={header.nt_ref}
            onChange={(e) => onHeaderChange({ nt_ref: e.target.value })}
            placeholder="Réf. tracé"
            className="mt-0.5 w-full font-semibold text-ink focus:outline-none"
          />
        </div>
        <div className="p-2">
          <div className="text-[10px] font-bold text-brand">Modèle</div>
          <input
            disabled={readOnly}
            value={header.modele}
            onChange={(e) => onHeaderChange({ modele: e.target.value })}
            placeholder="Nom modèle"
            className="mt-0.5 w-full font-semibold text-ink focus:outline-none"
          />
        </div>
      </div>

      <div className="grid grid-cols-3 divide-x divide-gray-300 border-b border-gray-400 text-xs">
        <div className="p-2">
          <div className="text-[10px] font-bold text-brand">Date entrée</div>
          <input
            type="date"
            disabled={readOnly}
            value={header.date_entree}
            onChange={(e) => onHeaderChange({ date_entree: e.target.value })}
            className="mt-0.5 w-full text-xs text-ink focus:outline-none"
          />
        </div>
        <div className="p-2">
          <div className="text-[10px] font-bold text-brand">Date sortie</div>
          <input
            type="date"
            disabled={readOnly}
            value={header.date_sortie}
            onChange={(e) => onHeaderChange({ date_sortie: e.target.value })}
            className="mt-0.5 w-full text-xs text-ink focus:outline-none"
          />
        </div>
        <div className="p-2">
          <div className="text-[10px] font-bold text-brand">Rque</div>
          <input
            disabled={readOnly}
            value={header.rque}
            onChange={(e) => onHeaderChange({ rque: e.target.value })}
            placeholder="Remarque…"
            className="mt-0.5 w-full text-xs text-ink focus:outline-none"
          />
        </div>
      </div>

      {/* Tableau 7 colonnes : Taille | Couleur | N°Rolo | Métrage | N°plis | Rester | Imp/Bro */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-gray-400 bg-surface text-[11px] font-bold text-brand">
              <th className="border-r border-gray-300 px-2 py-2">Taille</th>
              <th className="border-r border-gray-300 px-2 py-2">Couleur</th>
              <th className="border-r border-gray-300 px-2 py-2">N°Rolo</th>
              <th className="border-r border-gray-300 px-2 py-2">Métrage</th>
              <th className="border-r border-gray-300 px-2 py-2">N°plis</th>
              <th className="border-r border-gray-300 px-2 py-2">Rester</th>
              <th className="px-2 py-2">Imp/Bro</th>
              {!readOnly && <th className="w-8" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="border-r border-gray-200">
                  <input disabled={readOnly} value={r.taille} onChange={(e) => updateCell(i, 'taille', e.target.value)} placeholder="1/2/3" className={cellCls} />
                </td>
                <td className="border-r border-gray-200">
                  <input disabled={readOnly} value={r.couleur} onChange={(e) => updateCell(i, 'couleur', e.target.value)} placeholder="Marron" className={cellCls} />
                </td>
                <td className="border-r border-gray-200">
                  <input disabled={readOnly} value={r.n_rolo} onChange={(e) => updateCell(i, 'n_rolo', e.target.value)} placeholder="R1" className={cellCls} />
                </td>
                <td className="border-r border-gray-200">
                  <input disabled={readOnly} inputMode="decimal" value={r.metrage} onChange={(e) => updateCell(i, 'metrage', e.target.value)} placeholder="m" className={cellCls} />
                </td>
                <td className="border-r border-gray-200">
                  <input disabled={readOnly} inputMode="numeric" value={r.n_plis} onChange={(e) => updateCell(i, 'n_plis', e.target.value)} placeholder="0" className={`${cellCls} font-bold`} />
                </td>
                <td className="border-r border-gray-200">
                  <input disabled={readOnly} value={r.rester} onChange={(e) => updateCell(i, 'rester', e.target.value)} placeholder="—" className={cellCls} />
                </td>
                <td>
                  <input disabled={readOnly} value={r.imp_bro} onChange={(e) => updateCell(i, 'imp_bro', e.target.value)} placeholder="Imp/Bro" className={cellCls} />
                </td>
                {!readOnly && (
                  <td className="text-center">
                    {rows.length > 1 && (
                      <button type="button" onClick={() => removeRow(i)} className="px-1.5 text-brand" aria-label="Supprimer ligne">✕</button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pied de fiche : totaux + ajouter ligne */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-300 bg-surface px-3 py-2 text-xs">
        <div className="flex gap-3 font-semibold text-ink">
          <span>Total plis : <strong className="text-brand">{totalPlis}</strong></span>
          {totalMetrage > 0 && <span>Métrage : <strong>{totalMetrage.toFixed(1)} m</strong></span>}
        </div>
        {!readOnly && (
          <button type="button" onClick={addRow} className="no-print rounded border border-brand bg-white px-2.5 py-1 text-xs font-semibold text-brand">
            + Ligne
          </button>
        )}
      </div>
    </div>
  );
}

/** Imprime une seule fiche (par id DOM) ou la page entière si aucun id n'est fourni. Supporte le format A5. */
export function printFiche(cardId?: string, format: 'default' | 'a5' = 'default') {
  const isA5 = format === 'a5';
  let a5StyleEl: HTMLStyleElement | null = null;
  if (isA5) {
    document.getElementById('print-page-a5-style')?.remove();
    a5StyleEl = document.createElement('style');
    a5StyleEl.id = 'print-page-a5-style';
    a5StyleEl.textContent = '@page { size: A5 portrait; margin: 6mm; }';
    document.head.appendChild(a5StyleEl);
    document.body.classList.add('printing-a5');
  }

  const el = cardId ? document.getElementById(cardId) : null;
  if (el) {
    document.body.classList.add('printing-single-fiche');
    el.classList.add('print-target');
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.body.classList.remove('printing-single-fiche');
    document.body.classList.remove('printing-a5');
    if (el) el.classList.remove('print-target');
    if (a5StyleEl) a5StyleEl.remove();
    window.removeEventListener('afterprint', cleanup);
    window.removeEventListener('focus', onFocusCleanup);
  };
  const onFocusCleanup = () => {
    setTimeout(cleanup, 300);
  };

  window.addEventListener('afterprint', cleanup);
  window.addEventListener('focus', onFocusCleanup, { once: true });
  window.print();
  setTimeout(cleanup, 60_000);
}

export function PrintFicheBtn({
  cardId,
  label = '🖨 Imprimer',
  format = 'default',
}: {
  cardId?: string;
  label?: string;
  format?: 'default' | 'a5';
}) {
  return (
    <button
      type="button"
      onClick={() => printFiche(cardId, format)}
      className="no-print inline-flex min-h-[34px] items-center gap-1 rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
    >
      {label}
    </button>
  );
}
