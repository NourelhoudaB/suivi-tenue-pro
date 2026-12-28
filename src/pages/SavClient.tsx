import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { Btn, Empty, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

type SavMotif =
  | 'defaut_qualite'
  | 'erreur_taille'
  | 'erreur_logo'
  | 'manquant_livraison'
  | 'retard_livraison'
  | 'echange_retour'
  | 'autre';

type SavStatut = 'ouvert' | 'en_cours' | 'resolu' | 'cloture';

interface SavTicket {
  id: string;
  reference: string;
  commande_id: string | null;
  commande_ref: string;
  client_id: string | null;
  client_nom: string;
  client_telephone: string;
  motif: SavMotif;
  gravite: 'normale' | 'urgente';
  statut: SavStatut;
  description: string;
  decision: string;
  action_corrective: string;
  auteur_nom: string;
  traite_par_nom: string;
  created_at: string;
  updated_at: string;
  resolu_at: string | null;
}

interface CommandeOption {
  id: string;
  reference: string;
  client_id: string | null;
  clients?: { nom: string; telephone?: string | null } | null;
}

const MOTIF_LABELS: Record<SavMotif, string> = {
  defaut_qualite: 'Défaut qualité',
  erreur_taille: 'Erreur taille',
  erreur_logo: 'Erreur logo / impression',
  manquant_livraison: 'Manquant livraison',
  retard_livraison: 'Retard livraison',
  echange_retour: 'Échange / Retour client',
  autre: 'Autre',
};

const STATUT_LABELS: Record<SavStatut, string> = {
  ouvert: 'Ouvert',
  en_cours: 'En cours',
  resolu: 'Résolu',
  cloture: 'Clôturé',
};

const STATUT_BADGE: Record<SavStatut, string> = {
  ouvert: 'bg-amber-50 text-amber-800 border-amber-200',
  en_cours: 'bg-blue-50 text-blue-800 border-blue-200',
  resolu: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cloture: 'bg-gray-100 text-gray-600 border-gray-200',
};

function makeSavRef(): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rnd = String(Math.floor(100 + Math.random() * 900));
  return `SAV-${ymd}-${rnd}`;
}

