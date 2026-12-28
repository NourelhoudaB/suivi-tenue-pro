import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS, SERVICE_ACHAT_LABELS, STATUT_ACHAT_LABELS } from '../lib/constants';
import { formatDateTime } from '../lib/format';
import { formatTnd } from '../lib/bonCommandeAchatPdf';
import type { AchatCatalogueItem, AppRole, DemandeAchat, ServiceAchat, StatutAchat, UrgenceAchat } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

export function roleToDefaultService(role?: AppRole | null): ServiceAchat {
  switch (role) {
    case 'traceur':
    case 'modeliste':
      return 'traceur';
    case 'matelassage':
      return 'matelassage';
    case 'coupe':
      return 'coupe';
    case 'magasin':
      return 'magasin';
    case 'responsable_broderie':
    case 'responsable_picage':
      return 'broderie';
    case 'responsable_impression':
    case 'responsable_machine_dtf':
    case 'agent_impression':
    case 'presse_1':
    case 'presse_2':
    case 'presse_3':
      return 'dtf_presses';
    case 'etiquetage':
    case 'semi_fini':
      return 'etiquetage';
    case 'chef_chaine_1':
    case 'chef_chaine_2':
    case 'responsable_rd_express':
    case 'rd':
      return 'chaine';
    case 'finition':
    case 'responsable_stock':
      return 'finition';
    default:
      return 'autre';
  }
}

const CATALOG_SERVICES: Exclude<ServiceAchat, 'autre'>[] = [
  'magasin',
  'traceur',
  'matelassage',
  'coupe',
  'broderie',
  'dtf_presses',
  'etiquetage',
  'chaine',
  'finition',
];

const STATUT_BADGE: Record<StatutAchat, string> = {
  demandee: 'border-amber-300 bg-amber-50 text-amber-900',
  acceptee: 'border-blue-300 bg-blue-50 text-blue-900',
  refusee: 'border-red-300 bg-red-50 text-brand',
  reportee: 'border-purple-300 bg-purple-50 text-purple-900',
  commandee: 'border-indigo-300 bg-indigo-50 text-indigo-900',
  recue: 'border-emerald-300 bg-emerald-50 text-emerald-900',
};

const URGENCE_BADGE: Record<UrgenceAchat, string> = {
  basse: 'bg-gray-100 text-gray-700',
  normale: 'bg-blue-100 text-blue-900',
  urgente: 'bg-brand text-white',
};

