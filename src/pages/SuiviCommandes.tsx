import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { computeCommandeDetailedProgress, computeCommandeProgress, useCommandeImages, type BranchStatus } from '../lib/planJour';
import { DESTINATION_LABELS, isRdOrExpress, ROLE_LABELS, STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS, STATUT_LIGNE_CLASSES, STATUT_LIGNE_LABELS } from '../lib/constants';
import { generateBonCommandePdf } from '../lib/bonCommandePdf';
import { formatDate, formatDateTime } from '../lib/format';
import type { StatutLigne, TacheJour, TypeLigne } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ImageThumbs } from '../components/ImagePicker';
import { HighlightedNotesBlock, LastUpdateBadge, recordLastUpdate } from '../components/CommandeNotesAndUpdate';
import { StockReceptionsPanel } from '../components/StockReceptionsPanel';
import { useToast } from '../components/Toast';

const TAILLES_EDIT_RAPIDES = ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'T1', 'T2', 'T3', 'Standard'];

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
  clients?: { nom: string; telephone?: string | null } | null;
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
    reservation_id?: string | null;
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

interface ParsedNoteArticle {
  nom: string;
  marquage?: string;
  emplacement?: string;
  logo?: string;
  dim?: string;
  autres: string[];
}

function parseOrderNotesSuivi(notes: string | null): { urgence: string | null; items: ParsedNoteArticle[] } {
  if (!notes) return { urgence: null, items: [] };
  let urgence: string | null = null;
  const items: ParsedNoteArticle[] = [];
  for (const rawPart of notes.split(' | ').map((s) => s.trim()).filter(Boolean)) {
    if (/^urgence\s*:/i.test(rawPart)) {
      urgence = rawPart.replace(/^urgence\s*:\s*/i, '').trim();
      continue;
    }
    const m = rawPart.match(/^(.+?)\s*\((.+)\)$/);
    const nom = m ? m[1].trim() : rawPart;
    const body = m ? m[2].trim() : '';
    const item: ParsedNoteArticle = { nom, autres: [] };
    if (body) {
      for (const seg of body.split(' · ').map((s) => s.trim()).filter(Boolean)) {
        if (/^(dtf|broderie|impression|sans marquage)/i.test(seg) && !item.marquage) {
          item.marquage = seg;
        } else if (/^emplacement\s*:/i.test(seg)) {
          item.emplacement = seg.replace(/^emplacement\s*:\s*/i, '').trim();
        } else if (/^texte\/logo\s*:/i.test(seg)) {
          item.logo = seg.replace(/^texte\/logo\s*:/i, '').trim();
        } else if (/^dim\s*:/i.test(seg)) {
          item.dim = seg.replace(/^dim\s*:/i, '').trim();
        } else {
          item.autres.push(seg);
        }
      }
    }
    items.push(item);
  }
  return { urgence, items };
}

