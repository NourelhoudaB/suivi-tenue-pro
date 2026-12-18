import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { hasBroderie, hasDTF } from '../lib/constants';
import { todayDateStr } from '../lib/planJour';
import { formatDate } from '../lib/format';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import ImagePicker, { type PickedImage } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

type TypeMarquage = 'DTF' | 'Broderie' | 'Broderie + DTF' | 'Sans marquage';

const TAILLES_RAPIDES = ['S', 'M', 'L', 'XL', '2XL', '3XL', 'T1', 'T2', 'T3', 'Standard'];
const EMPLACEMENTS = ['Cœur / Poitrine', 'Dos', 'Manche G', 'Manche D', 'Col', 'Poche'];
const LAST_COMMERCIAL_KEY = 'stp_last_commercial_nom';

interface OrderLineDraft {
  taille: string;
  couleur: string;
  quantite: number;
}

interface ArticleDraft {
  key: string;
  modeleNom: string;
  taille: string;
  couleur: string;
  qte: number;
  lines: OrderLineDraft[];
  marquage: TypeMarquage;
  produitFini: boolean;
  emplacements: string[];
  texteLogo: string;
  dimensionsLogo: string;
  notesPerso: string;
  images: PickedImage[];
}

function createEmptyArticle(): ArticleDraft {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    modeleNom: '',
    taille: 'M',
    couleur: 'Noir',
    qte: 5,
    lines: [],
    marquage: 'DTF',
    produitFini: false,
    emplacements: ['Cœur / Poitrine'],
    texteLogo: '',
    dimensionsLogo: '',
    notesPerso: '',
    images: [],
  };
}

function getArticleLines(a: ArticleDraft): OrderLineDraft[] {
  if (a.lines.length > 0) return a.lines;
  return [{ taille: a.taille.trim() || 'U', couleur: a.couleur.trim() || 'Standard', quantite: Math.max(1, a.qte) }];
}

function getArticleTotal(a: ArticleDraft): number {
  return a.lines.length > 0 ? a.lines.reduce((s, l) => s + l.quantite, 0) : Math.max(1, a.qte);
}