export default function DemandesAchat() {
  const { session, profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const canValidate = hasAnyRole(['admin', 'responsable', 'finance']);
  const canOrder = hasAnyRole(['admin', 'ordo', 'finance']);
  const canEditCatalog = hasAnyRole(['admin', 'finance']);
  // Seuls Admin / Responsable / Ordo / Finance peuvent choisir n'importe quel service ; chaque compte opérationnel a sa propre part.
  const canPickAnyService = hasAnyRole(['admin', 'responsable', 'ordo', 'finance']);

  const [tab, setTab] = useState<'demander' | 'suivi' | 'catalogue'>('demander');
  const [service, setService] = useState<ServiceAchat>(() => roleToDefaultService(profile?.role));

  useEffect(() => {
    if (!profile?.role) return;
    if (!canPickAnyService) {
      setService(roleToDefaultService(profile.role));
      setCheckedItems({});
    }
  }, [profile?.role, canPickAnyService]);
  const [checkedItems, setCheckedItems] = useState<Record<string, { qte: string; unite: string }>>({});
  const [autreActif, setAutreActif] = useState(false);
  const [autreArticle, setAutreArticle] = useState('');
  const [autreQte, setAutreQte] = useState('1');
  const [autreUnite, setAutreUnite] = useState('unité');
  const [urgence, setUrgence] = useState<UrgenceAchat>('normale');
  const [commentaire, setCommentaire] = useState('');

  // Filtres suivi
  const [statutFilter, setStatutFilter] = useState<'all' | StatutAchat>('all');
  const [serviceFilter, setServiceFilter] = useState<'all' | ServiceAchat>('all');
  const [search, setSearch] = useState('');
  const [refusId, setRefusId] = useState<string | null>(null);
  const [refusMotif, setRefusMotif] = useState('');

  // Admin catalogue
  const [catService, setCatService] = useState<Exclude<ServiceAchat, 'autre'>>('traceur');
  const [newCatArticle, setNewCatArticle] = useState('');

  const { data: catalogue = [], isLoading: loadingCat } = useQuery({
    queryKey: ['achat_catalogue_services'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('achat_catalogue_services')
        .select('*')
        .order('service')
        .order('ordre')
        .order('article');
      if (error) return [] as AchatCatalogueItem[];
      return (data ?? []) as AchatCatalogueItem[];
    },
  });

  const { data: demandes = [], isLoading: loadingDemandes } = useQuery({
    queryKey: ['demandes_achat'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demandes_achat')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data ?? []) as DemandeAchat[];
    },
  });

  const activeServiceArticles = useMemo(
    () => catalogue.filter((c) => c.service === service && c.actif),
    [catalogue, service],
  );

  function toggleItem(article: string) {
    setCheckedItems((prev) => {
      if (prev[article]) {
        const next = { ...prev };
        delete next[article];
        return next;
      }
      return { ...prev, [article]: { qte: '1', unite: 'unité' } };
    });
  }

  const submitDemandes = useMutation({
    mutationFn: async () => {
      const rows: Array<{
        service: ServiceAchat;
        article: string;
        est_autre: boolean;
        quantite: number;
        unite: string;
        urgence: UrgenceAchat;
        commentaire: string;
        demandeur_id: string | null;
        demandeur_nom: string;
        demandeur_role: string;
      }> = [];

      for (const [art, cfg] of Object.entries(checkedItems)) {
        const q = parseFloat(cfg.qte.replace(',', '.')) || 0;
        if (q <= 0) throw new Error(`Quantité invalide pour « ${art} »`);
        rows.push({
          service,
          article: art,
          est_autre: false,
          quantite: q,
          unite: cfg.unite.trim() || 'unité',
          urgence,
          commentaire: commentaire.trim(),
          demandeur_id: session?.user.id ?? null,
          demandeur_nom: profile?.full_name ?? '',
          demandeur_role: profile?.role ? ROLE_LABELS[profile.role] : '',
        });
      }

      if (autreActif && autreArticle.trim()) {
        const q = parseFloat(autreQte.replace(',', '.')) || 0;
        if (q <= 0) throw new Error('Quantité invalide pour le besoin libre « Autre »');
        rows.push({
          service,
          article: autreArticle.trim(),
          est_autre: true,
          quantite: q,
          unite: autreUnite.trim() || 'unité',
          urgence,
          commentaire: commentaire.trim(),
          demandeur_id: session?.user.id ?? null,
          demandeur_nom: profile?.full_name ?? '',
          demandeur_role: profile?.role ? ROLE_LABELS[profile.role] : '',
        });
      }

      if (rows.length === 0) {
        throw new Error('Cochez au moins un article ou saisissez un besoin dans « Autre »');
      }

      const { error } = await supabase.from('demandes_achat').insert(rows);
      if (error) throw error;

      // Notifier Finance, Responsable, Ordo et Admin
      try {
        await supabase.rpc('notifier_roles_app', {
          p_roles: ['finance', 'responsable', 'ordo', 'admin'],
          p_type: 'demande_achat',
          p_titre: `🛒 Nouvelle demande d'achat (${SERVICE_ACHAT_LABELS[service]})`,
          p_corps: `${profile?.full_name || 'Équipe'} : ${rows.map((r) => `${r.article} × ${r.quantite} ${r.unite}`).join(', ')}${urgence === 'urgente' ? ' [URGENT]' : ''}`,
          p_lien: '/finance',
        });
      } catch {
        // non bloquant
      }
      return rows.length;
    },
    onSuccess: (count) => {
      qc.invalidateQueries({ queryKey: ['demandes_achat'] });
      setCheckedItems({});
      setAutreActif(false);
      setAutreArticle('');
      setAutreQte('1');
      setCommentaire('');
      setTab('suivi');
      toast(`${count} demande(s) d'achat envoyée(s) ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateStatut = useMutation({
    mutationFn: async (opts: { id: string; statut: StatutAchat; motifRefus?: string }) => {
      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = { statut: opts.statut, updated_at: nowIso };
      if (opts.statut === 'acceptee' || opts.statut === 'refusee') {
        patch.decide_by = session?.user.id ?? null;
        patch.decide_at = nowIso;
        if (opts.statut === 'refusee') {
          if (!opts.motifRefus?.trim()) throw new Error('Le motif de refus est obligatoire');
          patch.motif_refus = opts.motifRefus.trim();
        }
      }
      if (opts.statut === 'commandee') {
        patch.commandee_by = session?.user.id ?? null;
        patch.commandee_at = nowIso;
      }
      if (opts.statut === 'recue') {
        patch.recue_by = session?.user.id ?? null;
        patch.recue_at = nowIso;
      }
      const { error } = await supabase.from('demandes_achat').update(patch).eq('id', opts.id);
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['demandes_achat'] });
      setRefusId(null);
      setRefusMotif('');
      toast(`Statut mis à jour : ${STATUT_ACHAT_LABELS[vars.statut]} ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const addCatalogItem = useMutation({
    mutationFn: async () => {
      const clean = newCatArticle.trim();
      if (!clean) throw new Error("Indiquez le nom de l'article");
      const { error } = await supabase.from('achat_catalogue_services').insert({
        service: catService,
        article: clean,
        ordre: 50,
        actif: true,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['achat_catalogue_services'] });
      setNewCatArticle('');
      toast('Article ajouté à la liste du service ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const toggleCatalogItem = useMutation({
    mutationFn: async (item: AchatCatalogueItem) => {
      const { error } = await supabase
        .from('achat_catalogue_services')
        .update({ actif: !item.actif, updated_at: new Date().toISOString() })
        .eq('id', item.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['achat_catalogue_services'] }),
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const filteredDemandes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return demandes.filter((d) => {
      if (statutFilter !== 'all' && d.statut !== statutFilter) return false;
      if (serviceFilter !== 'all' && d.service !== serviceFilter) return false;
      if (!q) return true;
      return (
        d.article.toLowerCase().includes(q) ||
        d.demandeur_nom.toLowerCase().includes(q) ||
        (d.commentaire || '').toLowerCase().includes(q) ||
        (d.bon_commande_ref || '').toLowerCase().includes(q) ||
        (SERVICE_ACHAT_LABELS[d.service] || '').toLowerCase().includes(q)
      );
    });
  }, [demandes, statutFilter, serviceFilter, search]);

  const counts = useMemo(() => {
    const c = { all: demandes.length, demandee: 0, acceptee: 0, reportee: 0, refusee: 0, commandee: 0, recue: 0 };
    for (const d of demandes) c[d.statut] += 1;
    return c;
  }, [demandes]);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Demandes d&apos;achat &amp; Consommables</PageTitle>

      {/* Onglets */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setTab('demander')}
          className={`min-h-[38px] rounded-lg border px-3.5 text-xs font-bold ${
            tab === 'demander' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
          }`}
        >
          🛒 Nouvelle demande
        </button>
        <button
          type="button"
          onClick={() => setTab('suivi')}
          className={`min-h-[38px] rounded-lg border px-3.5 text-xs font-bold ${
            tab === 'suivi' ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink'
          }`}
        >
          📋 Suivi des demandes ({counts.all})
          {counts.demandee > 0 && (
            <span className="ml-1.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-ink">
              {counts.demandee}
            </span>
          )}
        </button>
        {canEditCatalog && (
          <button
            type="button"
            onClick={() => setTab('catalogue')}
            className={`min-h-[38px] rounded-lg border px-3.5 text-xs font-bold ${
              tab === 'catalogue' ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink'
            }`}
          >
            ⚙ Listes par service (Admin)
          </button>
        )}
      </div>

      {/* ONGLET 1 : NOUVELLE DEMANDE */}
      {tab === 'demander' && (
        <Card className="flex flex-col gap-4 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-gray-700">Service demandeur</label>
              <Select
                value={service}
                disabled={!canPickAnyService}
                onChange={(e) => {
                  setService(e.target.value as ServiceAchat);
                  setCheckedItems({});
                }}
                className="w-full"
              >
                {Object.entries(SERVICE_ACHAT_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </Select>
              {!canPickAnyService && (
                <p className="mt-1 text-[11px] text-gray-500">
                  Pré-sélectionné automatiquement selon votre poste ({profile?.role ? ROLE_LABELS[profile.role] : ''}).
                </p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-gray-700">Niveau d&apos;urgence</label>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { v: 'basse', label: 'Basse' },
                  { v: 'normale', label: 'Normale' },
                  { v: 'urgente', label: '🔥 Urgente' },
                ] as const).map((u) => (
                  <button
                    key={u.v}
                    type="button"
                    onClick={() => setUrgence(u.v)}
                    className={`min-h-[40px] rounded-lg border text-xs font-bold transition-colors ${
                      urgence === u.v
                        ? u.v === 'urgente'
                          ? 'border-brand bg-brand text-white'
                          : 'border-ink bg-ink text-white'
                        : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
                    }`}
                  >
                    {u.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Liste des articles à cocher pour ce service */}
          {service !== 'autre' && (
            <div className="flex flex-col gap-2">
              <div className="text-xs font-bold text-ink">
                Articles du service « {SERVICE_ACHAT_LABELS[service]} » (cocher les besoins) :
              </div>
              {loadingCat ? (
                <Spinner />
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {activeServiceArticles.map((item) => {
                    const sel = checkedItems[item.article];
                    return (
                      <div
                        key={item.id}
                        className={`flex flex-col gap-2 rounded-lg border p-2.5 transition-colors ${
                          sel ? 'border-brand bg-red-50/40' : 'border-gray-200 bg-surface/40'
                        }`}
                      >
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-ink">
                          <input
                            type="checkbox"
                            checked={Boolean(sel)}
                            onChange={() => toggleItem(item.article)}
                            className="h-4 w-4 accent-brand"
                          />
                          <span>{item.article}</span>
                        </label>
                        {sel && (
                          <div className="grid grid-cols-2 gap-1.5 pl-6">
                            <Input
                              type="number"
                              min={0.1}
                              step="any"
                              value={sel.qte}
                              onChange={(e) =>
                                setCheckedItems((p) => ({
                                  ...p,
                                  [item.article]: { ...p[item.article], qte: e.target.value },
                                }))
                              }
                              placeholder="Qté"
                              className="!min-h-[34px] bg-white text-xs font-bold"
                            />
                            <Input
                              value={sel.unite}
                              onChange={(e) =>
                                setCheckedItems((p) => ({
                                  ...p,
                                  [item.article]: { ...p[item.article], unite: e.target.value },
                                }))
                              }
                              placeholder="Unité (rouleau, boîte…)"
                              className="!min-h-[34px] bg-white text-xs"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Option "Autre" libre */}
          <div className={`flex flex-col gap-2 rounded-lg border p-3 ${autreActif || service === 'autre' ? 'border-brand bg-red-50/30' : 'border-dashed border-gray-300 bg-surface/40'}`}>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-ink">
              <input
                type="checkbox"
                checked={autreActif || service === 'autre'}
                onChange={(e) => setAutreActif(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              <span>✏ Autre besoin (saisie libre — écrire un article non listé)</span>
            </label>
            {(autreActif || service === 'autre') && (
              <div className="grid gap-2 pl-6 sm:grid-cols-4">
                <Input
                  value={autreArticle}
                  onChange={(e) => {
                    setAutreArticle(e.target.value);
                    if (!autreActif) setAutreActif(true);
                  }}
                  placeholder="Écrivez l'article ou consommable souhaité…"
                  className="!min-h-[38px] bg-white text-xs sm:col-span-2"
                />
                <Input
                  type="number"
                  min={0.1}
                  step="any"
                  value={autreQte}
                  onChange={(e) => setAutreQte(e.target.value)}
                  placeholder="Quantité"
                  className="!min-h-[38px] bg-white text-xs font-bold"
                />
                <Input
                  value={autreUnite}
                  onChange={(e) => setAutreUnite(e.target.value)}
                  placeholder="Unité (pcs, kg, L…)"
                  className="!min-h-[38px] bg-white text-xs"
                />
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-gray-700">Commentaire / précision (optionnel)</label>
            <Input
              value={commentaire}
              onChange={(e) => setCommentaire(e.target.value)}
              placeholder="Ex: couleur fil, référence exacte, marque souhaitée, délai…"
              className="w-full text-xs"
            />
          </div>

          <div className="flex justify-end">
            <Btn
              type="button"
              disabled={submitDemandes.isPending}
              onClick={() => submitDemandes.mutate()}
              className="!min-h-[44px] w-full px-6 text-sm font-extrabold sm:w-auto"
            >
              {submitDemandes.isPending ? 'Envoi en cours…' : '📤 Envoyer la demande d’achat'}
            </Btn>
          </div>
        </Card>
      )}

      {/* ONGLET 2 : SUIVI DES DEMANDES */}
      {tab === 'suivi' && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-7">
            {([
              ['all', 'Toutes', counts.all],
              ['demandee', 'Demandées', counts.demandee],
              ['acceptee', 'Acceptées', counts.acceptee],
              ['reportee', 'Reportées', counts.reportee],
              ['commandee', 'Commandées', counts.commandee],
              ['recue', 'Reçues', counts.recue],
              ['refusee', 'Refusées', counts.refusee],
            ] as const).map(([k, lbl, cnt]) => (
              <button
                key={k}
                type="button"
                onClick={() => setStatutFilter(k)}
                className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors ${
                  statutFilter === k
                    ? 'border-ink bg-ink text-white'
                    : 'border-gray-200 bg-white text-ink hover:border-gray-400'
                }`}
              >
                <span className="text-base font-bold leading-none">{cnt}</span>
                <span className="mt-1 text-[11px] font-semibold">{lbl}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher article, demandeur, N° BC…"
              className="!min-h-[38px] min-w-[180px] flex-1 text-xs"
            />
            <Select
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value as 'all' | ServiceAchat)}
              className="!min-h-[38px] text-xs"
            >
              <option value="all">Tous les services</option>
              {Object.entries(SERVICE_ACHAT_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </Select>
          </div>

          {loadingDemandes ? (
            <Spinner />
          ) : filteredDemandes.length === 0 ? (
            <Empty text="Aucune demande d'achat trouvée." />
          ) : (
            <div className="flex flex-col gap-2.5">
              {filteredDemandes.map((d) => {
                const isOwn = d.demandeur_id === session?.user.id;
                return (
                  <Card key={d.id} className="flex flex-col gap-2 p-3.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                            {SERVICE_ACHAT_LABELS[d.service] ?? d.service}
                          </span>
                          <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${STATUT_BADGE[d.statut]}`}>
                            {STATUT_ACHAT_LABELS[d.statut]}
                          </span>
                          <span className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase ${URGENCE_BADGE[d.urgence]}`}>
                            {d.urgence === 'urgente' ? '🔥 Urgente' : d.urgence}
                          </span>
                          {d.est_autre && (
                            <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-bold text-purple-900">
                              Besoin libre
                            </span>
                          )}
                          {d.bon_commande_ref && (
                            <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-900">
                              🧾 {d.bon_commande_ref}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1 font-serif text-sm font-bold text-ink">
                          {d.article} — <span className="text-brand">{d.quantite} {d.unite}</span>
                          {d.quantite_initiale != null && d.quantite_initiale !== d.quantite && (
                            <span className="ml-1.5 font-sans text-[11px] font-semibold text-gray-500">
                              (demandé : {d.quantite_initiale} {d.unite} · ajusté par Finance)
                            </span>
                          )}
                        </h3>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-gray-500">
                          <span>Demandeur : <strong className="text-ink">{d.demandeur_nom || '—'}</strong></span>
                          <span>Le {formatDateTime(d.created_at)}</span>
                          {d.fournisseur && <span>Fournisseur : <strong className="text-ink">{d.fournisseur}</strong></span>}
                          {(d.montant_reel ?? d.montant_estime) != null && (
                            <span>Montant : <strong className="text-ink">{formatTnd(d.montant_reel ?? d.montant_estime)}</strong></span>
                          )}
                        </div>
                        {d.commentaire && <p className="mt-1 text-gray-700">💬 {d.commentaire}</p>}
                        {d.statut === 'reportee' && (
                          <p className="mt-1 rounded bg-purple-50 px-2 py-1 font-semibold text-purple-900">
                            ⏭ Reportée{d.date_report ? ` au ${d.date_report.split('-').reverse().join('/')}` : ''}
                            {d.motif_report ? ` — ${d.motif_report}` : ''}
                          </p>
                        )}
                        {d.motif_refus && (
                          <p className="mt-1 rounded bg-red-50 px-2 py-1 font-semibold text-brand">
                            Motif refus : {d.motif_refus}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Actions selon rôle et statut */}
                    <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2">
                      {d.statut === 'demandee' && canValidate && (
                        <>
                          <Btn
                            type="button"
                            variant="green"
                            disabled={updateStatut.isPending}
                            onClick={() => updateStatut.mutate({ id: d.id, statut: 'acceptee' })}
                            className="!min-h-[34px] text-xs"
                          >
                            ✔ Accepter
                          </Btn>
                          <Btn
                            type="button"
                            variant="ghost"
                            disabled={updateStatut.isPending}
                            onClick={() => {
                              setRefusId(refusId === d.id ? null : d.id);
                              setRefusMotif('');
                            }}
                            className="!min-h-[34px] border-red-300 text-xs text-brand"
                          >
                            ✕ Refuser
                          </Btn>
                        </>
                      )}
                      {d.statut === 'acceptee' && canOrder && (
                        <Btn
                          type="button"
                          variant="orange"
                          disabled={updateStatut.isPending}
                          onClick={() => updateStatut.mutate({ id: d.id, statut: 'commandee' })}
                          className="!min-h-[34px] text-xs"
                        >
                          📦 Marquer commandée
                        </Btn>
                      )}
                      {d.statut === 'commandee' && (isOwn || canOrder) && (
                        <Btn
                          type="button"
                          variant="green"
                          disabled={updateStatut.isPending}
                          onClick={() => updateStatut.mutate({ id: d.id, statut: 'recue' })}
                          className="!min-h-[34px] text-xs"
                        >
                          📥 Marquer reçue
                        </Btn>
                      )}
                    </div>

                    {refusId === d.id && (
                      <div className="flex flex-wrap items-center gap-2 rounded border border-red-200 bg-red-50/50 p-2">
                        <Input
                          value={refusMotif}
                          onChange={(e) => setRefusMotif(e.target.value)}
                          placeholder="Motif du refus (obligatoire)…"
                          className="!min-h-[34px] flex-1 bg-white text-xs"
                        />
                        <Btn
                          type="button"
                          disabled={!refusMotif.trim() || updateStatut.isPending}
                          onClick={() => updateStatut.mutate({ id: d.id, statut: 'refusee', motifRefus: refusMotif })}
                          className="!min-h-[34px] text-xs"
                        >
                          Confirmer refus
                        </Btn>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ONGLET 3 : ADMIN CATALOGUE SERVICES */}
      {tab === 'catalogue' && canEditCatalog && (
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={catService}
              onChange={(e) => setCatService(e.target.value as Exclude<ServiceAchat, 'autre'>)}
              className="!min-h-[38px] text-xs"
            >
              {CATALOG_SERVICES.map((s) => (
                <option key={s} value={s}>
                  {SERVICE_ACHAT_LABELS[s]}
                </option>
              ))}
            </Select>
            <Input
              value={newCatArticle}
              onChange={(e) => setNewCatArticle(e.target.value)}
              placeholder="Nouvel article pour ce service…"
              className="!min-h-[38px] flex-1 text-xs"
            />
            <Btn
              type="button"
              disabled={!newCatArticle.trim() || addCatalogItem.isPending}
              onClick={() => addCatalogItem.mutate()}
              className="!min-h-[38px] text-xs"
            >
              + Ajouter
            </Btn>
          </div>
          <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {catalogue
              .filter((c) => c.service === catService)
              .map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <span className={item.actif ? 'font-semibold text-ink' : 'text-gray-400 line-through'}>
                    {item.article}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleCatalogItem.mutate(item)}
                    className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                      item.actif
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    }`}
                  >
                    {item.actif ? 'Désactiver' : 'Réactiver'}
                  </button>
                </div>
              ))}
          </div>
        </Card>
      )}
    </div>
  );
}