export function CommandesStatusTable({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { hasAnyRole, hasRole } = useAuth();
  const canManageRdExpress = hasAnyRole(['ordo', 'responsable', 'responsable_rd_express']);
  const isCommercial = hasRole('commercial');
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'en_cours' | 'livree'>('all');
  const [editingCmdId, setEditingCmdId] = useState<string | null>(null);
  const [editDateLivraison, setEditDateLivraison] = useState('');
  const [editCommercialNom, setEditCommercialNom] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editLines, setEditLines] = useState<{ id: string; article: string; taille: string; couleur: string; quantite: number }[]>([]);
  const [openHistoryCmdId, setOpenHistoryCmdId] = useState<string | null>(null);

  const { data: cmdHistory = [], isLoading: loadingHistory } = useQuery({
    queryKey: ['commande_historique', openHistoryCmdId],
    enabled: !!openHistoryCmdId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('historique')
        .select('id, action, champ, ancienne_valeur, nouvelle_valeur, created_at, auteur:profiles!historique_user_id_fkey(full_name)')
        .eq('entite', 'commande')
        .eq('entite_id', openHistoryCmdId!)
        .order('created_at', { ascending: false })
        .limit(40);
      if (error) return [];
      return (data ?? []) as unknown as {
        id: string;
        action: string;
        champ: string | null;
        ancienne_valeur: string | null;
        nouvelle_valeur: string | null;
        created_at: string;
        auteur?: { full_name: string } | null;
      }[];
    },
  });

  function startEditCmd(cmd: CommandeSuiviRow) {
    setEditingCmdId(cmd.id);
    setEditDateLivraison(cmd.date_livraison ?? '');
    setEditCommercialNom(cmd.commercial_nom ?? '');
    setEditNotes(cmd.notes ?? '');
    setEditLines(
      (cmd.commande_lignes ?? []).map((l) => ({
        id: l.id,
        article: l.modeles?.nom ?? 'Article',
        taille: l.taille,
        couleur: l.couleur,
        quantite: l.quantite,
      })),
    );
  }

  const saveCmdEdit = useMutation({
    mutationFn: async (cmd: CommandeSuiviRow) => {
      const { error: cmdErr } = await supabase
        .from('commandes')
        .update({
          date_livraison: editDateLivraison || null,
          commercial_nom: editCommercialNom.trim() || null,
          notes: editNotes.trim() || null,
        })
        .eq('id', cmd.id);
      if (cmdErr) throw cmdErr;

      const origById = new Map((cmd.commande_lignes ?? []).map((l) => [l.id, l]));
      for (const el of editLines) {
        const orig = origById.get(el.id);
        const cleanQte = Math.max(1, Math.floor(Number(el.quantite) || 1));
        const cleanTaille = el.taille.trim() || 'U';
        const cleanCouleur = el.couleur.trim() || 'Standard';
        if (!orig || orig.taille !== cleanTaille || orig.couleur !== cleanCouleur || orig.quantite !== cleanQte) {
          const { error: lErr } = await supabase
            .from('commande_lignes')
            .update({ taille: cleanTaille, couleur: cleanCouleur, quantite: cleanQte })
            .eq('id', el.id);
          if (lErr) throw lErr;
        }
      }
      await recordLastUpdate(cmd.id, null, `Commercial : commande ${cmd.reference} modifiée`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['commande_historique'] });
      setEditingCmdId(null);
      toast('Commande modifiée et enregistrée dans l’historique ✔', 'ok');
    },
    onError: (e: Error) => {
      toast(
        e.message.includes('row-level security') || e.message.includes('policy')
          ? 'Modification bloquée : cette commande est déjà dispatchée ou démarrée.'
          : e.message,
        'err',
      );
    },
  });

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'suivi'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, statut, notes, commercial_nom, chaine_production, rd_express_travail_fait, rd_express_finition, last_update_at, last_update_by, last_update_role, last_update_summary, clients(nom, telephone), commande_lignes(id, taille, couleur, quantite, expedie, type_ligne, statut_ligne, qte_reservee, qte_manquante, reservation_id, modele_base_type, rd_express_qte_faite, rd_express_qte_finition, modeles(nom))')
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
        .select('id, commande_id, role_cible, assigne_a, statut, started_at, modele, last_update_at, last_update_by, last_update_role, last_update_summary, updated_at, tache_details(extras)')
        .not('commande_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as unknown as Pick<TacheJour, 'id' | 'commande_id' | 'role_cible' | 'assigne_a' | 'statut' | 'started_at' | 'modele' | 'last_update_at' | 'last_update_by' | 'last_update_role' | 'last_update_summary' | 'updated_at' | 'tache_details'>[];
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
          placeholder="Rechercher par N° commande (ex: CMD-…), client, commercial, étape…"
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
            const cmdTasksList = tasksByCommande.get(cmd.id) ?? [];
            const isPendingDispatch =
              !cmd.chaine_production &&
              cmd.statut === 'a_faire' &&
              !cmdTasksList.some((t) => t.assigne_a != null || t.statut !== 'a_faire' || t.started_at != null);
            const isTrulyPendingOrdo =
              !cmd.chaine_production &&
              cmd.statut === 'a_faire' &&
              cmdTasksList.length === 0;
            const latestTaskUpd = [...cmdTasksList]
              .filter((t) => t.last_update_at || t.updated_at)
              .sort((a, b) => (b.last_update_at || b.updated_at).localeCompare(a.last_update_at || a.updated_at))[0];
            const useTaskUpd = Boolean(
              latestTaskUpd &&
              (!cmd.last_update_at || (latestTaskUpd.last_update_at || latestTaskUpd.updated_at) > cmd.last_update_at),
            );
            const effectiveUpdAt = useTaskUpd ? (latestTaskUpd!.last_update_at || latestTaskUpd!.updated_at) : cmd.last_update_at;
            const effectiveUpdBy = useTaskUpd ? latestTaskUpd!.last_update_by : cmd.last_update_by;
            const effectiveUpdRole = useTaskUpd ? latestTaskUpd!.last_update_role : cmd.last_update_role;
            const effectiveUpdSummary = useTaskUpd ? latestTaskUpd!.last_update_summary : cmd.last_update_summary;
            const rawLines = cmd.commande_lignes ?? [];
            const anyLineStarted = rawLines.some(
              (l) => l.expedie || (l.statut_ligne != null && ['reserve', 'disponible', 'livre'].includes(l.statut_ligne)),
            );
            const commercialCanEdit = isCommercial && isPendingDispatch && !anyLineStarted;
            const commercialLockReason = cmd.chaine_production || cmdTasksList.some((t) => t.assigne_a != null)
              ? 'Commande déjà dispatchée'
              : 'Étape déjà démarrée';
            const isEditingThis = editingCmdId === cmd.id;
            const isHistoryOpen = openHistoryCmdId === cmd.id;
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
                {/* En-tête sombre lisible (identique à la vue Commercial) */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-ink px-4 py-3 text-white">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-lg font-bold capitalize leading-tight">
                        {cmd.clients?.nom || 'Client'}
                      </span>
                      <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${typeBadge.cls}`}>
                        {typeBadge.label}
                      </span>
                      {cmd.chaine_production && (
                        <span className="rounded bg-white/15 px-2 py-0.5 text-[11px] font-bold text-white ring-1 ring-white/25">
                          {DESTINATION_LABELS[cmd.chaine_production] ?? cmd.chaine_production}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-gray-300">
                      Référence : <span className="font-semibold text-white">{cmd.reference}</span>
                      {expPcs > 0 ? <span className="ml-2 text-green-300">({expPcs}/{totalPcs} liv.)</span> : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap shrink-0 items-center gap-2">
                    {parseOrderNotesSuivi(cmd.notes).urgence && (
                      <span className="rounded bg-amber-400 px-2.5 py-1 text-xs font-bold text-ink">
                        ⚡ {parseOrderNotesSuivi(cmd.notes).urgence}
                      </span>
                    )}
                    <span className="rounded-full bg-brand px-3 py-1 text-xs font-bold text-white">
                      {totalPcs} pcs
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        progress.livree
                          ? 'border-green-400 bg-green-100 text-green-900'
                          : detailed.bloqueesCount > 0
                            ? 'border-red-300 bg-red-50 text-brand'
                            : isTrulyPendingOrdo
                              ? 'border-gray-300 bg-gray-100 text-gray-700'
                              : 'border-blue-300 bg-blue-50 text-blue-900'
                      }`}
                    >
                      {isTrulyPendingOrdo ? '⏳ En attente Ordo' : detailed.resume}
                    </span>
                    {commercialCanEdit && (
                      <button
                        type="button"
                        onClick={() => (isEditingThis ? setEditingCmdId(null) : startEditCmd(cmd))}
                        className="rounded border border-white/40 bg-white px-2.5 py-1 text-xs font-bold text-ink hover:bg-amber-100"
                      >
                        {isEditingThis ? '✕ Fermer' : '✎ Modifier'}
                      </button>
                    )}
                    {!compact && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void generateBonCommandePdf({
                              reference: cmd.reference,
                              client: cmd.clients?.nom || 'Client',
                              telephone: cmd.clients?.telephone,
                              commercial: cmd.commercial_nom,
                              dateCommande: cmd.date_commande,
                              dateLivraison: cmd.date_livraison,
                              notes: cmd.notes,
                              rows: rawLines.map((l) => ({
                                article: l.modeles?.nom ?? 'Article',
                                taille: l.taille,
                                couleur: l.couleur,
                                quantite: l.quantite,
                                type_ligne: l.type_ligne,
                              })),
                            }).then(() => toast(`Bon de commande BC-${cmd.reference}.pdf téléchargé ✔`, 'ok'))
                          }
                          className="rounded border border-white/30 bg-white px-2.5 py-1 text-xs font-semibold text-ink hover:bg-gray-100"
                        >
                          Bon de commande
                        </button>
                        <button
                          type="button"
                          onClick={() => setOpenHistoryCmdId(isHistoryOpen ? null : cmd.id)}
                          className="rounded border border-white/25 bg-white/10 px-2 py-1 text-xs font-semibold text-white hover:bg-white/20"
                        >
                          📜 Historique
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isCommercial && !commercialCanEdit && (
                  <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-900">
                    🔒 Lecture seule — modification impossible : {commercialLockReason}.
                  </div>
                )}

                {commercialCanEdit && isEditingThis && (
                  <div className="border-b border-brand/30 bg-brand/5 p-4">
                    <div className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">
                      Modifier la commande {cmd.reference}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Commercial</label>
                        <Input value={editCommercialNom} onChange={(e) => setEditCommercialNom(e.target.value)} className="!min-h-[38px] w-full text-sm" />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Livraison prévue</label>
                        <Input type="date" value={editDateLivraison} onChange={(e) => setEditDateLivraison(e.target.value)} className="!min-h-[38px] w-full text-sm" />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Notes &amp; détails</label>
                        <textarea
                          rows={2}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          className="w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm text-ink"
                        />
                      </div>
                    </div>
                    {editLines.length > 0 && (
                      <div className="mt-3 flex flex-col gap-2">
                        <div className="text-xs font-semibold text-gray-700">Lignes articles (taille, couleur, quantité)</div>
                        <datalist id="suivi-edit-tailles-datalist">
                          {TAILLES_EDIT_RAPIDES.map((t) => <option key={t} value={t} />)}
                        </datalist>
                        {editLines.map((el, li) => (
                          <div key={el.id} className="grid grid-cols-1 gap-2 rounded border border-gray-200 bg-white p-2 sm:grid-cols-12 sm:items-center">
                            <div className="text-xs font-bold capitalize text-ink sm:col-span-4">{el.article}</div>
                            <div className="sm:col-span-3">
                              <Input
                                list="suivi-edit-tailles-datalist"
                                value={el.taille}
                                onChange={(e) => setEditLines((prev) => prev.map((x, idx) => (idx === li ? { ...x, taille: e.target.value } : x)))}
                                placeholder="Taille"
                                className="!min-h-[34px] w-full text-xs"
                              />
                            </div>
                            <div className="sm:col-span-3">
                              <Input
                                value={el.couleur}
                                onChange={(e) => setEditLines((prev) => prev.map((x, idx) => (idx === li ? { ...x, couleur: e.target.value } : x)))}
                                placeholder="Couleur"
                                className="!min-h-[34px] w-full text-xs"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <Input
                                type="number"
                                min={1}
                                value={el.quantite}
                                onChange={(e) => setEditLines((prev) => prev.map((x, idx) => (idx === li ? { ...x, quantite: Number(e.target.value) } : x)))}
                                className="!min-h-[34px] w-full text-xs"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      <Btn variant="ghost" onClick={() => setEditingCmdId(null)}>Annuler</Btn>
                      <Btn disabled={saveCmdEdit.isPending} onClick={() => saveCmdEdit.mutate(cmd)}>
                        {saveCmdEdit.isPending ? 'Enregistrement...' : '✓ Enregistrer les modifications'}
                      </Btn>
                    </div>
                  </div>
                )}

                {!compact && isHistoryOpen && (
                  <div className="border-b border-gray-200 bg-slate-50 px-4 py-3">
                    <div className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">
                      Historique des modifications
                    </div>
                    {loadingHistory ? (
                      <div className="text-xs text-gray-500">Chargement…</div>
                    ) : !cmdHistory.length ? (
                      <div className="text-xs text-gray-500">Aucune modification enregistrée pour cette commande.</div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {cmdHistory.map((h) => (
                          <div key={h.id} className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700">
                            <span className="font-semibold text-ink">{h.auteur?.full_name ?? 'Utilisateur'}</span>
                            {' · '}
                            <span className="text-slate-500">{formatDateTime(h.created_at)}</span>
                            {h.champ && (
                              <>
                                {' · '}
                                <span className="font-semibold text-brand">{h.champ}</span>
                              </>
                            )}
                            {(h.ancienne_valeur || h.nouvelle_valeur) && (
                              <div className="mt-0.5 text-[11px] text-slate-600">
                                <span className="text-red-700 line-through">{h.ancienne_valeur || '—'}</span>
                                {' → '}
                                <span className="font-semibold text-green-800">{h.nouvelle_valeur || '—'}</span>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Grille d'informations clés (Commercial, Téléphone, Date commande, Livraison prévue) */}
                {!compact && (
                  <div className="grid grid-cols-2 gap-3 border-b border-gray-200 bg-surface px-4 py-2.5 sm:grid-cols-4">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Commercial</div>
                      <div className="mt-0.5 text-xs font-bold capitalize text-ink">{cmd.commercial_nom?.trim() || 'Non précisé'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Téléphone</div>
                      <div className="mt-0.5 text-xs font-semibold text-ink">{cmd.clients?.telephone || '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Date commande</div>
                      <div className="mt-0.5 text-xs font-semibold text-ink">{formatDate(cmd.date_commande)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Livraison prévue</div>
                      <div className={`mt-0.5 text-xs font-bold ${cmd.date_livraison ? 'text-amber-800' : 'text-gray-400'}`}>
                        {cmd.date_livraison ? formatDate(cmd.date_livraison) : 'Non définie'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Corps : Notes, Mis à jour, Infos Chaîne / Perso / Photos + Liste des articles */}
                <div className="flex flex-col gap-3 px-4 py-3">
                  <LastUpdateBadge
                    at={effectiveUpdAt}
                    by={effectiveUpdBy}
                    role={effectiveUpdRole}
                    summary={effectiveUpdSummary}
                  />
                  {cmdTasksList.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded border border-blue-100 bg-blue-50/40 px-2.5 py-1.5 text-[11px]">
                      <span className="font-bold text-blue-950">Étapes :</span>
                      {cmdTasksList.map((t) => (
                        <span
                          key={t.id}
                          className={`rounded border px-2 py-0.5 font-semibold ${STATUT_JOUR_CLASSES[t.statut]}`}
                        >
                          {ROLE_LABELS[t.role_cible]} · {STATUT_JOUR_LABELS[t.statut]}
                        </span>
                      ))}
                    </div>
                  )}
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

                  {/* Liste des articles regroupés par Article -> Couleur -> Tailles (comme chez le Commercial) */}
                  {rawLines.length > 0 && (() => {
                    const parsedSuivi = parseOrderNotesSuivi(cmd.notes);
                    const matchedIdx = new Set<number>();
                    const etapeByLineId = new Map(detailed.lignes.map((dl) => [dl.id, dl]));
                    const byArticle = new Map<string, typeof rawLines>();
                    for (const l of rawLines) {
                      const k = l.modeles?.nom ?? 'Article';
                      byArticle.set(k, [...(byArticle.get(k) ?? []), l]);
                    }
                    return (
                      <div className="flex flex-col gap-2">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">
                          Articles &amp; quantités ({byArticle.size})
                        </div>
                        {[...byArticle.entries()].map(([artName, artLines]) => {
                          const subTotal = artLines.reduce((s, l) => s + l.quantite, 0);
                          const types = new Set(artLines.map((l) => (l.type_ligne === 'standard' ? 'standard' : 'personnalise')));
                          const singleType = types.size === 1 ? [...types][0] : null;
                          const etapes = new Set(artLines.map((l) => etapeByLineId.get(l.id)?.etape ?? ''));
                          const singleEtape = etapes.size === 1 ? [...etapes][0] : null;

                          const byColor = new Map<string, typeof artLines>();
                          for (const l of artLines) {
                            const col = l.couleur?.trim() || 'Standard';
                            byColor.set(col, [...(byColor.get(col) ?? []), l]);
                          }

                          const norm = artName.trim().toLowerCase();
                          const nIdx = parsedSuivi.items.findIndex(
                            (it, i) => !matchedIdx.has(i) && it.nom.trim().toLowerCase() === norm,
                          );
                          const noteItem = nIdx >= 0 ? (matchedIdx.add(nIdx), parsedSuivi.items[nIdx]) : null;

                          return (
                            <div key={artName} className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 bg-surface/70 px-3 py-2">
                                <span className="text-xs font-bold capitalize text-ink sm:text-sm">{artName}</span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {singleType && (
                                    <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${singleType === 'standard' ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-900'}`}>
                                      {singleType === 'standard' ? 'Standard' : 'Personnalisé'}
                                    </span>
                                  )}
                                  {singleEtape && (
                                    <span
                                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                        isTrulyPendingOrdo
                                          ? 'border-gray-300 bg-gray-100 text-gray-700'
                                          : 'border-blue-200 bg-blue-50 text-blue-900'
                                      }`}
                                    >
                                      {isTrulyPendingOrdo ? 'En attente Ordo' : singleEtape}
                                    </span>
                                  )}
                                  <span className="rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-bold text-white">
                                    {subTotal} pcs
                                  </span>
                                </div>
                              </div>

                              <div className="flex flex-col gap-2 px-3 py-2">
                                {[...byColor.entries()].map(([col, colLines]) => (
                                  <div key={col} className="flex flex-wrap items-center gap-2">
                                    <span className="min-w-[68px] rounded bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-700">
                                      🎨 {col}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {colLines.map((l) => {
                                        const dl = etapeByLineId.get(l.id);
                                        const st = l.expedie ? 'livre' : (l.statut_ligne ?? (l.type_ligne === 'standard' ? 'a_reserver' : 'en_production'));
                                        return (
                                          <span
                                            key={l.id}
                                            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs ${
                                              dl?.bloquee
                                                ? 'border-brand bg-red-50 text-brand'
                                                : dl?.livree || dl?.pret
                                                  ? 'border-green-200 bg-green-50/50 text-ink'
                                                  : 'border-gray-200 bg-surface/50 text-ink'
                                            }`}
                                          >
                                            <span className="font-bold">{l.taille}</span>
                                            <span className="text-gray-400">×</span>
                                            <strong className="text-brand">{l.quantite}</strong>
                                            {l.qte_reservee != null && l.qte_reservee > 0 && l.qte_manquante != null && l.qte_manquante > 0 ? (
                                              <span className="rounded bg-orange-100 px-1 py-0.5 text-[10px] font-bold text-orange-900">
                                                ⚡ {l.qte_reservee} rés. / -{l.qte_manquante}
                                              </span>
                                            ) : (
                                              !singleEtape && (
                                                <span className={`rounded border px-1 py-0.5 text-[10px] font-semibold ${STATUT_LIGNE_CLASSES[st] ?? ''}`}>
                                                  {dl?.etape || STATUT_LIGNE_LABELS[st] || st}
                                                </span>
                                              )
                                            )}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ))}

                                {noteItem && (noteItem.marquage || noteItem.emplacement || noteItem.logo || noteItem.dim || noteItem.autres.length > 0) && (
                                  <div className="mt-0.5 flex flex-wrap items-center gap-2 border-t border-dashed border-gray-200 pt-1.5 text-xs">
                                    {noteItem.marquage && (
                                      <span className="rounded bg-brand/10 px-2 py-0.5 font-bold text-brand">
                                        🧵 {noteItem.marquage}
                                      </span>
                                    )}
                                    {noteItem.emplacement && (
                                      <span className="rounded border border-gray-200 bg-white px-2 py-0.5 font-semibold text-ink">
                                        📍 {noteItem.emplacement}
                                      </span>
                                    )}
                                    {noteItem.logo && <span className="text-gray-700"><strong className="text-ink">Logo :</strong> {noteItem.logo}</span>}
                                    {noteItem.dim && <span className="text-gray-700"><strong className="text-ink">Dim :</strong> {noteItem.dim}</span>}
                                    {noteItem.autres.length > 0 && <span className="text-gray-700"><strong className="text-ink">Remarque :</strong> {noteItem.autres.join(' · ')}</span>}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                  {/* Suivi Responsable Stock : Reçu vs Production (barre compacte dépliable) */}
                  {!compact && rawLines.length > 0 && (
                    <StockReceptionsPanel commandeId={cmd.id} lignes={rawLines} />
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
