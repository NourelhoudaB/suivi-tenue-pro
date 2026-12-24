import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { shiftDate, todayDateStr, useCommandeImages } from '../lib/planJour';
import {
  filterImagesForOrderedArticles,
  generateBonCommandePdf,
  printBonCommandePdf,
  resolveTypeMarquageLabel,
  type BonCommandePdfData,
} from '../lib/bonCommandePdf';
import { formatDate } from '../lib/format';
import { ROLE_LABELS } from '../lib/constants';
import type { CatalogueProduit, MissionJour, MissionJourReponse, TaskImage, TypeLigne } from '../lib/types';
import { Btn, Input, Select } from './ui';
import { ImageLightbox, type PickedImage } from './ImagePicker';
import { useToast } from './Toast';

const PROBLEME_CATEGORIES = [
  { v: 'manque_tissu', label: 'Manque tissu' },
  { v: 'manque_stock', label: 'Manque stock / pièce' },
  { v: 'probleme_fichier', label: 'Problème fichier / logo' },
  { v: 'capacite_machine', label: 'Capacité / machine' },
  { v: 'autre', label: 'Autre problème' },
] as const;

const PROBLEME_LABELS: Record<string, string> = Object.fromEntries(
  PROBLEME_CATEGORIES.map((c) => [c.v, c.label]),
);

export interface MissionCommandeLigne {
  id: string;
  taille: string;
  couleur: string;
  quantite: number;
  type_ligne?: TypeLigne | null;
  modeles?: { nom: string } | null;
}

export interface MissionCommandeDetail {
  id: string;
  reference: string;
  date_commande: string | null;
  date_livraison: string | null;
  notes: string | null;
  commercial_nom: string | null;
  clients?: { nom: string; telephone?: string | null } | null;
  commande_lignes?: MissionCommandeLigne[];
}

function normText(s?: string | null): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Résout la commande associée à une mission (par commande_id ou par référence). */
export function findMissionCommande(
  mission: Pick<MissionJour, 'commande_id' | 'commande_ref'>,
  commandesById: Record<string, MissionCommandeDetail>,
  commandesByRef: Record<string, MissionCommandeDetail>,
): MissionCommandeDetail | null {
  if (mission.commande_id && commandesById[mission.commande_id]) {
    return commandesById[mission.commande_id];
  }
  const refKey = normText(mission.commande_ref);
  if (refKey && commandesByRef[refKey]) {
    return commandesByRef[refKey];
  }
  return null;
}

/** Construit la liste dédupliquée des images d'articles d'une commande prioritaire (task_images + repli catalogue). */
export function resolveMissionArticleImages(
  cmd: MissionCommandeDetail | null,
  cmdImages?: TaskImage[],
  catalogue?: CatalogueProduit[],
): PickedImage[] {
  const out: PickedImage[] = [];
  const seen = new Set<string>();

  const lignes = cmd?.commande_lignes ?? [];
  const orderedArticles = lignes.map((l) => l.modeles?.nom ?? '').filter(Boolean);
  const filteredCmdImages = filterImagesForOrderedArticles(cmdImages ?? [], orderedArticles);

  for (const im of filteredCmdImages) {
    if (!im?.url || seen.has(im.url)) continue;
    seen.add(im.url);
    out.push({
      source: im.source,
      url: im.url,
      titre: im.titre || cmd?.reference || 'Article',
      produit_url: im.produit_url,
    });
  }

  if (lignes.length > 0 && catalogue && catalogue.length > 0) {
    const existingNormTitles = new Set(out.map((i) => normText(i.titre)).filter(Boolean));
    const seenArticleColor = new Set<string>();

    for (const l of lignes) {
      const artName = (l.modeles?.nom ?? '').trim();
      if (!artName) continue;
      const artNorm = normText(artName);
      const colRaw = (l.couleur ?? '').trim();
      const pairKey = `${artNorm}::${normText(colRaw)}`;
      if (seenArticleColor.has(pairKey)) continue;
      seenArticleColor.add(pairKey);

      // Si des images uploadées existent déjà pour cet article précis, inutile d'ajouter un doublon catalogue
      if (out.length > 0 && [...existingNormTitles].some((t) => t.includes(artNorm) || artNorm.includes(t))) {
        continue;
      }

      const prod =
        catalogue.find((p) => normText(p.titre) === artNorm) ??
        catalogue.find((p) => {
          const pNorm = normText(p.titre);
          return pNorm.length >= 4 && (artNorm.includes(pNorm) || pNorm.includes(artNorm));
        });
      if (!prod) continue;

      let imgUrl = prod.image_url;
      if (colRaw && prod.couleurs_images) {
        const direct = prod.couleurs_images[colRaw];
        if (direct) {
          imgUrl = direct;
        } else {
          const colNorm = normText(colRaw);
          const matchedKey = Object.keys(prod.couleurs_images).find((k) => normText(k) === colNorm);
          if (matchedKey && prod.couleurs_images[matchedKey]) {
            imgUrl = prod.couleurs_images[matchedKey];
          }
        }
      }

      if (imgUrl && !seen.has(imgUrl)) {
        seen.add(imgUrl);
        out.push({
          source: 'catalogue',
          url: imgUrl,
          titre: colRaw ? `${artName} · ${colRaw}` : artName,
          produit_url: prod.url || null,
        });
      }
    }
  }

  return out;
}

/** Construit les données du Bon de commande à partir d'une mission, de sa commande liée et de ses photos. */
export function buildMissionBonCommandeData(
  mission: Pick<MissionJour, 'commande_ref' | 'client_nom' | 'objectif'>,
  cmd: MissionCommandeDetail,
  images: PickedImage[] = [],
): BonCommandePdfData {
  return {
    reference: cmd.reference || mission.commande_ref || 'Commande',
    client: cmd.clients?.nom || mission.client_nom || 'Client',
    telephone: cmd.clients?.telephone ?? null,
    commercial: cmd.commercial_nom ?? null,
    dateCommande: cmd.date_commande,
    dateLivraison: cmd.date_livraison,
    notes: cmd.notes,
    rows: (cmd.commande_lignes ?? []).map((l) => ({
      article: l.modeles?.nom ?? 'Article',
      taille: l.taille,
      couleur: l.couleur,
      quantite: l.quantite,
      type_ligne: l.type_ligne ?? null,
    })),
    images: images.map((im) => ({ url: im.url, titre: im.titre, source: im.source })),
  };
}