function buildArticleResume(a: ArticleDraft): string {
  return [
    a.marquage,
    a.marquage !== 'Sans marquage' && a.emplacements.length ? `Emplacement : ${a.emplacements.join(', ')}` : '',
    a.texteLogo.trim() ? `Texte/Logo : ${a.texteLogo.trim()}` : '',
    a.dimensionsLogo.trim() ? `Dim : ${a.dimensionsLogo.trim()}` : '',
    a.notesPerso.trim() ? a.notesPerso.trim() : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

interface CommandeRow {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  statut: string;
  notes: string | null;
  commercial_nom: string | null;
  created_at: string;
  clients?: { nom: string; telephone: string | null };
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    modeles?: { nom: string };
  }[];
}

export default function NouvelleCommande() {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'form' | 'liste'>('form');

  // 1. Client, Commercial & délai
  const [clientNom, setClientNom] = useState('');
  const [clientTel, setClientTel] = useState('');
  const [commercialNom, setCommercialNom] = useState(() => localStorage.getItem(LAST_COMMERCIAL_KEY) ?? '');
  const [dateLivraison, setDateLivraison] = useState('');
  const [noteUrgence, setNoteUrgence] = useState('');
  const [ofNumero, setOfNumero] = useState('');

  // 2. Articles multiples (chacun avec ses propres tailles/couleurs/personnalisation/photos)
  const [articles, setArticles] = useState<ArticleDraft[]>(() => [createEmptyArticle()]);

  // Filtres onglet Liste
  const [search, setSearch] = useState('');
  const [commercialFilter, setCommercialFilter] = useState<string>('all');

  const { data: clients = [] } = useQuery({
    queryKey: ['clients', 'list'],
    queryFn: async () => {
      const { data } = await supabase.from('clients').select('id, nom, telephone').order('nom');
      return (data ?? []) as { id: string; nom: string; telephone: string | null }[];
    },
  });

  const { data: orders = [], isLoading: loadingOrders } = useQuery({
    queryKey: ['commandes', 'personnalisees'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, statut, notes, commercial_nom, created_at, clients(nom, telephone), commande_lignes(id, taille, couleur, quantite, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as CommandeRow[];
    },
  });

  const commerciauxList = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) {
      const name = (o.commercial_nom ?? '').trim();
      if (name) set.add(name);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      const comm = (o.commercial_nom ?? '').trim();
      if (commercialFilter !== 'all' && comm.toLowerCase() !== commercialFilter.toLowerCase()) return false;
      if (!q) return true;
      const articlesTxt = (o.commande_lignes ?? []).map((l) => `${l.modeles?.nom ?? ''} ${l.taille} ${l.couleur}`).join(' ');
      return `${o.reference} ${o.clients?.nom ?? ''} ${comm} ${o.notes ?? ''} ${articlesTxt}`.toLowerCase().includes(q);
    });
  }, [orders, search, commercialFilter]);

  function updateArticle(idx: number, patch: Partial<ArticleDraft>) {
    setArticles((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  }

  function toggleArticleEmplacement(idx: number, emp: string) {
    setArticles((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        const exists = a.emplacements.includes(emp);
        return { ...a, emplacements: exists ? a.emplacements.filter((x) => x !== emp) : [...a.emplacements, emp] };
      }),
    );
  }

  function addArticleLine(idx: number) {
    setArticles((prev) =>
      prev.map((a, i) => {
        if (i !== idx || !a.taille.trim()) return a;
        return {
          ...a,
          lines: [...a.lines, { taille: a.taille.trim(), couleur: a.couleur.trim() || 'Standard', quantite: Math.max(1, a.qte) }],
        };
      }),
    );
  }

  function removeArticleLine(idx: number, lineIdx: number) {
    setArticles((prev) =>
      prev.map((a, i) => (i === idx ? { ...a, lines: a.lines.filter((_, li) => li !== lineIdx) } : a)),
    );
  }

  const submit = useMutation({
    mutationFn: async () => {
      if (!clientNom.trim()) throw new Error('Indiquez le nom du client');
      if (clientNom.trim().toLowerCase() === 'stock') throw new Error('« Stock » n\'est pas un client valide');
      if (!commercialNom.trim()) throw new Error('Indiquez le nom du commercial');
      if (articles.length === 0) throw new Error('Ajoutez au moins un article');
      for (let i = 0; i < articles.length; i++) {
        if (!articles[i].modeleNom.trim()) {
          throw new Error(`Indiquez le modèle / article pour l'article #${i + 1}`);
        }
      }

      const commName = commercialNom.trim();
      localStorage.setItem(LAST_COMMERCIAL_KEY, commName);

      // 1. Client (existant ou nouveau)
      let clientId = clients.find((c) => c.nom.toLowerCase() === clientNom.trim().toLowerCase())?.id;
      if (!clientId) {
        const { data: cIns, error: cErr } = await supabase
          .from('clients')
          .insert({ nom: clientNom.trim(), telephone: clientTel.trim() || null })
          .select('id')
          .single();
        if (cErr) throw cErr;
        clientId = cIns.id;
      } else if (clientTel.trim()) {
        await supabase.from('clients').update({ telephone: clientTel.trim() }).eq('id', clientId);
      }

      // 2. Résumé global de la commande (regroupant tous les articles et leurs détails)
      const orderNotesParts = articles.map((a) => {
        const r = buildArticleResume(a);
        return `${a.modeleNom.trim()}${r ? ` (${r})` : ''}`;
      });
      if (noteUrgence.trim()) orderNotesParts.push(`Urgence : ${noteUrgence.trim()}`);
      const orderNotes = orderNotesParts.join(' | ');

      const today = todayDateStr();
      const ref = `CMD-${today.replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;

      // 3. Créer la commande
      const { data: cmd, error: cmdErr } = await supabase
        .from('commandes')
        .insert({
          reference: ref,
          client_id: clientId,
          date_commande: today,
          date_livraison: dateLivraison || null,
          statut: 'a_faire',
          notes: orderNotes,
          commercial_nom: commName,
        })
        .select('id')
        .single();
      if (cmdErr) throw cmdErr;

      // 4. Pour chaque article : modèle + lignes commande + tâche production + détails + photos
      for (const a of articles) {
        const nomArticle = a.modeleNom.trim();
        const finalLines = getArticleLines(a);
        const code =
          nomArticle
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 24) || 'MOD';

        let modeleId: string;
        const { data: existingMod } = await supabase.from('modeles').select('id').eq('code', code).maybeSingle();
        if (existingMod?.id) {
          modeleId = existingMod.id;
        } else {
          const { data: mIns, error: mErr } = await supabase
            .from('modeles')
            .insert({ code, nom: nomArticle })
            .select('id')
            .single();
          if (mErr) throw mErr;
          modeleId = mIns.id;
        }

        const { error: lErr } = await supabase.from('commande_lignes').insert(
          finalLines.map((l) => ({
            commande_id: cmd.id,
            modele_id: modeleId,
            taille: l.taille,
            couleur: l.couleur,
            quantite: l.quantite,
          })),
        );
        if (lErr) throw lErr;

        const articleResume = [buildArticleResume(a), noteUrgence.trim() ? `Urgence : ${noteUrgence.trim()}` : '']
          .filter(Boolean)
          .join(' · ');
        const totalQte = finalLines.reduce((s, l) => s + l.quantite, 0);
        const couleurs = [...new Set(finalLines.map((l) => l.couleur))].join(' / ');

        // Déterminer les rôles initiaux selon le type de personnalisation & produit fini
        const targetRoles: ('modeliste' | 'responsable_picage' | 'responsable_impression')[] = [];
        if (!a.produitFini) targetRoles.push('modeliste');
        if (hasBroderie(a.marquage)) targetRoles.push('responsable_picage');
        if (hasDTF(a.marquage)) targetRoles.push('responsable_impression');
        if (targetRoles.length === 0) targetRoles.push('modeliste');

        for (const targetRole of targetRoles) {
          const { data: tache, error: tErr } = await supabase
            .from('taches_jour')
            .insert({
              date: today,
              role_cible: targetRole,
              commande_id: cmd.id,
              modele: nomArticle,
              titre: `${nomArticle} – ${clientNom.trim()}`,
              instructions: articleResume,
              priorite: noteUrgence.trim() ? 'haute' : 'normale',
              statut: 'a_faire',
              origine: 'manuelle',
              type_travail: 'fabrication',
            })
            .select('id')
            .single();
          if (tErr) throw tErr;

          if (tache?.id) {
            const { error: detErr } = await supabase.from('tache_details').insert({
              tache_id: tache.id,
              tissu_couleur: couleurs,
              tailles: finalLines.map((l) => ({ taille: `${l.taille} (${l.couleur})`, quantite: l.quantite })),
              quantite_prevue: totalQte,
              extras: {
                client_nom: clientNom.trim(),
                client_tel: clientTel.trim(),
                commercial_nom: commName,
                commande_ref: ref,
                ...(ofNumero.trim() ? { of_numero: ofNumero.trim() } : {}),
                type_marquage: a.marquage,
                produit_fini: a.produitFini ? '1' : '',
                broderie_provenance: a.produitFini ? 'stock' : 'etiquetage',
                emplacements: a.marquage !== 'Sans marquage' ? a.emplacements.join(', ') : '',
                texte_logo: a.texteLogo.trim(),
                dimensions_logo: a.dimensionsLogo.trim(),
                date_max: noteUrgence.trim() || (dateLivraison ? `Livraison ${dateLivraison.split('-').reverse().join('/')}` : ''),
                rque: a.notesPerso.trim(),
              },
            });
            if (detErr) throw detErr;

            if (a.images.length) {
              const { error: imgErr } = await supabase.from('task_images').insert(
                a.images.map((im) => ({
                  tache_id: tache.id,
                  commande_id: cmd.id,
                  source: im.source,
                  url: im.url,
                  titre: im.titre,
                  produit_url: im.produit_url ?? null,
                })),
              );
              if (imgErr) throw imgErr;
            }
          }
        }
      }

      return { ref, nbArticles: articles.length };
    },
    onSuccess: ({ ref, nbArticles }) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['a_expedier'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['clients'] });
      toast(`Commande ${ref} (${nbArticles} article${nbArticles > 1 ? 's' : ''}) enregistrée ✔`, 'ok');
      setClientNom('');
      setClientTel('');
      setDateLivraison('');
      setNoteUrgence('');
      setOfNumero('');
      setArticles([createEmptyArticle()]);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const totalCommandeQte = articles.reduce((s, a) => s + getArticleTotal(a), 0);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Commandes personnalisées</PageTitle>

      <div className="grid grid-cols-2 gap-1.5 rounded bg-surface p-1">
        <button
          type="button"
          onClick={() => setTab('form')}
          className={`min-h-[44px] rounded px-2 text-xs font-semibold transition-colors sm:text-sm ${
            tab === 'form' ? 'bg-brand text-white shadow-sm' : 'text-ink hover:bg-white'
          }`}
        >
          + Nouvelle commande
        </button>
        <button
          type="button"
          onClick={() => setTab('liste')}
          className={`min-h-[44px] rounded px-2 text-xs font-semibold transition-colors sm:text-sm ${
            tab === 'liste' ? 'bg-brand text-white shadow-sm' : 'text-ink hover:bg-white'
          }`}
        >
          Liste ({orders.length})
        </button>
      </div>

      {tab === 'form' ? (
        <div className="flex flex-col gap-5">
          {/* Étape 1 : Client, Commercial & Délais */}
          <Card className="flex flex-col gap-4 p-4">
            <div className="flex items-center gap-2 border-b border-gray-100 pb-2.5">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">1</span>
              <h2 className="font-serif text-sm font-bold text-ink">Client, Commercial & Délais</h2>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-gray-600">Nom du client *</label>
                <Input
                  list="clients-datalist"
                  placeholder="Ex: Hôtel Atlas…"
                  value={clientNom}
                  onChange={(e) => {
                    const val = e.target.value;
                    setClientNom(val);
                    const found = clients.find((c) => c.nom.toLowerCase() === val.trim().toLowerCase());
                    if (found?.telephone && !clientTel) setClientTel(found.telephone);
                  }}
                  className="w-full"
                />
                <datalist id="clients-datalist">
                  {clients.filter((c) => c.nom.trim().toLowerCase() !== 'stock').map((c) => <option key={c.id} value={c.nom} />)}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-gray-600">Téléphone client</label>
                <Input placeholder="Ex: 98 000 000" value={clientTel} onChange={(e) => setClientTel(e.target.value)} className="w-full" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-gray-600">Nom du commercial *</label>
                <Input
                  list="commerciaux-datalist"
                  placeholder="Commercial responsable"
                  value={commercialNom}
                  onChange={(e) => setCommercialNom(e.target.value)}
                  className="w-full"
                />
                <datalist id="commerciaux-datalist">
                  {commerciauxList.map((name) => <option key={name} value={name} />)}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-gray-600">Date de livraison prévue</label>
                <Input type="date" value={dateLivraison} onChange={(e) => setDateLivraison(e.target.value)} className="w-full" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-gray-600">Note délai / urgence</label>
                <Input placeholder="Ex: Date max 14 déc." value={noteUrgence} onChange={(e) => setNoteUrgence(e.target.value)} className="w-full" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-gray-600">N° OF Production (optionnel)</label>
                <Input placeholder="Ex: OF-2026-012" value={ofNumero} onChange={(e) => setOfNumero(e.target.value)} className="w-full" />
              </div>
            </div>
          </Card>

          {/* Étape 2 : Articles & Personnalisation */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">2</span>
                <h2 className="font-serif text-sm font-bold text-ink">
                  Articles de la commande ({articles.length})
                </h2>
              </div>
              <span className="text-xs font-semibold text-gray-500">Total : {totalCommandeQte} pcs</span>
            </div>

            {articles.map((art, idx) => {
              const artTotal = art.lines.reduce((s, l) => s + l.quantite, 0);
              return (
                <Card key={art.key} className="overflow-hidden border-l-4 border-brand p-0">
                  {/* En-tête de l'article */}
                  <div className="flex items-center justify-between gap-2 border-b border-gray-200 bg-surface px-4 py-2.5">
                    <div className="min-w-0 font-serif text-sm font-bold text-ink">
                      Article #{idx + 1}
                      {art.modeleNom.trim() ? <span className="font-sans font-normal text-gray-600"> · {art.modeleNom.trim()}</span> : ''}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-bold text-brand">
                        {getArticleTotal(art)} pcs
                      </span>
                      {articles.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setArticles((p) => p.filter((_, i) => i !== idx))}
                          className="rounded border border-red-200 bg-white px-2 py-0.5 text-xs font-semibold text-brand hover:bg-red-50"
                        >
                          Supprimer
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-4 p-4">
                    {/* A. Modèle & Quantités */}
                    <div className="flex flex-col gap-2.5">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-gray-600">Modèle / Article *</label>
                        <Input
                          placeholder="Ex: Hoodie, Veste, Polo…"
                          value={art.modeleNom}
                          onChange={(e) => updateArticle(idx, { modeleNom: e.target.value })}
                          className="w-full"
                        />
                      </div>

                      <div className="rounded border border-gray-200 bg-surface/70 p-3">
                        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                          Tailles, couleurs & quantités
                        </div>
                        <div className="mb-3 flex flex-wrap gap-1.5">
                          {TAILLES_RAPIDES.map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => updateArticle(idx, { taille: t })}
                              className={`min-h-[36px] min-w-[40px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                                art.taille === t ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white text-ink hover:border-brand'
                              }`}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[88px_1fr_auto_auto] sm:items-center">
                          <Input
                            value={art.taille}
                            onChange={(e) => updateArticle(idx, { taille: e.target.value })}
                            placeholder="Taille"
                            className="!min-h-[40px] w-full text-xs"
                          />
                          <Input
                            value={art.couleur}
                            onChange={(e) => updateArticle(idx, { couleur: e.target.value })}
                            placeholder="Couleur"
                            className="!min-h-[40px] w-full text-xs"
                          />
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateArticle(idx, { qte: Math.max(1, art.qte - 1) })}
                              className="h-10 w-10 rounded border border-gray-300 bg-white text-base font-bold text-ink hover:border-brand"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min={1}
                              value={art.qte}
                              onChange={(e) => updateArticle(idx, { qte: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                              className="h-10 w-14 rounded border border-gray-300 bg-white text-center text-sm font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            />
                            <button
                              type="button"
                              onClick={() => updateArticle(idx, { qte: art.qte + 1 })}
                              className="h-10 w-10 rounded border border-gray-300 bg-white text-base font-bold text-ink hover:border-brand"
                            >
                              +
                            </button>
                          </div>
                          <Btn type="button" variant="ghost" onClick={() => addArticleLine(idx)} className="!min-h-[40px] w-full text-xs sm:w-auto">
                            + Ligne
                          </Btn>
                        </div>

                        {art.lines.length > 0 && (
                          <div className="mt-2.5 flex flex-col gap-1 border-t border-gray-200 pt-2">
                            {art.lines.map((l, li) => (
                              <div key={li} className="flex items-center justify-between rounded border border-gray-100 bg-white px-2.5 py-1.5 text-xs">
                                <span>
                                  <strong>{l.quantite} × {l.taille}</strong> — {l.couleur}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => removeArticleLine(idx, li)}
                                  className="font-bold text-brand"
                                >
                                  ✕
                                </button>
                              </div>
                            ))}
                            <div className="pt-1 text-right text-xs font-bold text-ink">Sous-total : {artTotal} pièce(s)</div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* B. Personnalisation */}
                    <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                        Personnalisation & provenance
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 rounded bg-surface p-1 sm:grid-cols-4">
                        {(['DTF', 'Broderie', 'Broderie + DTF', 'Sans marquage'] as TypeMarquage[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => updateArticle(idx, { marquage: m })}
                            className={`min-h-[40px] rounded px-2 text-xs font-semibold transition-colors ${
                              art.marquage === m ? 'bg-brand text-white shadow-sm' : 'bg-white text-ink hover:bg-gray-50'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>

                      <label className="flex items-center gap-2 rounded border border-gray-200 bg-surface/60 px-3 py-2 text-xs font-semibold text-ink">
                        <input
                          type="checkbox"
                          checked={art.produitFini}
                          onChange={(e) => updateArticle(idx, { produitFini: e.target.checked })}
                          className="h-4 w-4 accent-red-600"
                        />
                        Produit fini depuis stock (ex: polo, veste — sans passage par coupe)
                      </label>

                      {art.marquage !== 'Sans marquage' && (
                        <>
                          <div>
                            <div className="mb-1 text-[11px] font-semibold text-gray-600">Emplacement(s)</div>
                            <div className="flex flex-wrap gap-1.5">
                              {EMPLACEMENTS.map((emp) => {
                                const active = art.emplacements.includes(emp);
                                return (
                                  <button
                                    key={emp}
                                    type="button"
                                    onClick={() => toggleArticleEmplacement(idx, emp)}
                                    className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                                      active ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink hover:border-ink'
                                    }`}
                                  >
                                    {active ? '✔ ' : ''}
                                    {emp}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid gap-2.5 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-gray-600">Texte / Nom du logo</label>
                              <Input
                                placeholder="Nom ou texte à personnaliser"
                                value={art.texteLogo}
                                onChange={(e) => updateArticle(idx, { texteLogo: e.target.value })}
                                className="w-full"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-gray-600">Dimensions / Couleurs fil</label>
                              <Input
                                placeholder="Ex: Dos 25cm, Or"
                                value={art.dimensionsLogo}
                                onChange={(e) => updateArticle(idx, { dimensionsLogo: e.target.value })}
                                className="w-full"
                              />
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    {/* C. Notes & Photos */}
                    <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-gray-600">Détails & remarques spécifiques</label>
                        <textarea
                          rows={2}
                          placeholder="Tissu spécial, coupe, finitions, emballage…"
                          value={art.notesPerso}
                          onChange={(e) => updateArticle(idx, { notesPerso: e.target.value })}
                          className="w-full rounded border border-gray-300 p-2.5 text-sm"
                        />
                      </div>

                      <ImagePicker
                        images={art.images}
                        onChange={(imgs) => updateArticle(idx, { images: imgs })}
                        onSelectProductTitle={(title) =>
                          updateArticle(idx, { modeleNom: art.modeleNom || title })
                        }
                      />
                    </div>
                  </div>
                </Card>
              );
            })}

            <Btn
              type="button"
              variant="ghost"
              onClick={() => setArticles((p) => [...p, createEmptyArticle()])}
              className="border-dashed border-brand text-brand"
              block
            >
              + Ajouter un autre article à cette commande
            </Btn>
          </div>

          {/* Étape 3 : Récapitulatif & Enregistrement */}
          <Card className="flex flex-col gap-3 border-2 border-gray-200 bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-xs font-bold text-white">3</span>
                <span className="font-semibold text-ink">
                  Récapitulatif : <strong>{articles.length}</strong> article{articles.length > 1 ? 's' : ''}
                  {clientNom.trim() ? ` · ${clientNom.trim()}` : ''}
                </span>
              </div>
              <span className="rounded-full bg-brand px-3 py-1 text-xs font-bold text-white">
                Total : {totalCommandeQte} pièce(s)
              </span>
            </div>
            <Btn disabled={submit.isPending} onClick={() => submit.mutate()} block>
              {submit.isPending ? 'Enregistrement…' : '✔ Enregistrer la commande personnalisée'}
            </Btn>
          </Card>
        </div>
      ) : (
        /* Onglet 2 : Liste organisée des commandes personnalisées */
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-3 p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                type="search"
                placeholder="Rechercher client, commercial, référence…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="!min-h-[42px] w-full flex-1 text-xs"
              />
              <div className="flex shrink-0 items-center justify-center gap-2 rounded bg-surface px-3 py-2 text-xs font-semibold text-ink">
                <span>{filteredOrders.length} cmd</span>
                <span className="text-gray-300">|</span>
                <span className="text-brand">
                  {filteredOrders.reduce((sum, o) => sum + (o.commande_lignes ?? []).reduce((s, l) => s + l.quantite, 0), 0)} pcs
                </span>
              </div>
            </div>

            {commerciauxList.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setCommercialFilter('all')}
                  className={`min-h-[34px] shrink-0 rounded-full border px-3 text-xs font-semibold ${
                    commercialFilter === 'all' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                  }`}
                >
                  Tous ({orders.length})
                </button>
                {commerciauxList.map((name) => {
                  const cnt = orders.filter((o) => (o.commercial_nom ?? '').trim().toLowerCase() === name.toLowerCase()).length;
                  const active = commercialFilter.toLowerCase() === name.toLowerCase();
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setCommercialFilter(name)}
                      className={`min-h-[34px] shrink-0 rounded-full border px-3 text-xs font-semibold ${
                        active ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                      }`}
                    >
                      👤 {name} ({cnt})
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {loadingOrders ? (
            <Spinner />
          ) : !filteredOrders.length ? (
            <Empty text="Aucune commande personnalisée enregistrée." />
          ) : (
            <div className="flex flex-col gap-3">
              {filteredOrders.map((c) => {
                const linesList = c.commande_lignes ?? [];
                const total = linesList.reduce((s, l) => s + l.quantite, 0);
                const byArticle = new Map<string, { taille: string; couleur: string; quantite: number }[]>();
                for (const l of linesList) {
                  const key = l.modeles?.nom ?? 'Article';
                  byArticle.set(key, [...(byArticle.get(key) ?? []), l]);
                }

                return (
                  <Card key={c.id} className="overflow-hidden p-0 text-xs">
                    {/* En-tête de commande */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-surface px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="font-serif text-sm font-bold text-ink">
                          {c.clients?.nom ?? 'Client'}
                        </div>
                        <div className="text-[11px] font-medium text-gray-500">
                          {c.reference} · 📅 {formatDate(c.date_commande)}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {c.date_livraison && (
                          <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            Livraison : {formatDate(c.date_livraison)}
                          </span>
                        )}
                        <span className="rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-white">
                          {total} pcs
                        </span>
                      </div>
                    </div>

                    {/* Corps de commande */}
                    <div className="flex flex-col gap-2.5 p-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-semibold text-white">
                          👤 {c.commercial_nom?.trim() || 'Commercial non précisé'}
                        </span>
                        {c.clients?.telephone && (
                          <span className="rounded border border-gray-200 bg-white px-2 py-0.5 text-[11px] text-gray-600">
                            📞 {c.clients.telephone}
                          </span>
                        )}
                      </div>

                      {byArticle.size > 0 && (
                        <div className="divide-y divide-gray-100 rounded border border-gray-200 bg-surface/50">
                          {[...byArticle.entries()].map(([artName, artLines]) => {
                            const subTotal = artLines.reduce((s, l) => s + l.quantite, 0);
                            return (
                              <div key={artName} className="flex flex-col gap-1.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                                <div className="font-bold text-ink">
                                  {artName}
                                  <span className="ml-1.5 font-normal text-gray-500">({subTotal} pcs)</span>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {artLines.map((l, i) => (
                                    <span key={i} className="rounded border border-gray-200 bg-white px-2 py-0.5 text-[11px]">
                                      <strong>{l.quantite}</strong> × {l.taille} ({l.couleur})
                                    </span>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {c.notes && (
                        <div className="flex flex-col gap-1 rounded border-l-2 border-gray-300 bg-gray-50 px-2.5 py-2 text-[11px] text-gray-600">
                          {c.notes.split(' | ').map((part, pi) => (
                            <div key={pi} className="leading-snug">{part}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
