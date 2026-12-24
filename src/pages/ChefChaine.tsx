import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useCommandeImages } from '../lib/planJour';
import { formatDate, formatDateTime, matchesOrderSearch } from '../lib/format';
import type { ChaineFinTache, ChaineReception, SemiFiniMouvement, TaskImage } from '../lib/types';
import { Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ClearArticleImages, ImageThumbs, type PickedImage } from '../components/ImagePicker';
import { PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge } from '../components/CommandeNotesAndUpdate';
import { useToast } from '../components/Toast';

interface ChaineCommande {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  notes: string | null;
  chaine_production: string | null;
  last_update_at: string | null;
  last_update_by: string | null;
  last_update_role: string | null;
  last_update_summary: string | null;
  clients?: { nom: string; telephone?: string | null; telephone_secours?: string | null } | null;
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    modeles?: { nom: string } | null;
  }[];
}

export default function ChefChaine() {
  const { profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const fixedChaine: 'chaine_1' | 'chaine_2' | null =
    profile?.role === 'chef_chaine_1'
      ? 'chaine_1'
      : profile?.role === 'chef_chaine_2'
        ? 'chaine_2'
        : null;

  const [selectedChaine, setSelectedChaine] = useState<'chaine_1' | 'chaine_2'>(fixedChaine ?? 'chaine_1');
  const activeChaine = fixedChaine ?? selectedChaine;
  const canMarkReceived =
    (activeChaine === 'chaine_1' && hasAnyRole(['chef_chaine_1', 'ordo', 'responsable'])) ||
    (activeChaine === 'chaine_2' && hasAnyRole(['chef_chaine_2', 'ordo', 'responsable']));

  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [expandAll, setExpandAll] = useState(false);
  const [confirmingMouvId, setConfirmingMouvId] = useState<string | null>(null);
  const [qteRecueDraft, setQteRecueDraft] = useState('');
  const [noteRecueDraft, setNoteRecueDraft] = useState('');

  function toggleExpand(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'chef_chaine', activeChaine],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, notes, chaine_production, last_update_at, last_update_by, last_update_role, last_update_summary, clients(nom, telephone, telephone_secours), commande_lignes(id, taille, couleur, quantite, modeles(nom))')
        .eq('chaine_production', activeChaine)
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as ChaineCommande[];
    },
  });

  const { data: mouvements = [], isLoading: loadingMouv } = useQuery({
    queryKey: ['semi_fini_mouvements', 'chef_chaine', activeChaine],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_mouvements')
        .select('*')
        .eq('destination', activeChaine)
        .in('type_mouvement', ['production', 'etiquete', 'remise_etiquetage'])
        .order('date_mouvement', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) return [] as SemiFiniMouvement[];
      return (data ?? []) as SemiFiniMouvement[];
    },
  });

  const allCmdIds = useMemo(
    () => [
      ...new Set([
        ...commandes.map((c) => c.id),
        ...mouvements.map((m) => m.commande_id).filter(Boolean) as string[],
      ]),
    ],
    [commandes, mouvements],
  );
  const { data: imagesByCmd } = useCommandeImages(allCmdIds);

  const mouvTacheIds = useMemo(
    () => [...new Set(mouvements.map((m) => m.tache_id).filter(Boolean) as string[])],
    [mouvements],
  );

  const { data: imagesByTache = {} } = useQuery({
    queryKey: ['chef_chaine_tache_images', mouvTacheIds.join(',')],
    enabled: mouvTacheIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase
        .from('task_images')
        .select('*')
        .in('tache_id', mouvTacheIds);
      const map: Record<string, TaskImage[]> = {};
      for (const im of (data ?? []) as TaskImage[]) {
        if (!im.tache_id) continue;
        map[im.tache_id] = [...(map[im.tache_id] ?? []), im];
      }
      return map;
    },
  });

  // Recherche élargie des images (avec modèle/titre de tâche et client commande)
  // pour couvrir aussi les lots dont l'image a un nom générique (ex: "WhatsApp Image…") ou vient d'une tâche sœur
  interface EnrichedTaskImage extends TaskImage {
    taches_jour?: { modele?: string | null; titre?: string | null; commande_id?: string | null } | null;
    commandes?: { reference?: string | null; clients?: { nom?: string | null } | null } | null;
  }

  const { data: recentTaskImages = [] } = useQuery({
    queryKey: ['chef_chaine_recent_images'],
    enabled: mouvements.length > 0,
    queryFn: async () => {
      const { data } = await supabase
        .from('task_images')
        .select('id, url, titre, source, produit_url, commande_id, tache_id, modele_id, taches_jour(modele, titre, commande_id), commandes(reference, clients(nom))')
        .order('created_at', { ascending: false })
        .limit(350);
      return (data ?? []) as unknown as EnrichedTaskImage[];
    },
  });

  function resolveMouvementImages(m: SemiFiniMouvement): PickedImage[] {
    const out: PickedImage[] = [];
    const seen = new Set<string>();
    const addList = (list?: TaskImage[]) => {
      for (const im of list ?? []) {
        if (!im.url || seen.has(im.url)) continue;
        seen.add(im.url);
        out.push({ source: im.source, url: im.url, titre: im.titre || m.article, produit_url: im.produit_url });
      }
    };
    if (m.tache_id) addList(imagesByTache[m.tache_id]);
    if (m.commande_id) addList(imagesByCmd?.[m.commande_id]);
    if (out.length === 0 && recentTaskImages.length > 0 && m.article) {
      const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
      const fullArt = norm(m.article);
      const parts = m.article.split(/\s*[-–/]\s*/).map(norm).filter((p) => p.length >= 4);
      const baseArt = parts[0] ?? fullArt;

      // 1. Correspondance directe sur le modèle ou le titre de tâche
      const directMatches = recentTaskImages.filter((im) => {
        const tm = norm(im.taches_jour?.modele ?? '');
        const tt = norm(im.taches_jour?.titre ?? '');
        const it = norm(im.titre ?? '');
        return (
          (tm.length >= 4 && (tm.includes(baseArt) || baseArt.includes(tm) || fullArt.includes(tm))) ||
          (tt.length >= 4 && (tt.includes(baseArt) || baseArt.includes(tt))) ||
          (it.length >= 4 && (it.includes(baseArt) || baseArt.includes(it)))
        );
      });
      if (directMatches.length > 0) {
        addList(directMatches.slice(0, 4));
      } else {
        // 2. Correspondance par client (ex: "Devent tablier restaurant el biben/...")
        const clientMatches = recentTaskImages.filter((im) => {
          const clientNom = norm(im.commandes?.clients?.nom ?? '');
          return clientNom.length >= 4 && fullArt.includes(clientNom);
        });
        if (clientMatches.length > 0) {
          addList(clientMatches.slice(0, 4));
        }
      }
    }
    return out;
  }

  const { data: receptions = [] } = useQuery({
    queryKey: ['chaine_receptions', activeChaine],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chaine_receptions')
        .select('*, auteur:profiles!chaine_receptions_received_by_fkey(full_name)')
        .eq('chaine', activeChaine)
        .order('received_at', { ascending: false })
        .limit(300);
      if (error) return [] as ChaineReception[];
      return (data ?? []) as unknown as ChaineReception[];
    },
  });

  const { data: finsTaches = [] } = useQuery({
    queryKey: ['chaine_fins_taches', activeChaine],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chaine_fins_taches')
        .select('*, auteur:profiles!chaine_fins_taches_created_by_fkey(full_name)')
        .eq('chaine', activeChaine)
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) return [] as ChaineFinTache[];
      return (data ?? []) as unknown as ChaineFinTache[];
    },
  });

  const terminerLigneChaine = useMutation({
    mutationFn: async (params: {
      commandeId: string;
      ligneId: string;
      article: string;
      couleur: string;
      taille: string;
      qtePrevue: number;
    }) => {
      const { error } = await supabase.from('chaine_fins_taches').insert({
        commande_id: params.commandeId,
        commande_ligne_id: params.ligneId,
        chaine: activeChaine,
        article: params.article,
        couleur: params.couleur,
        taille: params.taille,
        qte_prevue: params.qtePrevue,
        note: '',
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['chaine_fins_taches', activeChaine] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast('Fin de chaîne enregistrée → Responsable Stock alerté ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const marquerRecu = useMutation({
    mutationFn: async (m: SemiFiniMouvement) => {
      const q = parseInt(qteRecueDraft || String(m.quantite), 10);
      if (!Number.isFinite(q) || q <= 0) throw new Error('Indiquez une quantité reçue > 0');
      const { error } = await supabase.from('chaine_receptions').insert({
        commande_id: m.commande_id,
        mouvement_id: m.id,
        chaine: activeChaine,
        article: m.article,
        couleur: m.couleur ?? '',
        taille: m.taille ?? '',
        quantite: q,
        note: noteRecueDraft.trim(),
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['chaine_receptions', activeChaine] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      setConfirmingMouvId(null);
      setQteRecueDraft('');
      setNoteRecueDraft('');
      toast('Pièces marquées comme reçues ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const filteredCmds = useMemo(() => {
    if (!search.trim()) return commandes;
    return commandes.filter((c) => {
      const arts = (c.commande_lignes ?? []).map((l) => `${l.modeles?.nom ?? ''} ${l.couleur} ${l.taille}`).join(' ');
      return matchesOrderSearch(search, [c.reference, c.clients?.telephone, c.clients?.telephone_secours, c.clients?.nom, c.notes, arts]);
    });
  }, [commandes, search]);

  const standaloneMouv = useMemo(
    () => mouvements.filter((m) => !m.commande_id),
    [mouvements],
  );

  const chaineLabel = activeChaine === 'chaine_1' ? 'Chaîne 1' : 'Chaîne 2';

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          !fixedChaine ? (
            <div className="inline-flex rounded-lg border border-gray-200 bg-surface p-0.5">
              {([
                ['chaine_1', 'Chaîne 1'],
                ['chaine_2', 'Chaîne 2'],
              ] as const).map(([v, lbl]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setSelectedChaine(v)}
                  className={`min-h-[34px] rounded-md px-3 text-xs font-bold ${
                    activeChaine === v ? 'bg-brand text-white' : 'text-ink'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          ) : (
            <span className="rounded bg-ink px-2.5 py-1 text-xs font-bold text-white">{chaineLabel}</span>
          )
        }
      >
        Chef {chaineLabel}
      </PageTitle>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          placeholder="Rechercher par N° commande (ex: 245, CMD-…), tél client, client, article, couleur…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!min-h-[38px] min-w-[200px] flex-1 text-xs"
        />
        <button
          type="button"
          onClick={() => {
            const next = !expandAll;
            setExpandAll(next);
            setExpandedIds(new Set());
          }}
          className="min-h-[38px] rounded-md border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-700 transition-colors hover:border-gray-400 hover:text-ink"
        >
          {expandAll ? '▴ Tout replier' : '▾ Tout déplier'}
        </button>
      </div>

      {loadingCmds || loadingMouv ? (
        <Spinner />
      ) : !filteredCmds.length && !standaloneMouv.length ? (
        <Empty text={`Aucune commande ou pièce envoyée à ${chaineLabel}.`} />
      ) : (
        <div className="flex flex-col gap-2.5">
          {filteredCmds.map((cmd) => {
            const imgs = (imagesByCmd?.[cmd.id] ?? []).map((im) => ({
              source: im.source,
              url: im.url,
              titre: im.titre,
              produit_url: im.produit_url,
            }));
            const cmdMouv = mouvements.filter((m) => m.commande_id === cmd.id);
            const cmdRec = receptions.filter((r) => r.commande_id === cmd.id);
            const totalCmd = (cmd.commande_lignes ?? []).reduce((s, l) => s + l.quantite, 0);
            const totalEnv = cmdMouv.reduce((s, m) => s + m.quantite, 0);
            const totalRec = cmdRec.reduce((s, r) => s + r.quantite, 0);
            const pctRec = totalCmd > 0 ? Math.min(100, Math.round((totalRec / totalCmd) * 100)) : 0;
            const isExpanded = expandAll || expandedIds.has(cmd.id);
            const todayIso = new Date().toISOString().slice(0, 10);
            const isOverdue = Boolean(cmd.date_livraison) && totalRec < totalCmd && cmd.date_livraison! < todayIso;
            const tone =
              totalCmd > 0 && totalRec >= totalCmd
                ? { border: 'border-emerald-200 border-l-4 border-l-emerald-600', badge: 'bg-emerald-600 text-white', bar: 'bg-emerald-600', surface: 'bg-emerald-50/50 border-emerald-100', label: `Reçu complet (${totalRec}/${totalCmd})` }
                : isOverdue
                  ? { border: 'border-red-200 border-l-4 border-l-brand', badge: 'bg-brand text-white', bar: 'bg-brand', surface: 'bg-red-50/45 border-red-100', label: `En retard · Reçu ${totalRec}/${totalCmd}` }
                  : totalRec > 0
                    ? { border: 'border-gray-200 border-l-4 border-l-blue-600', badge: 'bg-blue-600 text-white', bar: 'bg-blue-600', surface: 'bg-blue-50/45 border-blue-100', label: `En cours · Reçu ${totalRec}/${totalCmd}` }
                    : totalEnv > 0
                      ? { border: 'border-gray-200 border-l-4 border-l-amber-500', badge: 'bg-amber-500 text-white', bar: 'bg-amber-500', surface: 'bg-amber-50/45 border-amber-100', label: `Envoyé d'Étiquetage (${totalEnv} pcs) · À confirmer` }
                      : { border: 'border-gray-200 border-l-4 border-l-ink', badge: 'bg-ink text-white', bar: 'bg-ink', surface: 'bg-slate-50/70 border-slate-200/70', label: 'En attente d\'Étiquetage' };

            return (
              <div key={cmd.id} id={`fiche-chaine-${cmd.id}`} className={`fiche-card overflow-hidden rounded-xl border bg-white shadow-sm transition-shadow hover:shadow-md ${tone.border}`}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleExpand(cmd.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpand(cmd.id);
                    }
                  }}
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-2 border-b border-gray-100 bg-white px-4 py-3 hover:bg-gray-50/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-gray-400">{isExpanded ? '▾' : '▸'}</span>
                      <h2 className="font-serif text-base font-bold capitalize text-ink">{cmd.clients?.nom || 'Client'}</h2>
                      <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">{cmd.reference}</span>
                      <span className="rounded border border-gray-200 bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink">{chaineLabel}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 pl-4 text-xs text-gray-500">
                      <span>{totalCmd} pcs</span>
                      {cmd.date_livraison && (
                        <span>
                          Livraison :{' '}
                          <strong className={isOverdue ? 'text-brand' : 'text-amber-800'}>
                            {formatDate(cmd.date_livraison)}{isOverdue ? ' (En retard)' : ''}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    {imgs.length > 0 && !isExpanded && <ImageThumbs images={imgs} />}
                    <PrintFicheBtn cardId={`fiche-chaine-${cmd.id}`} label="🖨 Imprimer" />
                    <button
                      type="button"
                      onClick={() => toggleExpand(cmd.id)}
                      className="no-print min-h-[32px] rounded-md border border-gray-200 bg-surface px-2.5 text-xs font-semibold text-ink hover:border-gray-400"
                    >
                      {isExpanded ? 'Masquer' : `Détails (${cmdMouv.length})`}
                    </button>
                  </div>
                </div>

                {/* Bandeau état & avancement réception */}
                <div className={`${isExpanded ? 'border-b' : ''} flex flex-wrap items-center justify-between gap-2 px-4 py-2 ${tone.surface}`}>
                  <span className={`rounded-md px-2.5 py-0.5 text-xs font-bold ${tone.badge}`}>{tone.label}</span>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-24 overflow-hidden rounded-full bg-gray-200/90">
                      <div className={`h-full rounded-full transition-all ${tone.bar}`} style={{ width: `${pctRec}%` }} />
                    </div>
                    <span className="font-mono text-[11px] font-bold text-ink">{pctRec}%</span>
                  </div>
                </div>

                {isExpanded && (
                  <>
                    <div className="flex flex-col gap-3 px-4 py-3">
                      {imgs.length > 0 && (
                        <ClearArticleImages
                          images={imgs}
                          title={`${cmd.reference} — ${cmd.clients?.nom || 'Client'} (${chaineLabel})`}
                          label="🖼 Photos de l’article (haute clarté · imprimables)"
                          printable
                        />
                      )}
                      {/* Détails des articles + action Terminer (alerte Stock fini) */}
                      {(cmd.commande_lignes ?? []).length > 0 && (
                        <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-surface/60 p-2.5 text-xs">
                          <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">
                            Articles de la commande — Fin de fabrication chaîne
                          </div>
                          <div className="flex flex-col gap-1.5">
                            {(cmd.commande_lignes ?? []).map((l) => {
                              const finEntry = finsTaches.find(
                                (f) => f.commande_id === cmd.id && f.commande_ligne_id === l.id,
                              );
                              return (
                                <div
                                  key={l.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs"
                                >
                                  <div>
                                    <strong>{l.quantite}×</strong> {l.modeles?.nom ?? 'Article'}
                                    <span className="text-gray-500"> · {l.couleur || '—'} · T. {l.taille}</span>
                                    {finEntry && (
                                      <div className="mt-0.5 text-[11px] font-semibold text-green-700">
                                        ✔ Fin signalée au Stock fini le {formatDateTime(finEntry.created_at)}
                                      </div>
                                    )}
                                  </div>
                                  {canMarkReceived && (
                                    <button
                                      type="button"
                                      disabled={terminerLigneChaine.isPending || Boolean(finEntry)}
                                      onClick={() =>
                                        terminerLigneChaine.mutate({
                                          commandeId: cmd.id,
                                          ligneId: l.id,
                                          article: l.modeles?.nom ?? 'Article',
                                          couleur: l.couleur ?? '',
                                          taille: l.taille ?? '',
                                          qtePrevue: l.quantite,
                                        })
                                      }
                                      className={`min-h-[36px] rounded-md px-3 text-xs font-bold transition-colors ${
                                        finEntry
                                          ? 'border border-green-300 bg-green-50 text-green-800'
                                          : 'bg-brand text-white hover:bg-brand-dark disabled:opacity-40'
                                      }`}
                                    >
                                      {finEntry ? '✔ Stock alerté' : '✔ Terminer → Stock fini'}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Pièces envoyées depuis Étiquetage + bouton Marquer reçu */}
                      <div className="flex flex-col gap-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3 text-xs">
                        <div className="font-bold text-blue-950">
                          Pièces envoyées d&apos;Étiquetage vers {chaineLabel} ({cmdMouv.length})
                        </div>
                        {cmdMouv.length === 0 ? (
                          <div className="text-gray-500">Aucune pièce encore envoyée depuis Étiquetage pour cette commande.</div>
                        ) : (
                          cmdMouv.map((m) => {
                            const recForMouv = cmdRec.filter((r) => r.mouvement_id === m.id);
                            const totalRecMouv = recForMouv.reduce((s, r) => s + r.quantite, 0);
                            const isConfirming = confirmingMouvId === m.id;
                            const remainingMouv = Math.max(0, m.quantite - totalRecMouv);
                            return (
                              <div key={m.id} className="flex flex-col gap-1.5 rounded-md border border-blue-200 bg-white p-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <span className="font-bold text-ink">{m.quantite} pcs</span>
                                    {' · '}{m.article}
                                    {m.couleur ? ` · ${m.couleur}` : ''}
                                    {m.taille ? ` · T.${m.taille}` : ''}
                                    <div className="text-[11px] text-gray-500">
                                      {formatDate(m.date_mouvement)}
                                      {m.operateur ? ` · Étiqueté par ${m.operateur}` : ''}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {totalRecMouv > 0 && (
                                      <span className="rounded bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">
                                        {remainingMouv === 0
                                          ? `✔ Reçu complet (${totalRecMouv}/${m.quantite} pcs)`
                                          : `✔ Reçu : ${totalRecMouv}/${m.quantite} pcs`}
                                      </span>
                                    )}
                                    {canMarkReceived && remainingMouv > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setConfirmingMouvId(isConfirming ? null : m.id);
                                          setQteRecueDraft(String(remainingMouv));
                                          setNoteRecueDraft('');
                                        }}
                                        className="min-h-[32px] rounded-md bg-green-600 px-2.5 text-[11px] font-bold text-white hover:bg-green-700"
                                      >
                                        {totalRecMouv > 0 ? `✔ Recevoir le reste (${remainingMouv})` : '✔ Marquer reçu'}
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {isConfirming && (
                                  <div className="flex flex-wrap items-center gap-2 rounded border border-green-300 bg-green-50/40 p-2">
                                    <Input
                                      type="number"
                                      min={1}
                                      value={qteRecueDraft}
                                      onChange={(e) => setQteRecueDraft(e.target.value)}
                                      placeholder="Qté"
                                      className="!min-h-[34px] w-24 text-xs font-bold"
                                    />
                                    <Input
                                      value={noteRecueDraft}
                                      onChange={(e) => setNoteRecueDraft(e.target.value)}
                                      placeholder="Note réception chaîne (optionnel)"
                                      className="!min-h-[34px] flex-1 text-xs"
                                    />
                                    <button
                                      type="button"
                                      disabled={marquerRecu.isPending}
                                      onClick={() => marquerRecu.mutate(m)}
                                      className="min-h-[34px] rounded bg-green-700 px-3 text-xs font-bold text-white"
                                    >
                                      Confirmer
                                    </button>
                                  </div>
                                )}

                                {recForMouv.length > 0 && (
                                  <div className="flex flex-col gap-0.5 border-t border-gray-100 pt-1 text-[11px] text-gray-600">
                                    {recForMouv.map((r) => (
                                      <div key={r.id}>
                                        ✔ <strong>{r.quantite} pcs</strong> reçues par <strong>{r.auteur?.full_name ?? chaineLabel}</strong> le {formatDateTime(r.received_at)}
                                        {r.note ? ` · « ${r.note} »` : ''}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>

                      <HighlightedNotesBlock commandeId={cmd.id} legacyNote={cmd.notes} allowAdd={false} collapseLegacy />
                    </div>

                    <LastUpdateBadge
                      at={cmd.last_update_at}
                      by={cmd.last_update_by}
                      role={cmd.last_update_role}
                      summary={cmd.last_update_summary}
                      minimal
                    />
                  </>
                )}
              </div>
            );
          })}

          {standaloneMouv.length > 0 && (
            <Card className="flex flex-col gap-3">
              <div className="font-serif text-sm font-bold text-ink">
                Autres lots envoyés à {chaineLabel} (sans commande liée)
              </div>
              {standaloneMouv.map((m) => {
                const recForMouv = receptions.filter((r) => r.mouvement_id === m.id);
                const totalRecMouv = recForMouv.reduce((s, r) => s + r.quantite, 0);
                const remainingMouv = Math.max(0, m.quantite - totalRecMouv);
                const isConfirming = confirmingMouvId === m.id;
                const lotImgs = resolveMouvementImages(m);
                return (
                  <div
                    key={m.id}
                    id={`lot-chaine-${m.id}`}
                    className="fiche-card flex flex-col gap-2 rounded-lg border border-gray-200 bg-surface/50 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-ink">{m.quantite} pcs</span> · {m.article}
                        {m.couleur ? ` · ${m.couleur}` : ''}
                        {m.taille ? ` · T.${m.taille}` : ''}
                        <span className="ml-1.5 text-gray-500">· 📅 {formatDate(m.date_mouvement)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {totalRecMouv > 0 && (
                          <span className="rounded bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">
                            {remainingMouv === 0
                              ? `✔ Reçu complet (${totalRecMouv}/${m.quantite} pcs)`
                              : `✔ Reçu : ${totalRecMouv}/${m.quantite} pcs`}
                          </span>
                        )}
                        {canMarkReceived && remainingMouv > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmingMouvId(isConfirming ? null : m.id);
                              setQteRecueDraft(String(remainingMouv));
                              setNoteRecueDraft('');
                            }}
                            className="no-print min-h-[30px] rounded bg-green-600 px-2.5 text-[11px] font-bold text-white hover:bg-green-700"
                          >
                            {totalRecMouv > 0 ? `✔ Recevoir le reste (${remainingMouv})` : '✔ Marquer reçu'}
                          </button>
                        )}
                        <PrintFicheBtn cardId={`lot-chaine-${m.id}`} label="🖨 Imprimer" />
                      </div>
                    </div>

                    {lotImgs.length > 0 && (
                      <ClearArticleImages
                        images={lotImgs}
                        title={`${m.article} (${chaineLabel})`}
                        label="🖼 Photo(s) de l’article (haute clarté · imprimables)"
                        printable
                        compact
                      />
                    )}

                    {isConfirming && (
                      <div className="no-print flex flex-wrap items-center gap-2 rounded border border-green-300 bg-white p-2">
                        <Input
                          type="number"
                          min={1}
                          value={qteRecueDraft}
                          onChange={(e) => setQteRecueDraft(e.target.value)}
                          className="!min-h-[32px] w-24 text-xs font-bold"
                        />
                        <Input
                          value={noteRecueDraft}
                          onChange={(e) => setNoteRecueDraft(e.target.value)}
                          placeholder="Note (optionnel)"
                          className="!min-h-[32px] flex-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={marquerRecu.isPending}
                          onClick={() => marquerRecu.mutate(m)}
                          className="min-h-[32px] rounded bg-green-700 px-3 text-xs font-bold text-white"
                        >
                          Confirmer
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
