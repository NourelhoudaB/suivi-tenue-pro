import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { computeCommandeDetailedProgress, computeCommandeProgress, useCommandeImages, type BranchStatus } from '../lib/planJour';
import { DESTINATION_LABELS, isRdOrExpress } from '../lib/constants';
import { formatDate } from '../lib/format';
import type { StatutLigne, TacheJour, TypeLigne } from '../lib/types';
import { Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ImageThumbs } from '../components/ImagePicker';
import { HighlightedNotesBlock, LastUpdateBadge } from '../components/CommandeNotesAndUpdate';
import { StockReceptionsPanel } from '../components/StockReceptionsPanel';

interface CommandeSuiviRow {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  statut: string;
  notes: string | null;
  commercial_nom: string | null;
  chaine_production: string | null;
  rd_express_travail_fait?: boolean;
  rd_express_finition?: boolean;
  last_update_at?: string | null;
  last_update_by?: string | null;
  last_update_role?: string | null;
  last_update_summary?: string | null;
  clients?: { nom: string } | null;
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    expedie: boolean;
    type_ligne?: TypeLigne;
    statut_ligne?: StatutLigne;
    qte_reservee?: number;
    qte_manquante?: number;
    modele_base_type?: string | null;
    rd_express_qte_faite?: number;
    rd_express_qte_finition?: number;
    modeles?: { nom: string } | null;
  }[];
}

const BRANCH_LABELS: Record<BranchStatus, string> = {
  absent: '—',
  a_faire: 'À faire',
  en_cours: 'En cours',
  termine: 'Terminé ✔',
  bloque: 'Bloqué ⚠',
};

const BRANCH_CLASSES: Record<BranchStatus, string> = {
  absent: 'bg-gray-100 text-gray-400 border-gray-200',
  a_faire: 'bg-gray-100 text-gray-700 border-gray-300',
  en_cours: 'bg-orange-100 text-orange-800 border-orange-300',
  termine: 'bg-green-100 text-green-800 border-green-400',
  bloque: 'bg-red-50 text-brand border-brand',
};

