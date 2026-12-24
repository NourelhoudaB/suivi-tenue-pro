import type { ArticleSpecs } from '../lib/types';

interface ArticleSpecsBadgesProps {
  couleur?: string | null;
  taille?: string | null;
  specs?: ArticleSpecs | null;
  texteOrigine?: string | null;
  nomOfficiel?: string | null;
  compact?: boolean;
}

/**
 * Affiche directement sous le nom de l'article, SANS CLIC :
 * - Tous les détails structurés (tissu, couleur, taille, bande fluo, poches, col, fermeture, marquage, emplacement)
 * - Les notes exceptionnelles dans un encadré bien visible
 * - Le texte d'origine s'il contient des précisions non encore ventilées
 */
export function ArticleSpecsBadges({
  couleur,
  taille,
  specs,
  texteOrigine,
  nomOfficiel,
  compact = false,
}: ArticleSpecsBadgesProps) {
  const s = specs ?? {};
  const pills: { label: string; value: string; cls: string }[] = [];

  if (s.tissu) pills.push({ label: 'Tissu', value: s.tissu, cls: 'bg-slate-100 text-slate-800 border-slate-200' });
  if (couleur) pills.push({ label: 'Couleur', value: couleur, cls: 'bg-gray-100 text-gray-800 border-gray-200' });
  if (taille) pills.push({ label: 'Taille', value: taille, cls: 'bg-ink/10 text-ink border-ink/20 font-extrabold' });
  if (s.bande_fluo) pills.push({ label: 'Bande', value: s.bande_fluo, cls: 'bg-yellow-50 text-yellow-900 border-yellow-300' });
  if (s.poches) pills.push({ label: 'Poches', value: s.poches, cls: 'bg-blue-50 text-blue-900 border-blue-200' });
  if (s.col) pills.push({ label: 'Col', value: s.col, cls: 'bg-indigo-50 text-indigo-900 border-indigo-200' });
  if (s.fermeture) pills.push({ label: 'Fermeture', value: s.fermeture, cls: 'bg-purple-50 text-purple-900 border-purple-200' });
  if (s.marquage) pills.push({ label: 'Marquage', value: s.marquage, cls: 'bg-red-50 text-brand border-red-200 font-bold' });
  if (s.emplacement) pills.push({ label: 'Emplacement', value: s.emplacement, cls: 'bg-orange-50 text-orange-900 border-orange-200' });

  const showOrigine =
    Boolean(texteOrigine?.trim()) &&
    Boolean(nomOfficiel?.trim()) &&
    texteOrigine!.trim().toLowerCase() !== nomOfficiel!.trim().toLowerCase();

  if (pills.length === 0 && !s.note_exceptionnelle && !showOrigine) return null;

  return (
    <div className={`flex flex-col gap-1 ${compact ? 'mt-0.5' : 'mt-1'}`}>
      {pills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          {pills.map((p) => (
            <span
              key={`${p.label}-${p.value}`}
              className={`rounded border px-1.5 py-0.5 text-[10px] leading-tight ${p.cls}`}
            >
              <span className="opacity-70">{p.label} :</span> <strong>{p.value}</strong>
            </span>
          ))}
        </div>
      )}

      {showOrigine && (
        <div className="text-[10px] italic text-gray-500">
          Origine : {texteOrigine}
        </div>
      )}

      {s.note_exceptionnelle && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-950">
          ⚠ Note : {s.note_exceptionnelle}
        </div>
      )}
    </div>
  );
}
