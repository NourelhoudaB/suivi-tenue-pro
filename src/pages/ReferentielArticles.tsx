import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useArticlesReferentiel } from '../lib/articleSpecs';
import { formatDateTime } from '../lib/format';
import type { ArticleReferentiel, CategorieArticle, DemandeNouvelArticle } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Seg, Select, Spinner } from '../components/ui';
import { ArticlePicker } from '../components/ArticlePicker';
import { useToast } from '../components/Toast';

interface UnlinkedModeleRow {
  modele_id: string;
  modele_nom: string;
  commandes: {
    commande_id: string;
    reference: string;
    client_nom: string;
    quantite: number;
    image_url: string;
  }[];
  total_qte: number;
}

export default function ReferentielArticles() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'arbitrer' | 'demandes' | 'referentiel' | 'historique'>('arbitrer');
  const [searchRef, setSearchRef] = useState('');
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [pickedByModele, setPickedByModele] = useState<Record<string, ArticleReferentiel>>({});

  // Création directe d'un article officiel
  const [newNom, setNewNom] = useState('');
  const [newCat, setNewCat] = useState<CategorieArticle>('valide');
  const [newAlias, setNewAlias] = useState('');

  const { data: referentiel = [], isLoading: loadingRef } = useArticlesReferentiel();

  // 1. Modèles non reliés à un article_id + commandes + images
  const { data: unlinkedModeles = [], isLoading: loadingUnlinked } = useQuery({
    queryKey: ['referentiel', 'unlinked_modeles'],
    queryFn: async () => {
      const [mRes, lRes, imgRes] = await Promise.all([
        supabase.from('modeles').select('id, nom').is('article_id', null).order('nom'),
        supabase
          .from('commande_lignes')
          .select('modele_id, quantite, commande_id, commandes(id, reference, clients(nom))')
          .is('article_id', null)
          .limit(500),
        supabase.from('task_images').select('commande_id, url').not('commande_id', 'is', null).limit(500),
      ]);
      const mods = (mRes.data ?? []) as { id: string; nom: string }[];
      const lignes = (lRes.data ?? []) as unknown as {
        modele_id: string;
        quantite: number;
        commande_id: string;
        commandes?: { id: string; reference: string; clients?: { nom: string } | null } | null;
      }[];
      const imgByCmd = new Map<string, string>();
      for (const im of (imgRes.data ?? []) as { commande_id: string | null; url: string }[]) {
        if (im.commande_id && im.url && !imgByCmd.has(im.commande_id)) {
          imgByCmd.set(im.commande_id, im.url);
        }
      }

      const out: UnlinkedModeleRow[] = [];
      for (const m of mods) {
        const cmdMap = new Map<string, { commande_id: string; reference: string; client_nom: string; quantite: number; image_url: string }>();
        for (const l of lignes) {
          if (l.modele_id !== m.id) continue;
          const cid = l.commande_id;
          const cur = cmdMap.get(cid);
          if (cur) {
            cur.quantite += l.quantite || 0;
          } else {
            cmdMap.set(cid, {
              commande_id: cid,
              reference: l.commandes?.reference ?? 'Commande',
              client_nom: l.commandes?.clients?.nom ?? '',
              quantite: l.quantite || 0,
              image_url: imgByCmd.get(cid) ?? '',
            });
          }
        }
        const commandes = [...cmdMap.values()];
        const total_qte = commandes.reduce((s, c) => s + c.quantite, 0);
        if (commandes.length > 0) {
          out.push({ modele_id: m.id, modele_nom: m.nom, commandes, total_qte });
        }
      }
      return out.sort((a, b) => b.total_qte - a.total_qte);
    },
  });

  // 2. Demandes de nouvel article
  const { data: demandes = [], isLoading: loadingDemandes } = useQuery({
    queryKey: ['demandes_nouvel_article'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demandes_nouvel_article')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) return [] as DemandeNouvelArticle[];
      return (data ?? []) as DemandeNouvelArticle[];
    },
  });

  // 3. Historique de normalisation (annulable par lot)
  const { data: normHisto = [] } = useQuery({
    queryKey: ['article_normalisation_historique'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('article_normalisation_historique')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return [] as {
        id: string;
        lot_id: string;
        table_cible: string;
        ancien_nom: string;
        nouveau_nom: string;
        statut: 'active' | 'annulee';
        created_at: string;
      }[];
      return (data ?? []) as {
        id: string;
        lot_id: string;
        table_cible: string;
        ancien_nom: string;
        nouveau_nom: string;
        statut: 'active' | 'annulee';
        created_at: string;
      }[];
    },
  });

  const arbitrer = useMutation({
    mutationFn: async ({ modeleId, articleId }: { modeleId: string; articleId: string }) => {
      const { error } = await supabase.rpc('arbitrer_modele_vers_article', {
        p_modele_id: modeleId,
        p_article_id: articleId,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['referentiel', 'unlinked_modeles'] });
      qc.invalidateQueries({ queryKey: ['article_normalisation_historique'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast('Ligne rattachée à l’article officiel (annulable dans Historique) ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const annulerLot = useMutation({
    mutationFn: async (lotId: string) => {
      const { error } = await supabase.rpc('annuler_normalisation_lot', { p_lot_id: lotId });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['referentiel', 'unlinked_modeles'] });
      qc.invalidateQueries({ queryKey: ['article_normalisation_historique'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['semi_fini_stock'] });
      toast('Normalisation annulée et textes d’origine restaurés ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const createOfficial = useMutation({
    mutationFn: async () => {
      const clean = newNom.trim();
      if (!clean) throw new Error('Indiquez le nom officiel (sans couleur ni taille)');
      const code =
        clean
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 24) + '-' + Math.random().toString(36).slice(2, 5).toUpperCase();
      const { error } = await supabase.from('articles_referentiel').insert({
        code,
        nom_officiel: clean,
        categorie: newCat,
        alias: newAlias.split(',').map((s) => s.trim()).filter(Boolean),
        created_by: profile?.id ?? null,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['articles_referentiel'] });
      setNewNom('');
      setNewAlias('');
      toast('Article officiel ajouté au référentiel ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const traiterDemande = useMutation({
    mutationFn: async ({ d, action }: { d: DemandeNouvelArticle; action: 'validee' | 'refusee' }) => {
      let createdArtId: string | null = null;
      if (action === 'validee') {
        const code =
          d.nom_propose
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 24) + '-' + Math.random().toString(36).slice(2, 5).toUpperCase();
        const { data: art, error: aErr } = await supabase
          .from('articles_referentiel')
          .insert({
            code,
            nom_officiel: d.nom_propose.trim(),
            categorie: d.categorie,
            created_by: profile?.id ?? null,
          })
          .select('id')
          .single();
        if (aErr) throw new Error(aErr.message);
        createdArtId = art.id;
      }
      const { error } = await supabase
        .from('demandes_nouvel_article')
        .update({
          statut: action,
          article_valide_id: createdArtId,
          traite_by: profile?.id ?? null,
          traite_at: new Date().toISOString(),
        })
        .eq('id', d.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['demandes_nouvel_article'] });
      qc.invalidateQueries({ queryKey: ['articles_referentiel'] });
      toast('Demande traitée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const filteredRef = useMemo(() => {
    const q = searchRef.trim().toLowerCase();
    if (!q) return referentiel;
    return referentiel.filter((a) =>
      `${a.nom_officiel} ${a.code} ${a.categorie} ${(a.alias ?? []).join(' ')}`.toLowerCase().includes(q),
    );
  }, [referentiel, searchRef]);

  const pendingDemandes = useMemo(
    () => demandes.filter((d) => d.statut === 'en_attente'),
    [demandes],
  );

  const histoByLot = useMemo(() => {
    const map = new Map<string, { lot_id: string; created_at: string; statut: 'active' | 'annulee'; items: typeof normHisto }>();
    for (const h of normHisto) {
      const cur = map.get(h.lot_id);
      if (cur) {
        cur.items.push(h);
        if (h.statut === 'active') cur.statut = 'active';
      } else {
        map.set(h.lot_id, { lot_id: h.lot_id, created_at: h.created_at, statut: h.statut, items: [h] });
      }
    }
    return [...map.values()];
  }, [normHisto]);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Référentiel Articles &amp; Arbitrage</PageTitle>

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'arbitrer', label: `🔍 À arbitrer (${unlinkedModeles.length})` },
          { v: 'demandes', label: `📩 Demandes (${pendingDemandes.length})` },
          { v: 'referentiel', label: `📚 Référentiel (${referentiel.length})` },
          { v: 'historique', label: `↩ Historique` },
        ]}
      />

      {/* ONGLET 1 : Lignes incertaines à arbitrer après visualisation de l'image */}
      {tab === 'arbitrer' && (
        <div className="flex flex-col gap-3">
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-950">
            Visualisez l&apos;image et la commande de chaque écriture non encore reliée, puis choisissez l&apos;article officiel correspondant.
            Les articles sur-mesure peuvent rester en <strong>Personnalisé</strong> (sans rattachement). Chaque arbitrage est <strong>annulable</strong>.
          </div>

          {loadingUnlinked ? (
            <Spinner />
          ) : unlinkedModeles.length === 0 ? (
            <Empty text="Toutes les lignes de commande sont reliées au référentiel officiel ✔" />
          ) : (
            unlinkedModeles.map((row) => {
              const chosen = pickedByModele[row.modele_id] ?? null;
              return (
                <Card key={row.modele_id} className="flex flex-col gap-3 p-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-extrabold text-ink">{row.modele_nom}</div>
                      <div className="mt-1 flex flex-wrap gap-2 text-xs text-gray-600">
                        {row.commandes.map((c) => (
                          <div key={c.commande_id} className="flex items-center gap-2 rounded-lg border border-gray-200 bg-surface px-2.5 py-1.5">
                            {c.image_url ? (
                              <button
                                type="button"
                                onClick={() => setZoomImg(c.image_url)}
                                className="shrink-0 overflow-hidden rounded border border-gray-300 hover:border-brand"
                                title="Agrandir l'image"
                              >
                                <img src={c.image_url} alt={row.modele_nom} className="h-14 w-14 object-cover" />
                              </button>
                            ) : (
                              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded bg-gray-100 text-[10px] text-gray-400">
                                Sans photo
                              </span>
                            )}
                            <div>
                              <div className="font-mono text-xs font-bold text-ink">{c.reference}</div>
                              <div className="text-[11px] font-semibold text-gray-700">{c.client_nom || 'Client'}</div>
                              <div className="text-[11px] font-bold text-brand">{c.quantite} pcs</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 border-t border-gray-100 pt-2.5 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <ArticlePicker
                        label="Choisir l'article officiel correspondant"
                        selectedId={chosen?.id ?? null}
                        selectedName={chosen?.nom_officiel}
                        categories={['catalogue', 'tep', 'valide']}
                        onSelect={(art) =>
                          setPickedByModele((prev) => ({ ...prev, [row.modele_id]: art }))
                        }
                      />
                    </div>
                    <Btn
                      type="button"
                      variant="green"
                      disabled={!chosen || arbitrer.isPending}
                      onClick={() =>
                        chosen && arbitrer.mutate({ modeleId: row.modele_id, articleId: chosen.id })
                      }
                      className="!min-h-[44px] shrink-0 px-4 text-xs font-bold"
                    >
                      ✔ Rattacher à cet article
                    </Btn>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* ONGLET 2 : Demandes de nouvel article */}
      {tab === 'demandes' && (
        <div className="flex flex-col gap-2.5">
          {loadingDemandes ? (
            <Spinner />
          ) : demandes.length === 0 ? (
            <Empty text="Aucune demande de nouvel article pour le moment." />
          ) : (
            demandes.map((d) => (
              <Card key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                <div>
                  <div className="font-bold text-ink">{d.nom_propose}</div>
                  <div className="text-[11px] text-gray-500">
                    Catégorie : <strong>{d.categorie}</strong> · Par {d.demandeur_nom || 'Équipe'} · {formatDateTime(d.created_at)}
                  </div>
                  {d.description && <div className="mt-0.5 italic text-gray-600">{d.description}</div>}
                </div>
                {d.statut === 'en_attente' ? (
                  <div className="flex gap-1.5">
                    <Btn
                      type="button"
                      variant="green"
                      disabled={traiterDemande.isPending}
                      onClick={() => traiterDemande.mutate({ d, action: 'validee' })}
                      className="!min-h-[36px] px-3 text-xs"
                    >
                      ✔ Valider &amp; créer
                    </Btn>
                    <Btn
                      type="button"
                      variant="ghost"
                      disabled={traiterDemande.isPending}
                      onClick={() => traiterDemande.mutate({ d, action: 'refusee' })}
                      className="!min-h-[36px] px-3 text-xs text-brand"
                    >
                      ✕ Refuser
                    </Btn>
                  </div>
                ) : (
                  <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-bold uppercase text-gray-600">
                    {d.statut === 'validee' ? 'Validée' : 'Refusée'}
                  </span>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* ONGLET 3 : Référentiel officiel */}
      {tab === 'referentiel' && (
        <div className="flex flex-col gap-3">
          <Card className="flex flex-col gap-2.5 border-2 border-brand/30 p-3.5 text-xs">
            <div className="font-serif text-sm font-bold text-ink">+ Ajouter un article officiel au référentiel</div>
            <div className="grid gap-2 sm:grid-cols-3">
              <Input
                value={newNom}
                onChange={(e) => setNewNom(e.target.value)}
                placeholder="Nom officiel (sans couleur ni taille)"
                className="!min-h-[40px] text-xs font-semibold"
              />
              <Select
                value={newCat}
                onChange={(e) => setNewCat(e.target.value as CategorieArticle)}
                className="!min-h-[40px] text-xs"
              >
                <option value="valide">Article validé</option>
                <option value="catalogue">Catalogue Tenue Pro</option>
                <option value="tep">TEP</option>
                <option value="composant">Composant semi-fini</option>
              </Select>
              <Input
                value={newAlias}
                onChange={(e) => setNewAlias(e.target.value)}
                placeholder="Variantes/alias séparés par virgule"
                className="!min-h-[40px] text-xs"
              />
            </div>
            <div className="flex justify-end">
              <Btn
                type="button"
                disabled={createOfficial.isPending || !newNom.trim()}
                onClick={() => createOfficial.mutate()}
                className="!min-h-[40px] px-4 text-xs font-bold"
              >
                ✔ Ajouter au référentiel
              </Btn>
            </div>
          </Card>

          <Input
            type="search"
            placeholder="Rechercher dans le référentiel (nom, alias, catégorie)…"
            value={searchRef}
            onChange={(e) => setSearchRef(e.target.value)}
            className="!min-h-[42px] text-xs"
          />

          {loadingRef ? (
            <Spinner />
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {filteredRef.map((a) => (
                <div key={a.id} className="flex items-center gap-2.5 rounded-xl border border-gray-200 bg-white p-2.5 text-xs">
                  {a.image_url ? (
                    <img src={a.image_url} alt="" className="h-10 w-10 shrink-0 rounded border object-cover" />
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-surface text-base">📦</span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold text-ink">{a.nom_officiel}</div>
                    <div className="text-[10px] uppercase text-gray-500">{a.categorie}</div>
                    {a.alias?.length > 0 && (
                      <div className="truncate text-[10px] text-gray-400">Alias : {a.alias.join(', ')}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ONGLET 4 : Historique & Annulation */}
      {tab === 'historique' && (
        <div className="flex flex-col gap-2.5">
          {histoByLot.length === 0 ? (
            <Empty text="Aucun historique de normalisation." />
          ) : (
            histoByLot.map((lot) => (
              <Card key={lot.lot_id} className="flex flex-col gap-2 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-ink">
                      Lot du {formatDateTime(lot.created_at)} ({lot.items.length} ligne{lot.items.length > 1 ? 's' : ''})
                    </span>
                    <span
                      className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        lot.statut === 'active' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {lot.statut === 'active' ? 'Actif' : 'Annulé'}
                    </span>
                  </div>
                  {lot.statut === 'active' && (
                    <button
                      type="button"
                      disabled={annulerLot.isPending}
                      onClick={() => {
                        if (confirm('Annuler ce lot et restaurer les textes d’origine ?')) {
                          annulerLot.mutate(lot.lot_id);
                        }
                      }}
                      className="min-h-[34px] rounded border border-red-300 bg-red-50 px-3 text-xs font-bold text-brand hover:bg-brand hover:text-white"
                    >
                      ↩ Annuler ce lot
                    </button>
                  )}
                </div>
                <div className="flex max-h-36 flex-col gap-0.5 overflow-y-auto text-[11px] text-gray-600">
                  {lot.items.slice(0, 15).map((it) => (
                    <div key={it.id}>
                      <span className="text-gray-400">[{it.table_cible}]</span>{' '}
                      <span className="line-through">{it.ancien_nom}</span> → <strong className="text-ink">{it.nouveau_nom}</strong>
                    </div>
                  ))}
                  {lot.items.length > 15 && <div className="text-gray-400">… et {lot.items.length - 15} autres lignes</div>}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Modale Zoom Image */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setZoomImg(null)}
        >
          <img
            src={zoomImg}
            alt="Aperçu commande"
            className="max-h-[85vh] max-w-[92vw] rounded-xl border-2 border-white object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