export function CommandesStatusTable({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { hasAnyRole } = useAuth();
  const canManageRdExpress = hasAnyRole(['ordo', 'responsable', 'responsable_rd_express']);
  const isStockRole = hasAnyRole(['responsable_stock', 'ordo']);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'en_cours' | 'livree'>('all');
  const [openRecCmdIds, setOpenRecCmdIds] = useState<Record<string, boolean>>({});

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'suivi'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, statut, notes, commercial_nom, chaine_production, rd_express_travail_fait, rd_express_finition, last_update_at, last_update_by, last_update_role, last_update_summary, clients(nom), commande_lignes(id, taille, couleur, quantite, expedie, type_ligne, statut_ligne, qte_reservee, qte_manquante, modele_base_type, rd_express_qte_faite, rd_express_qte_finition, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as CommandeSuiviRow[];
    },
  });

  const cmdIds = useMemo(() => commandes.map((c) => c.id), [commandes]);
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const { data: allTasks = [], isLoading: loadingTasks } = useQuery({
    queryKey: ['taches_jour', 'suivi_commandes'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, commande_id, role_cible, statut, modele, tache_details(extras)')
        .not('commande_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as unknown as Pick<TacheJour, 'id' | 'commande_id' | 'role_cible' | 'statut' | 'modele' | 'tache_details'>[];
    },
  });

  const tasksByCommande = useMemo(() => {
    const map = new Map<string, typeof allTasks>();
    for (const t of allTasks) {
      if (!t.commande_id) continue;
      const arr = map.get(t.commande_id) ?? [];
      arr.push(t);
      map.set(t.commande_id, arr);
    }
    return map;
  }, [allTasks]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return commandes
      .map((c) => {
        const tasks = tasksByCommande.get(c.id) ?? [];
        const progress = computeCommandeProgress(tasks, c.commande_lignes);
        const detailed = computeCommandeDetailedProgress(tasks, c.commande_lignes ?? [], c.chaine_production);
        const totalPcs = (c.commande_lignes ?? []).reduce((s, l) => s + l.quantite, 0);
        const expPcs = (c.commande_lignes ?? []).filter((l) => l.expedie).reduce((s, l) => s + l.quantite, 0);
        return { cmd: c, progress, detailed, totalPcs, expPcs };
      })
      .filter(({ cmd, progress, detailed }) => {
        if (statusFilter === 'livree' && !progress.livree) return false;
        if (statusFilter === 'en_cours' && progress.livree) return false;
        if (!q) return true;
        const hay = `${cmd.reference} ${cmd.clients?.nom ?? ''} ${cmd.commercial_nom ?? ''} ${progress.etapeCourante} ${detailed.resume} ${cmd.notes ?? ''}`.toLowerCase();
        return hay.includes(q);
      });
  }, [commandes, tasksByCommande, search, statusFilter]);

  if (loadingCmds || loadingTasks) return <Spinner />;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          placeholder="Rechercher référence, client, étape…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!min-h-[40px] flex-1 text-xs"
        />
        <div className="flex gap-1">
          {([
            ['all', `Toutes (${commandes.length})`],
            ['en_cours', 'En cours'],
            ['livree', 'Livrées'],
          ] as const).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              onClick={() => setStatusFilter(v)}
              className={`min-h-[38px] rounded border px-2.5 text-xs font-semibold ${
                statusFilter === v ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {!rows.length ? (
        <Empty text="Aucune commande à afficher." />
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map(({ cmd, progress, detailed, totalPcs, expPcs }) => {
            const cmdImgs = imagesByCmd?.[cmd.id] ?? [];
            const typeBadge =
              detailed.typeCommande === 'mixte'
                ? { label: 'Mixte', cls: 'bg-purple-100 text-purple-900' }
                : detailed.typeCommande === 'standard'
                  ? { label: 'Standard', cls: 'bg-blue-100 text-blue-900' }
                  : { label: 'Personnalisée', cls: 'bg-amber-100 text-amber-900' };

            const rdExpress = isRdOrExpress(cmd.chaine_production);
            const rawLines = cmd.commande_lignes ?? [];
            const rdTotal = rawLines.reduce((s, l) => s + l.quantite, 0);
            const rdFait = rawLines.reduce((s, l) => s + Number(l.rd_express_qte_faite ?? 0), 0);
            const rdFin = rawLines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
            const rdAllFin = rdTotal > 0 ? rdFin >= rdTotal : Boolean(cmd.rd_express_finition);
            const rdPartFin = !rdAllFin && rdFin > 0;

            return (
              <div
                key={cmd.id}
                className={`overflow-hidden rounded-lg border bg-white shadow-sm ${
                  detailed.bloqueesCount > 0
                    ? 'border-brand/50 border-l-4 border-l-brand'
                    : progress.livree
                      ? 'border-gray-200 border-l-4 border-l-green-600'
                      : 'border-gray-200 border-l-4 border-l-ink'
                }`}
              >
                {/* En-tête : Client, type, référence, statut global & livraison */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-gray-100 bg-surface/50 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base font-bold text-ink">{cmd.clients?.nom || '—'}</span>
                      <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${typeBadge.cls}`}>
                        {typeBadge.label}
                      </span>
                      {cmd.chaine_production && (
                        <span className="rounded bg-ink px-2 py-0.5 text-[10px] font-bold text-white">
                          {DESTINATION_LABELS[cmd.chaine_production] ?? cmd.chaine_production}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-gray-500">
                      <span className="font-mono text-[11px] font-medium text-gray-700">{cmd.reference}</span>
                      <span>· {totalPcs} pcs{expPcs > 0 ? ` (${expPcs} liv.)` : ''}</span>
                      {!compact && cmd.date_livraison && (
                        <span>· Livraison : <strong className="text-ink">{formatDate(cmd.date_livraison)}</strong></span>
                      )}
                    </div>
                  </div>

                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      progress.livree
                        ? 'border-green-500 bg-green-100 text-green-800'
                        : detailed.bloqueesCount > 0
                          ? 'border-brand bg-red-50 text-brand'
                          : 'border-blue-300 bg-blue-50 text-blue-900'
                    }`}
                  >
                    {detailed.resume}
                  </span>
                </div>

                {/* Corps : Notes, Mis à jour, Infos Chaîne / Perso / Photos + Liste des articles */}
                <div className="flex flex-col gap-3 px-4 py-3">
                  <LastUpdateBadge
                    at={cmd.last_update_at}
                    by={cmd.last_update_by}
                    role={cmd.last_update_role}
                    summary={cmd.last_update_summary}
                  />
                  <HighlightedNotesBlock commandeId={cmd.id} legacyNote={cmd.notes} allowAdd={!compact} />
                  {/* Bandeau métadonnées compact (Chaîne R&D/Express + Personnalisation + Photos) */}
                  {(rdExpress || progress.broderieStatut !== 'absent' || progress.dtfStatut !== 'absent' || cmdImgs.length > 0) && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {rdExpress && (
                          <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/60 px-2.5 py-1 text-[11px]">
                            <span className="font-semibold text-emerald-950">
                              Fait : <strong>{rdFait}/{rdTotal}</strong>
                            </span>
                            <span className="text-gray-300">·</span>
                            <span
                              className={`font-semibold ${
                                rdAllFin ? 'text-green-700' : rdPartFin ? 'text-blue-800' : 'text-gray-700'
                              }`}
                            >
                              Finition : <strong>{rdFin}/{rdTotal}</strong>
                            </span>
                            {canManageRdExpress && (
                              <Link
                                to="/etape/rd-express"
                                className="ml-1 rounded bg-white px-2 py-0.5 text-[11px] font-bold text-brand shadow-sm ring-1 ring-gray-200 hover:bg-brand hover:text-white"
                              >
                                Gérer →
                              </Link>
                            )}
                          </div>
                        )}

                        {progress.broderieStatut !== 'absent' && (
                          <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${BRANCH_CLASSES[progress.broderieStatut]}`}>
                            Broderie : {BRANCH_LABELS[progress.broderieStatut]}
                          </span>
                        )}
                        {progress.dtfStatut !== 'absent' && (
                          <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${BRANCH_CLASSES[progress.dtfStatut]}`}>
                            DTF : {BRANCH_LABELS[progress.dtfStatut]}
                          </span>
                        )}
                      </div>

                      {cmdImgs.length > 0 && (
                        <ImageThumbs
                          images={cmdImgs.map((im) => ({
                            source: im.source,
                            url: im.url,
                            titre: im.titre,
                            produit_url: im.produit_url,
                          }))}
                        />
                      )}
                    </div>
                  )}

                  {/* Liste des articles / lignes */}
                  {detailed.lignes.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {detailed.lignes.map((ln) => (
                        <div
                          key={ln.id}
                          className={`flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-xs ${
                            ln.bloquee
                              ? 'border-brand bg-red-50 font-semibold text-brand'
                              : ln.livree || ln.pret
                                ? 'border-green-200 bg-green-50/40 text-ink'
                                : 'border-gray-200 bg-surface/50 text-ink'
                          }`}
                        >
                          <span className="min-w-0 truncate">
                            {ln.bloquee ? '⚠ ' : ''}
                            <strong>{ln.quantite}×</strong> {ln.article}
                            <span className="text-gray-500"> · T. {ln.taille}{ln.couleur ? ` · ${ln.couleur}` : ''}</span>
                          </span>
                          <span className="shrink-0 font-semibold">{ln.etape}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {/* Suivi Responsable Stock : Reçu vs Production */}
                  {!compact && rawLines.length > 0 && (
                    <div>
                      {!isStockRole && !openRecCmdIds[cmd.id] ? (
                        <button
                          type="button"
                          onClick={() => setOpenRecCmdIds((p) => ({ ...p, [cmd.id]: true }))}
                          className="rounded border border-gray-200 bg-surface px-2.5 py-1 text-[11px] font-semibold text-gray-700 hover:border-brand hover:text-brand"
                        >
                          📦 Voir suivi Stock (Reçu vs Production)
                        </button>
                      ) : (
                        <StockReceptionsPanel commandeId={cmd.id} lignes={rawLines} />
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function SuiviCommandes() {
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Suivi des commandes</PageTitle>
      <Card className="p-3 text-xs text-gray-600">
        Vue en temps réel de l'état de chaque ligne et de l'état global de chaque commande, avec les branches de personnalisation (Broderie / DTF) et la destination choisie par le Manager.
      </Card>
      <CommandesStatusTable />
    </div>
  );
}
