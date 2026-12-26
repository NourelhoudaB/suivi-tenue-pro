import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useArticlesReferentiel } from '../lib/articleSpecs';
import { normalizeText, similarityScore } from '../lib/fuzzyMatch';
import type { ArticleReferentiel, CategorieArticle } from '../lib/types';
import { Input, Select } from './ui';
import { useToast } from './Toast';

interface ArticlePickerProps {
  label?: string;
  selectedId: string | null;
  selectedName?: string;
  categories?: CategorieArticle[]; // ex. ['catalogue', 'tep', 'valide'] ou inclure 'composant' en semi-fini
  placeholder?: string;
  allowFreeText?: boolean;
  onFreeTextChange?: (text: string) => void;
  onSelect: (article: ArticleReferentiel) => void;
  className?: string;
}

const CAT_BADGES: Record<CategorieArticle, { label: string; cls: string }> = {
  catalogue: { label: 'Catalogue', cls: 'bg-blue-50 text-blue-800' },
  tep: { label: 'TEP', cls: 'bg-purple-50 text-purple-800' },
  valide: { label: 'Validé', cls: 'bg-emerald-50 text-emerald-800' },
  composant: { label: 'Composant', cls: 'bg-amber-50 text-amber-900' },
};

/**
 * Sélecteur d'article officiel issu uniquement du référentiel unique (articles_referentiel).
 * - Aucune saisie libre du nom : la recherche reconnaît les variantes/fautes (sweet, swit, paristo, gillet…)
 *   mais enregistre toujours l'ID + le nom officiel.
 * - Création d'un nouvel article officiel réservée à Ordo / Responsable / Admin.
 * - Les autres rôles peuvent envoyer une demande de nouvel article.
 */