export function useMissionsJour(date: string) {
  return useQuery({
    queryKey: ['missions_jour', date],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('missions_jour')
        .select('*')
        .eq('date', date)
        .order('statut', { ascending: true })
        .order('priorite_rang', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) return [] as MissionJour[];
      return (data ?? []) as MissionJour[];
    },
  });
}

/** Charge toutes les priorités actives (toutes dates confondues : aujourd'hui, demain ou encore en cours) pour tous les comptes. */
export function useActiveMissionsJour() {
  return useQuery({
    queryKey: ['missions_jour', 'active_all'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('missions_jour')
        .select('*')
        .eq('statut', 'en_cours')
        .order('date', { ascending: true })
        .order('priorite_rang', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) return [] as MissionJour[];
      return (data ?? []) as MissionJour[];
    },
  });
}

const MISSION_CMD_SELECT =
  'id, reference, date_commande, date_livraison, notes, commercial_nom, clients(nom, telephone), commande_lignes(id, taille, couleur, quantite, type_ligne, modeles(nom))';

/** Charge les commandes liées aux missions prioritaires (articles commandés + images). */
function useMissionsEnriched(missions: MissionJour[]) {
  const idList = useMemo(
    () => [...new Set(missions.map((m) => m.commande_id).filter(Boolean) as string[])].sort(),
    [missions],
  );
  const refList = useMemo(
    () =>
      [
        ...new Set(
          missions
            .filter((m) => !m.commande_id && m.commande_ref.trim())
            .map((m) => m.commande_ref.trim()),
        ),
      ].sort(),
    [missions],
  );
  const queryKeySuffix = `${idList.join(',')}|${refList.join(',')}`;

  const { data: cmdLookup } = useQuery({
    queryKey: ['commandes', 'missions_details', queryKeySuffix],
    enabled: idList.length > 0 || refList.length > 0,
    queryFn: async () => {
      const byId: Record<string, MissionCommandeDetail> = {};
      const byRef: Record<string, MissionCommandeDetail> = {};

      const [resById, resByRef] = await Promise.all([
        idList.length > 0
          ? supabase.from('commandes').select(MISSION_CMD_SELECT).in('id', idList)
          : Promise.resolve({ data: [] as unknown[] }),
        refList.length > 0
          ? supabase.from('commandes').select(MISSION_CMD_SELECT).in('reference', refList)
          : Promise.resolve({ data: [] as unknown[] }),
      ]);

      const rows = [
        ...((resById.data ?? []) as unknown as MissionCommandeDetail[]),
        ...((resByRef.data ?? []) as unknown as MissionCommandeDetail[]),
      ];
      for (const c of rows) {
        if (!c?.id) continue;
        byId[c.id] = c;
        const rk = normText(c.reference);
        if (rk) byRef[rk] = c;
      }
      return { byId, byRef };
    },
  });

  const resolvedCmdIds = useMemo(
    () => Object.keys(cmdLookup?.byId ?? {}).sort(),
    [cmdLookup],
  );
  const { data: imagesByCmd = {} } = useCommandeImages(resolvedCmdIds);
  const hasAnyLines = useMemo(
    () => Object.values(cmdLookup?.byId ?? {}).some((c) => (c.commande_lignes?.length ?? 0) > 0),
    [cmdLookup],
  );
  const { data: catalogue = [] } = useQuery({
    queryKey: ['catalogue_produits', ''],
    enabled: hasAnyLines,
    queryFn: async () => {
      const { data, error } = await supabase.from('catalogue_produits').select('*').order('titre').limit(500);
      if (error) return [] as CatalogueProduit[];
      return (data ?? []) as CatalogueProduit[];
    },
  });

  return useMemo(() => {
    const byMissionId: Record<
      string,
      {
        cmd: MissionCommandeDetail | null;
        images: PickedImage[];
        lignes: MissionCommandeLigne[];
        totalPcs: number;
      }
    > = {};
    for (const m of missions) {
      const cmd = findMissionCommande(m, cmdLookup?.byId ?? {}, cmdLookup?.byRef ?? {});
      const images = resolveMissionArticleImages(cmd, cmd ? imagesByCmd[cmd.id] : undefined, catalogue);
      const lignes = cmd?.commande_lignes ?? [];
      const totalPcs = lignes.reduce((s, l) => s + (Number(l.quantite) || 0), 0);
      byMissionId[m.id] = { cmd, images, lignes, totalPcs };
    }
    return byMissionId;
  }, [missions, cmdLookup, imagesByCmd, catalogue]);
}