export default function SavClient() {
  const { session, profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = useState<'actifs' | 'resolus' | 'tous'>('actifs');
  const [search, setSearch] = useState('');

  // Modale création ticket SAV
  const [showNew, setShowNew] = useState(false);
  const [fCmdId, setFCmdId] = useState('');
  const [fClientNom, setFClientNom] = useState('');
  const [fClientTel, setFClientTel] = useState('');
  const [fMotif, setFMotif] = useState<SavMotif>('defaut_qualite');
  const [fGravite, setFGravite] = useState<'normale' | 'urgente'>('normale');
  const [fDesc, setFDesc] = useState('');

  // Modale résolution ticket
  const [resolving, setResolving] = useState<SavTicket | null>(null);
  const [rDecision, setRDecision] = useState('');
  const [rAction, setRAction] = useState('');

  const { data: tickets = [], isLoading } = useQuery({
    queryKey: ['sav_client_tickets'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sav_client_tickets')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(400);
      if (error) throw error;
      return (data ?? []) as SavTicket[];
    },
  });

  const { data: commandes = [] } = useQuery({
    queryKey: ['sav_commandes_options'],
    enabled: showNew,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, client_id, clients(nom, telephone)')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return [] as CommandeOption[];
      return (data ?? []) as unknown as CommandeOption[];
    },
  });

  const stats = useMemo(() => {
    let ouverts = 0;
    let enCours = 0;
    let urgents = 0;
    let resolus = 0;
    for (const t of tickets) {
      if (t.statut === 'ouvert') ouverts += 1;
      if (t.statut === 'en_cours') enCours += 1;
      if ((t.statut === 'ouvert' || t.statut === 'en_cours') && t.gravite === 'urgente') urgents += 1;
      if (t.statut === 'resolu' || t.statut === 'cloture') resolus += 1;
    }
    return { ouverts, enCours, urgents, resolus };
  }, [tickets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (tab === 'actifs' && (t.statut === 'resolu' || t.statut === 'cloture')) return false;
      if (tab === 'resolus' && t.statut !== 'resolu' && t.statut !== 'cloture') return false;
      if (!q) return true;
      return `${t.reference} ${t.commande_ref} ${t.client_nom} ${t.client_telephone} ${MOTIF_LABELS[t.motif]} ${t.description} ${t.decision}`
        .toLowerCase()
        .includes(q);
    });
  }, [tickets, tab, search]);

  const createMut = useMutation({
    mutationFn: async () => {
      const clientNom = fClientNom.trim();
      const desc = fDesc.trim();
      if (!clientNom) throw new Error('Indiquez le nom du client.');
      if (!desc) throw new Error('Décrivez le problème signalé par le client.');
      const cmd = commandes.find((c) => c.id === fCmdId) ?? null;
      const ref = makeSavRef();

      const { error } = await supabase.from('sav_client_tickets').insert({
        reference: ref,
        commande_id: cmd?.id ?? null,
        commande_ref: cmd?.reference ?? '',
        client_id: cmd?.client_id ?? null,
        client_nom: clientNom,
        client_telephone: fClientTel.trim(),
        motif: fMotif,
        gravite: fGravite,
        statut: 'ouvert',
        description: desc,
        auteur_id: session?.user.id ?? null,
        auteur_nom: profile?.full_name ?? 'Équipe',
      });
      if (error) throw error;

      try {
        await supabase.rpc('notifier_roles_app', {
          p_roles: ['ordo', 'responsable', 'responsable_stock', 'finition'],
          p_type: 'sav_client',
          p_titre: `🎧 Nouveau ticket SAV (${ref}) — ${clientNom}`,
          p_corps: `${MOTIF_LABELS[fMotif]}${cmd?.reference ? ` · ${cmd.reference}` : ''} : ${desc.slice(0, 120)}`,
          p_lien: '/sav-client',
        });
      } catch { /* non bloquant */ }
    },
    onSuccess: () => {
      toast('Ticket SAV client créé ✔');
      setShowNew(false);
      setFCmdId('');
      setFClientNom('');
      setFClientTel('');
      setFMotif('defaut_qualite');
      setFGravite('normale');
      setFDesc('');
      qc.invalidateQueries({ queryKey: ['sav_client_tickets'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const updateStatutMut = useMutation({
    mutationFn: async (opts: { id: string; statut: SavStatut; decision?: string; action?: string }) => {
      const patch: Record<string, unknown> = {
        statut: opts.statut,
        traite_par_nom: profile?.full_name ?? 'Équipe',
        updated_at: new Date().toISOString(),
      };
      if (opts.decision !== undefined) patch.decision = opts.decision.trim();
      if (opts.action !== undefined) patch.action_corrective = opts.action.trim();
      if (opts.statut === 'resolu') patch.resolu_at = new Date().toISOString();
      const { error } = await supabase.from('sav_client_tickets').update(patch).eq('id', opts.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast('Statut SAV mis à jour ✔');
      setResolving(null);
      setRDecision('');
      setRAction('');
      qc.invalidateQueries({ queryKey: ['sav_client_tickets'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (isLoading) return <Spinner />;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-gray-200 pb-3">
        <div>
          <h1 className="font-serif text-xl font-bold text-ink">SAV Client &amp; Retours</h1>
          <p className="text-xs text-gray-500">
            Suivi des réclamations clients, retours, échanges et décisions (distinct des réclamations sous-traitants)
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew(true)}
          className="rounded-lg bg-brand px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-brand-dark"
        >
          + Nouveau ticket SAV
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2">
          <div className="text-[11px] text-amber-800">Ouverts</div>
          <div className="text-lg font-bold text-amber-900">{stats.ouverts}</div>
        </div>
        <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-3 py-2">
          <div className="text-[11px] text-blue-800">En cours</div>
          <div className="text-lg font-bold text-blue-900">{stats.enCours}</div>
        </div>
        <div className="rounded-lg border border-red-200 bg-red-50/50 px-3 py-2">
          <div className="text-[11px] text-brand">Urgents actifs</div>
          <div className="text-lg font-bold text-brand">{stats.urgents}</div>
        </div>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2">
          <div className="text-[11px] text-emerald-800">Résolus / Clôturés</div>
          <div className="text-lg font-bold text-emerald-900">{stats.resolus}</div>
        </div>
      </div>

      {/* Onglets + Recherche */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-gray-200 bg-surface p-0.5">
          {([
            ['actifs', `À traiter (${stats.ouverts + stats.enCours})`],
            ['resolus', `Résolus (${stats.resolus})`],
            ['tous', `Tous (${tickets.length})`],
          ] as const).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === k ? 'bg-white text-ink shadow-sm' : 'text-gray-600 hover:text-ink'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher SAV, client, CMD, motif…"
          className="min-w-[220px] flex-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-ink focus:border-brand focus:outline-none sm:max-w-xs"
        />
      </div>

      {/* Liste */}
      {filtered.length === 0 ? (
        <Empty text="Aucun ticket SAV dans cette catégorie." />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((t) => (
            <div key={t.id} className="rounded-xl border border-gray-200 bg-white p-3.5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                      {t.reference}
                    </span>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${STATUT_BADGE[t.statut]}`}>
                      {STATUT_LABELS[t.statut]}
                    </span>
                    {t.gravite === 'urgente' && (
                      <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-bold text-white">URGENT</span>
                    )}
                    <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-700">
                      {MOTIF_LABELS[t.motif]}
                    </span>
                    {t.commande_ref && (
                      <span className="font-mono text-[11px] font-semibold text-gray-600">{t.commande_ref}</span>
                    )}
                  </div>
                  <div className="mt-1 font-semibold text-ink">
                    {t.client_nom}
                    {t.client_telephone ? <span className="ml-2 font-normal text-gray-500">📞 {t.client_telephone}</span> : null}
                  </div>
                  <p className="mt-1 text-gray-700">{t.description}</p>
                  {t.decision && (
                    <div className="mt-1.5 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-900">
                      <strong>Décision :</strong> {t.decision}
                      {t.action_corrective ? ` · Action : ${t.action_corrective}` : ''}
                    </div>
                  )}
                  <div className="mt-1.5 text-[10px] text-gray-400">
                    Créé par {t.auteur_nom || '—'} le {formatDateTime(t.created_at)}
                    {t.traite_par_nom ? ` · Traité par ${t.traite_par_nom}` : ''}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {t.statut === 'ouvert' && (
                    <button
                      type="button"
                      onClick={() => updateStatutMut.mutate({ id: t.id, statut: 'en_cours' })}
                      className="rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1.5 text-[11px] font-bold text-blue-800 hover:bg-blue-100"
                    >
                      ▶ Prendre en charge
                    </button>
                  )}
                  {(t.statut === 'ouvert' || t.statut === 'en_cours') && (
                    <button
                      type="button"
                      onClick={() => {
                        setResolving(t);
                        setRDecision(t.decision || '');
                        setRAction(t.action_corrective || '');
                      }}
                      className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                    >
                      ✔ Résoudre
                    </button>
                  )}
                  {t.statut === 'resolu' && (
                    <button
                      type="button"
                      onClick={() => updateStatutMut.mutate({ id: t.id, statut: 'cloture' })}
                      className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-gray-700 hover:bg-gray-50"
                    >
                      Clôturer
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* MODALE NOUVEAU TICKET SAV */}
      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setShowNew(false)}>
          <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h2 className="font-serif text-base font-bold text-ink">Nouveau ticket SAV Client</h2>
              <button type="button" onClick={() => setShowNew(false)} className="rounded p-1 text-gray-400 hover:text-ink">✕</button>
            </div>
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                createMut.mutate();
              }}
              className="mt-4 flex flex-col gap-3"
            >
              <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                <span>Commande concernée (optionnel)</span>
                <select
                  value={fCmdId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setFCmdId(id);
                    const c = commandes.find((x) => x.id === id);
                    if (c?.clients?.nom) setFClientNom(c.clients.nom);
                    if (c?.clients?.telephone) setFClientTel(c.clients.telephone);
                  }}
                  className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs text-ink"
                >
                  <option value="">— Sans commande liée —</option>
                  {commandes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.reference} {c.clients?.nom ? `· ${c.clients.nom}` : ''}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Client *</span>
                  <input
                    type="text"
                    required
                    value={fClientNom}
                    onChange={(e) => setFClientNom(e.target.value)}
                    placeholder="Nom du client"
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Téléphone</span>
                  <input
                    type="text"
                    value={fClientTel}
                    onChange={(e) => setFClientTel(e.target.value)}
                    placeholder="8 chiffres"
                    className="rounded-lg border border-gray-300 px-2.5 py-2 text-xs text-ink"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Motif *</span>
                  <select
                    value={fMotif}
                    onChange={(e) => setFMotif(e.target.value as SavMotif)}
                    className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs text-ink"
                  >
                    {Object.entries(MOTIF_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>{lbl}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                  <span>Gravité</span>
                  <select
                    value={fGravite}
                    onChange={(e) => setFGravite(e.target.value as 'normale' | 'urgente')}
                    className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs text-ink"
                  >
                    <option value="normale">Normale</option>
                    <option value="urgente">🔥 Urgente</option>
                  </select>
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                <span>Description du retour / problème *</span>
                <textarea
                  required
                  rows={3}
                  value={fDesc}
                  onChange={(e) => setFDesc(e.target.value)}
                  placeholder="Décrivez précisément le retour du client (articles, quantités, défaut constaté…)"
                  className="rounded-lg border border-gray-300 px-3 py-2 text-xs text-ink"
                />
              </label>

              <div className="flex justify-end gap-2">
                <Btn type="button" variant="ghost" onClick={() => setShowNew(false)}>Annuler</Btn>
                <Btn type="submit" disabled={createMut.isPending}>
                  {createMut.isPending ? 'Création…' : 'Enregistrer le ticket SAV'}
                </Btn>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODALE RÉSOLUTION */}
      {resolving && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setResolving(null)}>
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-serif text-base font-bold text-ink">Résoudre {resolving.reference}</h2>
            <p className="mt-0.5 text-xs text-gray-500">{resolving.client_nom} · {MOTIF_LABELS[resolving.motif]}</p>
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (!rDecision.trim()) return toast('Indiquez la décision prise', 'err');
                updateStatutMut.mutate({ id: resolving.id, statut: 'resolu', decision: rDecision, action: rAction });
              }}
              className="mt-4 flex flex-col gap-3"
            >
              <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                <span>Décision / Solution apportée *</span>
                <textarea
                  required
                  rows={2}
                  value={rDecision}
                  onChange={(e) => setRDecision(e.target.value)}
                  placeholder="Ex : Échange de 3 pièces taille M livré le lendemain, retouche effectuée…"
                  className="rounded-lg border border-gray-300 px-3 py-2 text-xs text-ink"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
                <span>Action corrective interne (optionnel)</span>
                <input
                  type="text"
                  value={rAction}
                  onChange={(e) => setRAction(e.target.value)}
                  placeholder="Ex : Double contrôle taille avant emballage"
                  className="rounded-lg border border-gray-300 px-3 py-2 text-xs text-ink"
                />
              </label>
              <div className="flex justify-end gap-2">
                <Btn type="button" variant="ghost" onClick={() => setResolving(null)}>Annuler</Btn>
                <Btn type="submit" variant="green" disabled={updateStatutMut.isPending}>
                  {updateStatutMut.isPending ? 'Enregistrement…' : '✔ Marquer résolu'}
                </Btn>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