export function ArticlePicker({
  label = 'Article officiel *',
  selectedId,
  selectedName,
  categories,
  placeholder = 'Rechercher un article (ex: Sweatshirt, swit, Baristo, Pantalon…)',
  allowFreeText = false,
  onFreeTextChange,
  onSelect,
  className = '',
}: ArticlePickerProps) {
  const { profile, hasAnyRole } = useAuth();
  const canCreateOfficial = hasAnyRole(['ordo', 'responsable', 'admin']);
  const qc = useQueryClient();
  const toast = useToast();
  const { data: allArticles = [] } = useArticlesReferentiel();

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [reqNom, setReqNom] = useState('');
  const [reqRef, setReqRef] = useState('');
  const [reqCat, setReqCat] = useState<CategorieArticle>('valide');
  const [reqDesc, setReqDesc] = useState('');

  const scopedArticles = useMemo(() => {
    if (!categories?.length) return allArticles;
    return allArticles.filter((a) => categories.includes(a.categorie));
  }, [allArticles, categories]);

  const selectedArticle = useMemo(
    () =>
      (selectedId ? allArticles.find((a) => a.id === selectedId) : null) ??
      (selectedName
        ? allArticles.find((a) => a.nom_officiel.toLowerCase() === selectedName.trim().toLowerCase())
        : null) ??
      null,
    [allArticles, selectedId, selectedName],
  );

  const filtered = useMemo(() => {
    const q = normalizeText(query);
    if (!q) return scopedArticles;

    const scored: { art: ArticleReferentiel; score: number }[] = [];
    for (const art of scopedArticles) {
      const refNorm = normalizeText(art.reference ?? '');
      if (refNorm && refNorm === q) {
        scored.push({ art, score: 1.5 });
        continue;
      }
      const hay = normalizeText(`${art.reference ?? ''} ${art.nom_officiel} ${art.code} ${(art.alias ?? []).join(' ')}`);
      if (hay.includes(q)) {
        scored.push({ art, score: 1 });
        continue;
      }
      // Vérifier similarité sur nom officiel et chaque alias (ex: swit / sweet -> Sweatshirt)
      let best = similarityScore(query, art.nom_officiel);
      for (const al of art.alias ?? []) {
        best = Math.max(best, similarityScore(query, al));
      }
      if (best >= 0.56) {
        scored.push({ art, score: best });
      }
    }
    return scored
      .sort((a, b) => b.score - a.score || a.art.nom_officiel.localeCompare(b.art.nom_officiel))
      .map((s) => s.art);
  }, [scopedArticles, query]);

  const createOfficial = useMutation({
    mutationFn: async () => {
      const clean = reqNom.trim();
      if (!clean) throw new Error("Indiquez le nom officiel de l'article (sans couleur ni taille)");
      const code =
        clean
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 24) + '-' + Math.random().toString(36).slice(2, 5).toUpperCase();
      const { data, error } = await supabase
        .from('articles_referentiel')
        .insert({
          code,
          reference: reqRef.trim(),
          nom_officiel: clean,
          categorie: reqCat,
          alias: reqDesc
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          created_by: profile?.id ?? null,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return data as ArticleReferentiel;
    },
    onSuccess: (art) => {
      qc.invalidateQueries({ queryKey: ['articles_referentiel'] });
      onSelect(art);
      setShowRequestForm(false);
      setReqNom('');
      setReqRef('');
      setReqDesc('');
      setQuery('');
      setOpen(false);
      toast(`Article officiel « ${art.nom_officiel} » créé ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const submitRequest = useMutation({
    mutationFn: async () => {
      const clean = reqNom.trim();
      if (!clean) throw new Error("Indiquez le nom proposé de l'article");
      const { error } = await supabase.from('demandes_nouvel_article').insert({
        nom_propose: clean,
        categorie: reqCat,
        description: reqDesc.trim(),
        demandeur_nom: profile?.full_name ?? '',
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      setShowRequestForm(false);
      setReqNom('');
      setReqDesc('');
      toast('Demande de nouvel article envoyée à Ordo / Responsable ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className={`relative flex flex-col gap-1.5 ${className}`}>
      {label && <label className="block text-xs font-semibold text-gray-700">{label}</label>}

      {/* Article sélectionné (officiel ou saisie libre autorisée) affiché clairement */}
      {(selectedArticle || (allowFreeText && selectedName?.trim())) && !open ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border-2 border-brand/40 bg-white px-3 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {selectedArticle?.image_url ? (
              <img src={selectedArticle.image_url} alt="" className="h-9 w-9 shrink-0 rounded border object-cover" />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-surface text-sm">
                {selectedArticle ? '📦' : '✎'}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 break-words text-sm font-bold leading-snug text-ink">
                <span>{selectedArticle ? selectedArticle.nom_officiel : selectedName?.trim()}</span>
                {selectedArticle?.reference && (
                  <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                    {selectedArticle.reference}
                  </span>
                )}
              </div>
              {selectedArticle ? (
                <span className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${CAT_BADGES[selectedArticle.categorie].cls}`}>
                  {CAT_BADGES[selectedArticle.categorie].label}
                </span>
              ) : (
                <span className="mt-0.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                  Saisie libre
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setQuery(selectedArticle ? '' : (selectedName ?? ''));
              setOpen(true);
            }}
            className="min-h-[34px] shrink-0 rounded-lg border border-gray-300 bg-surface px-2.5 text-xs font-bold text-ink hover:border-brand hover:text-brand"
          >
            Changer
          </button>
        </div>
      ) : (
        <div className="flex">
          <Input
            value={query}
            placeholder={placeholder}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 200)}
            onChange={(e) => {
              const v = e.target.value;
              setQuery(v);
              if (allowFreeText) onFreeTextChange?.(v);
              setOpen(true);
            }}
            className="!min-h-[44px] w-full rounded-r-none text-sm"
          />
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              setOpen((v) => !v);
            }}
            aria-label="Ouvrir le référentiel articles"
            className="flex min-h-[44px] w-10 shrink-0 items-center justify-center rounded-r border border-l-0 border-gray-300 bg-surface text-xs font-bold text-ink hover:border-brand"
          >
            ▾
          </button>
        </div>
      )}

      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+2px)] z-40 max-h-80 overflow-y-auto rounded-xl border border-gray-300 bg-white shadow-2xl sm:max-h-96">
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-200 bg-surface/95 px-3 py-1.5 text-[11px] font-semibold text-gray-600 backdrop-blur">
            <span>
              {filtered.length} article{filtered.length > 1 ? 's' : ''} affiché{filtered.length > 1 ? 's' : ''} (sur {scopedArticles.length})
            </span>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setOpen(false);
              }}
              className="rounded px-1.5 py-0.5 text-gray-500 hover:bg-gray-200 hover:text-ink"
            >
              ✕ Fermer
            </button>
          </div>
          {allowFreeText && query.trim() && (
            <div className="border-b border-amber-200 bg-amber-50 p-2">
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onFreeTextChange?.(query.trim());
                  setOpen(false);
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border-2 border-amber-500 bg-white px-3 py-2 text-sm font-bold text-ink hover:bg-amber-100"
              >
                ✎ Utiliser « {query.trim()} » (article non listé)
              </button>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="p-3 text-sm text-gray-500">
              Aucun article officiel trouvé pour « {query.trim()} ».
            </div>
          ) : (
            filtered.map((art) => (
              <button
                key={art.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(art);
                  setQuery('');
                  setOpen(false);
                }}
                className="flex min-h-[52px] w-full items-center gap-3 border-b border-gray-100 px-3 py-2.5 text-left hover:bg-surface active:bg-surface last:border-0"
              >
                {art.image_url ? (
                  <img src={art.image_url} alt="" className="h-10 w-10 shrink-0 rounded-md border object-cover" />
                ) : (
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface text-base">📦</span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 break-words text-sm font-bold leading-snug text-ink">
                    <span>{art.nom_officiel}</span>
                    {art.reference && (
                      <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                        {art.reference}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${CAT_BADGES[art.categorie].cls}`}>
                      {CAT_BADGES[art.categorie].label}
                    </span>
                    {art.alias?.length > 0 && (
                      <span className="break-words text-[11px] text-gray-500">
                        {art.alias.slice(0, 3).join(', ')}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            ))
          )}

          <div className="border-t border-gray-200 bg-surface/80 p-2">
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setReqNom(query.trim());
                setShowRequestForm(true);
                setOpen(false);
              }}
              className="w-full rounded-lg border border-brand/40 bg-white px-3 py-2 text-xs font-bold text-brand hover:bg-brand hover:text-white"
            >
              {canCreateOfficial
                ? '+ Créer un nouvel article officiel'
                : '📩 Article absent ? Envoyer une demande à Ordo / Responsable'}
            </button>
          </div>
        </div>
      )}

      {/* Mini formulaire création (Ordo/Responsable/Admin) ou demande (autres rôles) */}
      {showRequestForm && (
        <div className="flex flex-col gap-2 rounded-xl border-2 border-brand/40 bg-surface p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-brand">
              {canCreateOfficial ? '+ Nouvel article officiel' : '📩 Demander un nouvel article officiel'}
            </span>
            <button type="button" onClick={() => setShowRequestForm(false)} className="text-gray-500 hover:text-ink">
              ✕
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              value={reqNom}
              onChange={(e) => setReqNom(e.target.value)}
              placeholder="Nom officiel (sans couleur ni taille)"
              className="!min-h-[38px] bg-white text-xs font-semibold sm:col-span-2"
            />
            {canCreateOfficial && (
              <Input
                value={reqRef}
                onChange={(e) => setReqRef(e.target.value)}
                placeholder="Réf. (ex: BLF03)"
                className="!min-h-[38px] bg-white font-mono text-xs"
              />
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Select
              value={reqCat}
              onChange={(e) => setReqCat(e.target.value as CategorieArticle)}
              className="!min-h-[38px] bg-white text-xs"
            >
              <option value="valide">Article validé</option>
              <option value="catalogue">Catalogue Tenue Pro</option>
              <option value="tep">TEP</option>
              <option value="composant">Composant semi-fini</option>
            </Select>
            <Input
              value={reqDesc}
              onChange={(e) => setReqDesc(e.target.value)}
              placeholder={canCreateOfficial ? 'Alias séparés par virgule (ex: swit, sweet)' : 'Précisions pour Ordo…'}
              className="!min-h-[38px] bg-white text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRequestForm(false)}
              className="min-h-[34px] rounded border border-gray-300 bg-white px-3 text-xs font-semibold text-gray-600"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={createOfficial.isPending || submitRequest.isPending || !reqNom.trim()}
              onClick={() => (canCreateOfficial ? createOfficial.mutate() : submitRequest.mutate())}
              className="min-h-[34px] rounded bg-brand px-3 text-xs font-bold text-white hover:bg-brand-dark disabled:opacity-45"
            >
              {canCreateOfficial ? '✔ Créer dans le référentiel' : '➤ Envoyer la demande'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