/** Modale Bon de commande : affiche tous les articles commandés + photos + téléchargement/impression PDF. */
function MissionBonCommandeModal({
  mission,
  cmd,
  images,
  onClose,
  onZoomImage,
}: {
  mission: MissionJour;
  cmd: MissionCommandeDetail;
  images: PickedImage[];
  onClose: () => void;
  onZoomImage: (img: PickedImage) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<'pdf' | 'print' | null>(null);
  const pdfData = useMemo(() => buildMissionBonCommandeData(mission, cmd, images), [mission, cmd, images]);
  const totalPcs = useMemo(() => pdfData.rows.reduce((s, r) => s + r.quantite, 0), [pdfData.rows]);

  async function handlePdf(mode: 'pdf' | 'print') {
    setBusy(mode);
    try {
      if (mode === 'pdf') {
        await generateBonCommandePdf(pdfData);
        toast(`Bon de commande BC-${pdfData.reference}.pdf téléchargé ✔`, 'ok');
      } else {
        await printBonCommandePdf(pdfData);
        toast(`Impression du Bon de commande ${pdfData.reference} ouverte ✔`, 'ok');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur lors de la génération du Bon de commande', 'err');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Bon de commande ${pdfData.reference}`}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* En-tête Tenue Pro */}
        <div className="border-t-4 border-brand bg-ink px-4 py-3 text-white">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-red-300">
                BON DE COMMANDE · PRIORITÉ #{mission.priorite_rang}
              </div>
              <div className="mt-0.5 font-mono text-base font-extrabold">{pdfData.reference}</div>
              <div className="text-xs text-gray-300">
                Client : <strong className="text-white">{pdfData.client}</strong>
                {pdfData.telephone ? ` · Tél : ${pdfData.telephone}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-sm font-bold text-white hover:bg-white/20"
              aria-label="Fermer"
            >
              ✕
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-300">
            {pdfData.dateLivraison && (
              <span>
                Livraison prévue : <strong className="text-amber-300">{formatDate(pdfData.dateLivraison)}</strong>
              </span>
            )}
            {pdfData.commercial && <span>Commercial : {pdfData.commercial}</span>}
            {pdfData.dateCommande && <span>Créée le : {formatDate(pdfData.dateCommande)}</span>}
          </div>
        </div>

        {/* Contenu scrollable */}
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 text-xs">
          {mission.objectif && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950">
              <span className="font-extrabold">🎯 Priorité : </span>
              <span className="font-medium">{mission.objectif}</span>
            </div>
          )}

          {/* Photos des articles */}
          {images.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wide text-gray-600">
                🖼 Photos des articles ({images.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {images.map((img, i) => (
                  <button
                    key={`${img.url}-${i}`}
                    type="button"
                    onClick={() => onZoomImage(img)}
                    className="group flex flex-col items-center overflow-hidden rounded-lg border border-gray-200 bg-surface p-1 transition-colors hover:border-brand"
                    title="Cliquer pour agrandir"
                  >
                    <img
                      src={img.url}
                      alt={img.titre}
                      referrerPolicy="no-referrer"
                      className="h-20 w-20 rounded object-cover transition-transform group-hover:scale-105"
                    />
                    {img.titre && (
                      <span className="mt-1 max-w-[84px] truncate text-[10px] font-semibold text-ink">
                        {img.titre}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tableau des articles commandés */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wide text-gray-600">
                📦 Articles commandés ({pdfData.rows.length} ligne{pdfData.rows.length > 1 ? 's' : ''})
              </span>
              <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-extrabold text-brand ring-1 ring-red-200">
                TOTAL : {totalPcs} pièce{totalPcs > 1 ? 's' : ''}
              </span>
            </div>

            {pdfData.rows.length === 0 ? (
              <p className="rounded-lg border border-dashed border-gray-300 p-3 text-center text-gray-500">
                Aucun article détaillé sur cette commande.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="bg-gray-800 text-[11px] font-bold text-white">
                      <th className="px-2.5 py-2">Modèle / Article</th>
                      <th className="px-2.5 py-2">Type / Marquage</th>
                      <th className="px-2 py-2 text-center">Taille</th>
                      <th className="px-2 py-2 text-center">Couleur</th>
                      <th className="px-2.5 py-2 text-right">Qté</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {pdfData.rows.map((r, idx) => (
                      <tr key={idx} className={idx % 2 === 1 ? 'bg-gray-50' : 'bg-white'}>
                        <td className="px-2.5 py-2 font-bold text-ink">{r.article}</td>
                        <td className="px-2.5 py-2 text-gray-700">
                          {resolveTypeMarquageLabel(r, pdfData.notes)}
                        </td>
                        <td className="px-2 py-2 text-center font-semibold text-ink">{r.taille || '—'}</td>
                        <td className="px-2 py-2 text-center text-gray-800">{r.couleur || '—'}</td>
                        <td className="px-2.5 py-2 text-right font-extrabold text-brand">{r.quantite} pcs</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {pdfData.notes && (
            <div className="rounded-lg border border-gray-200 bg-surface px-3 py-2 text-gray-700">
              <div className="text-[10px] font-extrabold uppercase text-gray-500">Notes commande</div>
              <p className="mt-0.5 whitespace-pre-wrap text-xs">{pdfData.notes}</p>
            </div>
          )}
        </div>

        {/* Pied de modale : Télécharger PDF / Imprimer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-200 bg-surface px-4 py-2.5">
          <Btn
            type="button"
            variant="ghost"
            disabled={busy !== null || pdfData.rows.length === 0}
            onClick={() => void handlePdf('print')}
            className="!min-h-[34px] px-3 text-xs font-bold"
          >
            {busy === 'print' ? 'Ouverture…' : '🖨 Imprimer'}
          </Btn>
          <Btn
            type="button"
            disabled={busy !== null || pdfData.rows.length === 0}
            onClick={() => void handlePdf('pdf')}
            className="!min-h-[34px] px-3 text-xs font-bold"
          >
            {busy === 'pdf' ? 'Génération…' : '⬇ Télécharger PDF'}
          </Btn>
          <Btn type="button" variant="ghost" onClick={onClose} className="!min-h-[34px] px-3 text-xs">
            Fermer
          </Btn>
        </div>
      </div>
    </div>
  );
}

/** Bandeau compact visible sur TOUS les comptes en haut de l'application dès qu'une Mission du jour est active. */
export function MissionDuJourStrip() {
  const today = todayDateStr();
  const { data: active = [] } = useActiveMissionsJour();
  const [expanded, setExpanded] = useState(false);
  const [zoomImg, setZoomImg] = useState<PickedImage | null>(null);
  const [bonMissionId, setBonMissionId] = useState<string | null>(null);

  const enriched = useMissionsEnriched(active);

  if (active.length === 0) return null;

  const top = active[0];
  const topMeta = enriched[top.id];
  const activeBonMission = bonMissionId ? active.find((m) => m.id === bonMissionId) : null;
  const activeBonMeta = activeBonMission ? enriched[activeBonMission.id] : null;

  return (
    <>
      <div className="no-print border-b border-amber-300 bg-amber-50 text-amber-950">
        <div className="mx-auto max-w-4xl px-4 py-1.5 sm:px-6">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left text-xs"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="shrink-0 rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
                🎯 Mission du jour
              </span>
              {topMeta?.images[0] && (
                <img
                  src={topMeta.images[0].url}
                  alt={topMeta.images[0].titre}
                  referrerPolicy="no-referrer"
                  className="h-6 w-6 shrink-0 rounded border border-amber-300 bg-white object-cover"
                />
              )}
              <span className="truncate font-bold">
                #{top.priorite_rang} {top.commande_ref || 'Commande prioritaire'}
                {top.client_nom ? ` · ${top.client_nom}` : ''}
                {top.objectif ? ` — ${top.objectif}` : ''}
              </span>
              {active.length > 1 && (
                <span className="shrink-0 rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-extrabold text-amber-950">
                  +{active.length - 1} autre{active.length - 1 > 1 ? 's' : ''}
                </span>
              )}
            </div>
            <span className="shrink-0 text-[11px] font-bold text-amber-900">
              {expanded ? '▲' : '▼ Voir tout'}
            </span>
          </button>

          {expanded && (
            <div className="mt-2 flex flex-col gap-2 border-t border-amber-200 pb-1.5 pt-2">
              {active.map((m) => {
                const meta = enriched[m.id];
                const imgs = meta?.images ?? [];
                const lignes = meta?.lignes ?? [];
                return (
                  <div
                    key={m.id}
                    className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-white p-2.5 text-xs shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                          #{m.priorite_rang}
                        </span>
                        <span className="font-mono font-bold text-ink">{m.commande_ref || 'Priorité'}</span>
                        {m.date !== today && (
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-900">
                            {formatDate(m.date)}
                          </span>
                        )}
                        {m.client_nom && <span className="font-semibold text-gray-700">· {m.client_nom}</span>}
                        {m.objectif && <span className="text-gray-700">— {m.objectif}</span>}
                      </div>
                      <div className="flex items-center gap-2">
                        {meta?.cmd && (
                          <button
                            type="button"
                            onClick={() => setBonMissionId(m.id)}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-ink px-2.5 py-1 text-[11px] font-bold text-white hover:bg-gray-800"
                          >
                            📄 Bon de commande{meta.totalPcs > 0 ? ` (${meta.totalPcs} pcs)` : ''}
                          </button>
                        )}
                        {m.created_by_nom && (
                          <span className="text-[10px] text-gray-500">par {m.created_by_nom}</span>
                        )}
                      </div>
                    </div>

                    {/* Photos des articles + aperçu des articles commandés */}
                    {(imgs.length > 0 || lignes.length > 0) && (
                      <div className="flex flex-wrap items-start gap-3 border-t border-gray-100 pt-2">
                        {imgs.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {imgs.map((img, i) => (
                              <button
                                key={`${img.url}-${i}`}
                                type="button"
                                onClick={() => setZoomImg(img)}
                                className="overflow-hidden rounded-md border border-gray-200 bg-surface transition-colors hover:border-brand"
                                title={img.titre || 'Agrandir la photo'}
                              >
                                <img
                                  src={img.url}
                                  alt={img.titre}
                                  referrerPolicy="no-referrer"
                                  loading="lazy"
                                  className="h-14 w-14 object-cover"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                        {lignes.length > 0 && (
                          <div className="min-w-0 flex-1">
                            <div className="mb-1 text-[10px] font-extrabold uppercase tracking-wide text-gray-500">
                              Articles commandés ({meta.totalPcs} pcs)
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {lignes.slice(0, 6).map((l) => (
                                <span
                                  key={l.id}
                                  className="inline-flex items-center gap-1 rounded bg-surface px-2 py-0.5 text-[11px] text-ink ring-1 ring-gray-200"
                                >
                                  <strong className="font-bold">{l.modeles?.nom || 'Article'}</strong>
                                  {l.couleur && <span className="text-gray-600">· {l.couleur}</span>}
                                  {l.taille && <span className="text-gray-600">· {l.taille}</span>}
                                  <span className="font-extrabold text-brand">×{l.quantite}</span>
                                </span>
                              ))}
                              {lignes.length > 6 && (
                                <button
                                  type="button"
                                  onClick={() => setBonMissionId(m.id)}
                                  className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950 hover:bg-amber-200"
                                >
                                  +{lignes.length - 6} autres…
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {activeBonMission && activeBonMeta?.cmd && (
        <MissionBonCommandeModal
          mission={activeBonMission}
          cmd={activeBonMeta.cmd}
          images={activeBonMeta.images}
          onClose={() => setBonMissionId(null)}
          onZoomImage={(img) => setZoomImg(img)}
        />
      )}

      {zoomImg && (
        <ImageLightbox
          url={zoomImg.url}
          titre={zoomImg.titre}
          produitUrl={zoomImg.produit_url}
          onClose={() => setZoomImg(null)}
        />
      )}
    </>
  );
}

/** Carte complète Mission du jour : lecture pour TOUS les comptes + gestion pour Ordo & Manager. */
export function MissionDuJourPanel({ initialDate }: { initialDate?: string }) {
  const { profile, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(['ordo', 'responsable']);
  const qc = useQueryClient();
  const toast = useToast();

  const today = todayDateStr();
  const tomorrow = shiftDate(today, 1);
  const [selectedDate, setSelectedDate] = useState(initialDate || today);
  const [showAdd, setShowAdd] = useState(false);
  const [commandeId, setCommandeId] = useState('');
  const [commandeRef, setCommandeRef] = useState('');
  const [clientNom, setClientNom] = useState('');
  const [objectif, setObjectif] = useState('');
  const [rang, setRang] = useState('1');
  const [zoomImg, setZoomImg] = useState<PickedImage | null>(null);
  const [bonMissionId, setBonMissionId] = useState<string | null>(null);
  const [nonFormMissionId, setNonFormMissionId] = useState<string | null>(null);
  const [nonCategorie, setNonCategorie] = useState<string>('manque_stock');
  const [nonMotif, setNonMotif] = useState('');

  const { data: missionsByDate = [] } = useMissionsJour(selectedDate);
  const { data: activeAllMissions = [] } = useActiveMissionsJour();
  const missions = useMemo(() => {
    if (canManage) return missionsByDate;
    const seen = new Set<string>();
    const merged: MissionJour[] = [];
    for (const m of [...activeAllMissions, ...missionsByDate]) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      merged.push(m);
    }
    return merged;
  }, [canManage, missionsByDate, activeAllMissions]);
  const enriched = useMissionsEnriched(missions);

  const missionIds = useMemo(() => missions.map((m) => m.id), [missions]);
  const { data: reponses = [] } = useQuery({
    queryKey: ['missions_jour_reponses', missionIds.join(',')],
    enabled: missionIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('missions_jour_reponses')
        .select('*')
        .in('mission_id', missionIds)
        .order('updated_at', { ascending: false });
      if (error) return [] as MissionJourReponse[];
      return (data ?? []) as MissionJourReponse[];
    },
  });

  const reponsesByMission = useMemo(() => {
    const map = new Map<string, MissionJourReponse[]>();
    for (const r of reponses) {
      const list = map.get(r.mission_id) ?? [];
      list.push(r);
      map.set(r.mission_id, list);
    }
    return map;
  }, [reponses]);

  const unresolvedBlocks = useMemo(
    () => reponses.filter((r) => r.statut === 'non' && !r.resolu),
    [reponses],
  );

  const submitServiceResponse = useMutation({
    mutationFn: async ({
      missionId,
      statut,
      categorie,
      motif,
    }: {
      missionId: string;
      statut: 'ok' | 'non';
      categorie?: string;
      motif?: string;
    }) => {
      if (!profile) throw new Error('Compte requis');
      if (statut === 'non' && !(motif ?? '').trim()) {
        throw new Error('Précisez le manque ou le problème pour alerter le Manager');
      }
      const { error } = await supabase
        .from('missions_jour_reponses')
        .upsert(
          {
            mission_id: missionId,
            service_role: profile.role,
            statut,
            categorie_probleme: statut === 'non' ? (categorie || 'autre') : '',
            motif: statut === 'non' ? (motif ?? '').trim() : '',
            resolu: false,
            auteur_nom: profile.full_name || ROLE_LABELS[profile.role],
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'mission_id,service_role' },
        );
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['missions_jour_reponses'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setNonFormMissionId(null);
      setNonMotif('');
      toast(
        vars.statut === 'ok'
          ? 'Réponse OK enregistrée — commande prête pour votre service ✔'
          : 'Problème signalé — le Manager et Ordo ont été alertés 🚨',
        vars.statut === 'ok' ? 'ok' : 'info',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const resolveBlock = useMutation({
    mutationFn: async (reponseId: string) => {
      const { error } = await supabase
        .from('missions_jour_reponses')
        .update({ resolu: true, resolu_at: new Date().toISOString() })
        .eq('id', reponseId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['missions_jour_reponses'] });
      toast('Blocage marqué comme résolu ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const { data: commandes = [] } = useQuery({
    queryKey: ['commandes', 'missions_picker'],
    enabled: canManage && showAdd,
    queryFn: async () => {
      const { data } = await supabase
        .from('commandes')
        .select('id, reference, date_livraison, clients(nom)')
        .neq('statut', 'termine')
        .order('date_livraison', { ascending: true, nullsFirst: false })
        .limit(100);
      return (data ?? []) as unknown as {
        id: string;
        reference: string;
        date_livraison: string | null;
        clients?: { nom: string } | null;
      }[];
    },
  });

  const addMission = useMutation({
    mutationFn: async () => {
      const ref = commandeRef.trim();
      const obj = objectif.trim();
      if (!ref && !obj) throw new Error('Choisissez une commande ou indiquez un objectif prioritaire');
      const nextRang = Math.max(1, parseInt(rang, 10) || (missions.length + 1));
      const { error } = await supabase.from('missions_jour').insert({
        date: selectedDate,
        commande_id: commandeId || null,
        commande_ref: ref,
        client_nom: clientNom.trim(),
        priorite_rang: nextRang,
        objectif: obj || "Priorité de livraison aujourd'hui — focus équipe",
        statut: 'en_cours',
        created_by_nom: profile?.full_name ?? '',
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['missions_jour'] });
      setCommandeId('');
      setCommandeRef('');
      setClientNom('');
      setObjectif('');
      setRang(String(missions.length + 2));
      setShowAdd(false);
      toast("Mission du jour publiée pour toute l'équipe ✔", 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const toggleStatut = useMutation({
    mutationFn: async (m: MissionJour) => {
      const next = m.statut === 'livree' ? 'en_cours' : 'livree';
      const { error } = await supabase.from('missions_jour').update({ statut: next }).eq('id', m.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['missions_jour'] });
      toast('Statut Mission du jour mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const changeRang = useMutation({
    mutationFn: async ({ id, nextRang }: { id: string; nextRang: number }) => {
      const { error } = await supabase
        .from('missions_jour')
        .update({ priorite_rang: Math.max(1, nextRang) })
        .eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['missions_jour'] }),
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteMission = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('missions_jour').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['missions_jour'] });
      toast('Mission supprimée', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (!canManage && missions.length === 0) return null;

  const activeBonMission = bonMissionId ? missions.find((m) => m.id === bonMissionId) : null;
  const activeBonMeta = activeBonMission ? enriched[activeBonMission.id] : null;

  return (
    <section
      aria-label="Mission du jour"
      className="rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50/90 to-white p-3.5 shadow-sm sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand text-sm text-white">
            🎯
          </span>
          <div>
            <h2 className="font-serif text-base font-extrabold text-ink sm:text-lg">
              Mission du jour — Priorités de livraison
            </h2>
            <p className="text-[11px] text-gray-600">
              Commandes à concentrer et livrer en premier ({formatDate(selectedDate)})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setSelectedDate(today)}
                className={`min-h-[32px] rounded-md border px-2.5 text-[11px] font-bold ${
                  selectedDate === today ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink'
                }`}
              >
                Aujourd&apos;hui
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(tomorrow)}
                className={`min-h-[32px] rounded-md border px-2.5 text-[11px] font-bold ${
                  selectedDate === tomorrow ? 'border-blue-700 bg-blue-700 text-white' : 'border-gray-300 bg-white text-ink'
                }`}
              >
                Demain
              </button>
              <Btn
                type="button"
                variant={showAdd ? 'ghost' : 'primary'}
                onClick={() => {
                  setRang(String(missions.length + 1));
                  setShowAdd((v) => !v);
                }}
                className="!min-h-[32px] px-3 text-xs font-bold"
              >
                {showAdd ? 'Fermer' : '+ Priorité'}
              </Btn>
            </>
          )}
        </div>
      </div>

      {canManage && showAdd && (
        <div className="mt-3 flex flex-col gap-2.5 rounded-xl border border-amber-300 bg-white p-3 text-xs">
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-bold text-gray-700">
                Commande à prioriser
              </label>
              <Select
                value={commandeId}
                onChange={(e) => {
                  const id = e.target.value;
                  setCommandeId(id);
                  const found = commandes.find((c) => c.id === id);
                  if (found) {
                    setCommandeRef(found.reference);
                    setClientNom(found.clients?.nom ?? '');
                  }
                }}
                className="!min-h-[38px] w-full text-xs"
              >
                <option value="">— Choisir une commande en cours —</option>
                {commandes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.reference}
                    {c.clients?.nom ? ` · ${c.clients.nom}` : ''}
                    {c.date_livraison ? ` (Liv. ${formatDate(c.date_livraison)})` : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-gray-700">
                Rang priorité (#1 = en premier)
              </label>
              <Input
                type="number"
                min={1}
                value={rang}
                onChange={(e) => setRang(e.target.value)}
                className="!min-h-[38px] w-full text-center font-bold"
              />
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              placeholder="N° commande (si saisie libre)"
              value={commandeRef}
              onChange={(e) => setCommandeRef(e.target.value)}
              className="!min-h-[36px] text-xs"
            />
            <Input
              placeholder="Client (optionnel)"
              value={clientNom}
              onChange={(e) => setClientNom(e.target.value)}
              className="!min-h-[36px] text-xs"
            />
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="!min-h-[36px] text-xs font-semibold"
              aria-label="Date de la mission"
            />
          </div>

          <Input
            placeholder="Consigne / focus pour l'équipe (ex: À livrer aujourd'hui avant 16h — priorité coupe & broderie)"
            value={objectif}
            onChange={(e) => setObjectif(e.target.value)}
            className="!min-h-[38px] w-full text-xs"
          />

          <div className="flex justify-end gap-2">
            <Btn type="button" variant="ghost" onClick={() => setShowAdd(false)} className="!min-h-[34px] text-xs">
              Annuler
            </Btn>
            <Btn
              type="button"
              disabled={addMission.isPending}
              onClick={() => addMission.mutate()}
              className="!min-h-[34px] px-4 text-xs font-bold"
            >
              {addMission.isPending ? 'Publication…' : '🎯 Publier la mission'}
            </Btn>
          </div>
        </div>
      )}

      {/* Alerte dédiée Manager / Ordo / Admin dès qu'un service clique NON sur une priorité */}
      {(canManage || profile?.role === 'admin') && unresolvedBlocks.length > 0 && (
        <div className="mt-3 flex flex-col gap-2 rounded-xl border-2 border-brand bg-red-50 p-3 text-xs">
          <div className="font-extrabold text-brand">
            🚨 {unresolvedBlocks.length} blocage(s) signalé(s) sur les commandes prioritaires
          </div>
          {unresolvedBlocks.map((b) => {
            const mRef = missions.find((x) => x.id === b.mission_id);
            return (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-white px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <span className="mr-1.5 rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                    Priorité #{mRef?.priorite_rang ?? '?'}
                  </span>
                  <strong className="text-ink">{mRef?.commande_ref || 'Commande'}</strong>
                  {mRef?.client_nom && <span className="text-gray-600"> · {mRef.client_nom}</span>}
                  <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-brand">
                    ✕ {ROLE_LABELS[b.service_role] ?? b.service_role}
                  </span>
                  <div className="mt-0.5 text-[11px] text-amber-950">
                    <strong>{PROBLEME_LABELS[b.categorie_probleme] || 'Problème'} :</strong> {b.motif}
                  </div>
                </div>
                {canManage && (
                  <button
                    type="button"
                    disabled={resolveBlock.isPending}
                    onClick={() => resolveBlock.mutate(b.id)}
                    className="min-h-[30px] shrink-0 rounded bg-green-600 px-2.5 text-[11px] font-bold text-white hover:bg-green-700"
                  >
                    ✔ Résolu
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {missions.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-amber-300 bg-white/80 px-3 py-2 text-xs text-gray-600">
          Aucune mission prioritaire définie pour le {formatDate(selectedDate)}. Cliquez sur <strong>+ Priorité</strong> pour indiquer à toute l&apos;équipe quelles commandes livrer en premier.
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-2.5">
          {missions.map((m) => {
            const isTop = m.priorite_rang === 1 && m.statut === 'en_cours';
            const isLivree = m.statut === 'livree';
            const meta = enriched[m.id];
            const cmd = meta?.cmd ?? null;
            const imgs = meta?.images ?? [];
            const lignes = meta?.lignes ?? [];
            const totalPcs = meta?.totalPcs ?? 0;

            return (
              <div
                key={m.id}
                className={`flex flex-col gap-2.5 rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                  isLivree
                    ? 'border-green-200 bg-green-50/70 text-gray-600'
                    : isTop
                      ? 'border-brand bg-red-50/60 shadow-sm'
                      : 'border-amber-200 bg-white'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <span
                      className={`mt-0.5 flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-md px-1.5 text-xs font-extrabold ${
                        isLivree
                          ? 'bg-green-600 text-white'
                          : isTop
                            ? 'bg-brand text-white'
                            : 'bg-ink text-white'
                      }`}
                    >
                      #{m.priorite_rang}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {m.commande_ref && (
                          <span className={`font-mono text-xs font-extrabold ${isLivree ? 'line-through' : 'text-ink'}`}>
                            {m.commande_ref}
                          </span>
                        )}
                        {m.client_nom && (
                          <span className="font-bold text-ink">· {m.client_nom}</span>
                        )}
                        {!canManage && m.date !== today && (
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-900">
                            Pour le {formatDate(m.date)}
                          </span>
                        )}
                        {cmd?.date_livraison && (
                          <span className="rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-gray-700 ring-1 ring-gray-200">
                            Liv. {formatDate(cmd.date_livraison)}
                          </span>
                        )}
                        {isTop && (
                          <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
                            🔥 À livrer en 1er
                          </span>
                        )}
                        {isLivree && (
                          <span className="rounded bg-green-600 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                            ✔ Livrée
                          </span>
                        )}
                      </div>
                      {m.objectif && (
                        <p className="mt-0.5 text-xs font-medium text-gray-700">{m.objectif}</p>
                      )}

                      {/* Réponses des services (OK / NON) + boutons d'action pour mon service */}
                      {!isLivree && (() => {
                        const reps = reponsesByMission.get(m.id) ?? [];
                        const myRep = profile ? reps.find((r) => r.service_role === profile.role) : null;
                        const canRespond = Boolean(profile && profile.role !== 'admin');
                        const isNonOpen = nonFormMissionId === m.id;
                        return (
                          <div className="mt-2 flex flex-col gap-1.5">
                            {reps.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {reps.map((r) => (
                                  <span
                                    key={r.id}
                                    title={r.motif || undefined}
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                      r.statut === 'ok'
                                        ? 'border-green-300 bg-green-50 text-green-800'
                                        : r.resolu
                                          ? 'border-gray-300 bg-gray-100 text-gray-500 line-through'
                                          : 'border-red-300 bg-red-100 text-brand'
                                    }`}
                                  >
                                    {r.statut === 'ok' ? '✔' : '✕'} {ROLE_LABELS[r.service_role] ?? r.service_role}
                                    {r.statut === 'non' && !r.resolu
                                      ? ` : ${PROBLEME_LABELS[r.categorie_probleme] || r.motif}`
                                      : ' OK'}
                                  </span>
                                ))}
                              </div>
                            )}

                            {canRespond && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={submitServiceResponse.isPending}
                                  onClick={() => {
                                    setNonFormMissionId(null);
                                    submitServiceResponse.mutate({ missionId: m.id, statut: 'ok' });
                                  }}
                                  className={`min-h-[34px] rounded-lg border px-3 text-[11px] font-extrabold transition-colors ${
                                    myRep?.statut === 'ok'
                                      ? 'border-green-700 bg-green-600 text-white shadow-sm'
                                      : 'border-green-400 bg-green-50 text-green-900 hover:bg-green-600 hover:text-white'
                                  }`}
                                >
                                  ✔ OK — Peut sortir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isNonOpen) {
                                      setNonFormMissionId(null);
                                    } else {
                                      setNonFormMissionId(m.id);
                                      setNonCategorie(myRep?.categorie_probleme || 'manque_stock');
                                      setNonMotif(myRep?.statut === 'non' ? myRep.motif : '');
                                    }
                                  }}
                                  className={`min-h-[34px] rounded-lg border px-3 text-[11px] font-extrabold transition-colors ${
                                    myRep?.statut === 'non' && !myRep.resolu
                                      ? 'border-brand bg-brand text-white shadow-sm'
                                      : 'border-red-300 bg-red-50 text-brand hover:bg-brand hover:text-white'
                                  }`}
                                >
                                  ✕ NON — Manque / Problème
                                </button>
                              </div>
                            )}

                            {isNonOpen && (
                              <div className="mt-1 flex flex-col gap-2 rounded-xl border-2 border-brand/50 bg-white p-2.5 text-xs shadow-sm">
                                <div className="font-bold text-brand">
                                  🚨 Signaler que la commande ne peut pas passer tout de suite :
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {PROBLEME_CATEGORIES.map((cat) => (
                                    <button
                                      key={cat.v}
                                      type="button"
                                      onClick={() => setNonCategorie(cat.v)}
                                      className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                                        nonCategorie === cat.v
                                          ? 'border-brand bg-brand text-white'
                                          : 'border-gray-300 bg-surface text-ink'
                                      }`}
                                    >
                                      {cat.label}
                                    </button>
                                  ))}
                                </div>
                                <Input
                                  value={nonMotif}
                                  onChange={(e) => setNonMotif(e.target.value)}
                                  placeholder="Précisez le manque ou le problème (obligatoire)…"
                                  className="!min-h-[38px] text-xs"
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setNonFormMissionId(null)}
                                    className="min-h-[34px] rounded border border-gray-300 bg-white px-2.5 text-[11px] font-semibold text-gray-600"
                                  >
                                    Annuler
                                  </button>
                                  <button
                                    type="button"
                                    disabled={submitServiceResponse.isPending || !nonMotif.trim()}
                                    onClick={() =>
                                      submitServiceResponse.mutate({
                                        missionId: m.id,
                                        statut: 'non',
                                        categorie: nonCategorie,
                                        motif: nonMotif,
                                      })
                                    }
                                    className="min-h-[34px] rounded bg-brand px-3 text-[11px] font-extrabold text-white hover:bg-brand-dark disabled:opacity-45"
                                  >
                                    🚨 Alerter le Manager
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    {cmd && (
                      <button
                        type="button"
                        onClick={() => setBonMissionId(m.id)}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-ink px-2.5 text-[11px] font-bold text-white transition-colors hover:bg-gray-800"
                        title="Voir le Bon de commande et les articles commandés"
                      >
                        📄 Bon de commande{totalPcs > 0 ? ` (${totalPcs} pcs)` : ''}
                      </button>
                    )}

                    {canManage && (
                      <>
                        {!isLivree && (
                          <>
                            <button
                              type="button"
                              onClick={() => changeRang.mutate({ id: m.id, nextRang: m.priorite_rang - 1 })}
                              disabled={m.priorite_rang <= 1 || changeRang.isPending}
                              className="h-7 w-7 rounded border border-gray-200 bg-white text-[11px] font-bold disabled:opacity-30"
                              title="Monter la priorité"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              onClick={() => changeRang.mutate({ id: m.id, nextRang: m.priorite_rang + 1 })}
                              disabled={changeRang.isPending}
                              className="h-7 w-7 rounded border border-gray-200 bg-white text-[11px] font-bold disabled:opacity-30"
                              title="Descendre la priorité"
                            >
                              ▼
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={toggleStatut.isPending}
                          onClick={() => toggleStatut.mutate(m)}
                          className={`min-h-[28px] rounded border px-2 text-[11px] font-bold ${
                            isLivree
                              ? 'border-gray-300 bg-white text-gray-600'
                              : 'border-green-500 bg-green-600 text-white hover:bg-green-700'
                          }`}
                        >
                          {isLivree ? '↩ En cours' : '✔ Livrée'}
                        </button>
                        <button
                          type="button"
                          disabled={deleteMission.isPending}
                          onClick={() => {
                            if (confirm('Retirer cette mission du jour ?')) deleteMission.mutate(m.id);
                          }}
                          className="h-7 rounded border border-red-200 bg-white px-2 text-[11px] font-bold text-brand hover:bg-red-50"
                          title="Supprimer"
                        >
                          🗑
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Photos des articles en priorité + Articles commandés (visibles pour TOUS les responsables) */}
                {(imgs.length > 0 || lignes.length > 0) && (
                  <div className="flex flex-col gap-2.5 border-t border-amber-200/80 pt-2.5">
                    {imgs.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wide text-gray-600">
                          🖼 Photos des articles en priorité ({imgs.length})
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {imgs.map((img, i) => (
                            <button
                              key={`${img.url}-${i}`}
                              type="button"
                              onClick={() => setZoomImg(img)}
                              className="group flex flex-col items-center overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-sm transition-colors hover:border-brand"
                              title="Cliquer pour agrandir en plein écran"
                            >
                              <img
                                src={img.url}
                                alt={img.titre}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="h-20 w-20 rounded object-cover transition-transform group-hover:scale-105 sm:h-24 sm:w-24"
                              />
                              {img.titre && (
                                <span className="mt-1 max-w-[84px] truncate text-[10px] font-semibold text-ink sm:max-w-[96px]">
                                  {img.titre}
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {lignes.length > 0 && (
                      <div>
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                          <span className="text-[10px] font-extrabold uppercase tracking-wide text-gray-600">
                            📦 Articles commandés ({lignes.length} ligne{lignes.length > 1 ? 's' : ''} · {totalPcs} pcs)
                          </span>
                          {lignes.length > 6 && cmd && (
                            <button
                              type="button"
                              onClick={() => setBonMissionId(m.id)}
                              className="text-[11px] font-bold text-brand hover:underline"
                            >
                              Voir tout dans le Bon de commande →
                            </button>
                          )}
                        </div>
                        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
                          <table className="w-full border-collapse text-left text-[11px]">
                            <thead>
                              <tr className="border-b border-gray-200 bg-surface text-[10px] font-bold uppercase text-gray-600">
                                <th className="px-2 py-1.5">Article</th>
                                <th className="px-2 py-1.5">Type / Marquage</th>
                                <th className="px-2 py-1.5 text-center">Couleur</th>
                                <th className="px-2 py-1.5 text-center">Taille</th>
                                <th className="px-2 py-1.5 text-right">Qté</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {lignes.slice(0, 6).map((l) => (
                                <tr key={l.id}>
                                  <td className="px-2 py-1.5 font-bold text-ink">{l.modeles?.nom || 'Article'}</td>
                                  <td className="px-2 py-1.5 text-gray-600">
                                    {resolveTypeMarquageLabel(
                                      { article: l.modeles?.nom || 'Article', type_ligne: l.type_ligne ?? null },
                                      cmd?.notes,
                                    )}
                                  </td>
                                  <td className="px-2 py-1.5 text-center text-gray-800">{l.couleur || '—'}</td>
                                  <td className="px-2 py-1.5 text-center font-semibold text-ink">{l.taille || '—'}</td>
                                  <td className="px-2 py-1.5 text-right font-extrabold text-brand">{l.quantite} pcs</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {activeBonMission && activeBonMeta?.cmd && (
        <MissionBonCommandeModal
          mission={activeBonMission}
          cmd={activeBonMeta.cmd}
          images={activeBonMeta.images}
          onClose={() => setBonMissionId(null)}
          onZoomImage={(img) => setZoomImg(img)}
        />
      )}

      {zoomImg && (
        <ImageLightbox
          url={zoomImg.url}
          titre={zoomImg.titre}
          produitUrl={zoomImg.produit_url}
          onClose={() => setZoomImg(null)}
        />
      )}
    </section>
  );
}
