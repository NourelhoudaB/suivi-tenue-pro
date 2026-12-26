import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { DESTINATION_LABELS } from '../lib/constants';
import { formatDate, formatDateTime, matchesOrderSearch } from '../lib/format';
import type { FinitionMouvement, FinitionSuivi, SemiFiniMouvement } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

interface FinitionCommandeCandidate {
  id: string;
  reference: string;
  date_livraison: string | null;
  chaine_production: string | null;
  clients?: { nom: string } | null;
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    rd_express_qte_faite?: number | null;
    modeles?: { nom: string } | null;
  }[];
}

const CHAINES_ORIGINE = [
  { v: 'chaine_1', label: 'Chaîne 1' },
  { v: 'chaine_2', label: 'Chaîne 2' },
  { v: 'chaine_express', label: 'Chaîne Express' },
  { v: 'sous_traitant', label: 'Sous-traitant' },
  { v: 'rd', label: 'R&D' },
  { v: 'produit_fini_perso', label: 'Stock / Perso fini' },
] as const;

const SOURCE_LABELS: Record<FinitionSuivi['source_type'], string> = {
  chaine: '🏭 Sortie Chaîne',
  sous_traitant: '🤝 Sous-traitant',
  produit_fini_perso: '🎨 Produit fini personnalisé',
};

const ACTION_LABELS: Record<FinitionMouvement['type_action'], string> = {
  reception_chaine: 'Reçues de chaîne',
  controle: 'Contrôlées',
  emballage: 'Emballées',
  retouche: 'À retoucher',
  pret_non_stocke: 'Prêt non stocké (Alerte Stock)',
  reception_stock: 'Pris par Agent Stock (Fini stocké)',
  livraison: 'Sorti en expédition (Livré)',
};

function labelChaine(code?: string | null): string {
  if (!code) return '';
  return CHAINES_ORIGINE.find((c) => c.v === code)?.label ?? DESTINATION_LABELS[code] ?? code;
}

export function computeFinitionSummary(rows: FinitionSuivi[]) {
  let totalCmd = 0;
  let controle = 0;
  let emballe = 0;
  let retouche = 0;
  let pretNonStocke = 0;
  let finiStocke = 0;
  let livre = 0;
  for (const r of rows) {
    totalCmd += r.qte_commandee || 0;
    controle += r.qte_controlee || 0;
    emballe += r.qte_emballee || 0;
    retouche += r.qte_a_retoucher || 0;
    pretNonStocke += r.qte_pret_non_stocke || 0;
    finiStocke += r.qte_fini_stocke || 0;
    livre += r.qte_livree || 0;
  }
  return { totalCmd, controle, emballe, retouche, pretNonStocke, finiStocke, livre };
}

interface FinitionDraft {
  chaine: string;
  recue: string;
  controlee: string;
  emballee: string;
  retouche: string;
  note: string;
  stockPris: string;
  stockExpedie: string;
}

export default function Finition() {
  const { session, profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const canDoFinition = hasAnyRole(['finition', 'ordo', 'responsable', 'admin']);
  const canReceiveStock = hasAnyRole(['responsable_stock', 'ordo', 'responsable', 'admin']);

  const [viewTab, setViewTab] = useState<'commandes' | 'sorties_chaine'>('commandes');
  const [filter, setFilter] = useState<'all' | 'a_controler' | 'pret_non_stocke' | 'fini_stocke' | 'retouche' | 'livree'>('all');
  const [search, setSearch] = useState('');
  const [selectedAddCmdId, setSelectedAddCmdId] = useState('');
  const [selectedAddChaine, setSelectedAddChaine] = useState<string>('chaine_1');
  const [drafts, setDrafts] = useState<Record<string, FinitionDraft>>({});
  const [openHistoId, setOpenHistoId] = useState<string | null>(null);

  const { data: suiviRows = [], isLoading: loadingSuivi } = useQuery({
    queryKey: ['finition_suivi'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('finition_suivi')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(400);
      if (error) throw error;
      return (data ?? []) as FinitionSuivi[];
    },
  });

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'finition_candidates'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_livraison, chaine_production, clients(nom), commande_lignes(id, taille, couleur, quantite, rd_express_qte_faite, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) return [] as FinitionCommandeCandidate[];
      return (data ?? []) as unknown as FinitionCommandeCandidate[];
    },
  });

  const { data: persoDoneCmdIds = [] } = useQuery({
    queryKey: ['taches_jour', 'finition_perso_done'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('commande_id')
        .eq('statut', 'termine')
        .not('commande_id', 'is', null)
        .in('role_cible', ['responsable_broderie', 'responsable_impression', 'presse_1', 'presse_2', 'presse_3', 'agent_impression'])
        .limit(200);
      if (error) return [] as string[];
      return [...new Set(((data ?? []) as { commande_id: string | null }[]).map((r) => r.commande_id).filter(Boolean) as string[])];
    },
  });

  const { data: stockRecCmdIds = [] } = useQuery({
    queryKey: ['stock_receptions', 'finition_cmds'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('stock_receptions')
        .select('commande_id')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) return [] as string[];
      return [...new Set(((data ?? []) as { commande_id: string | null }[]).map((r) => r.commande_id).filter(Boolean) as string[])];
    },
  });

  const { data: sortiesChaine = [] } = useQuery({
    queryKey: ['semi_fini_mouvements', 'finition_sorties'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('semi_fini_mouvements')
        .select('*')
        .eq('type_mouvement', 'production')
        .order('date_mouvement', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) return [] as SemiFiniMouvement[];
      return (data ?? []) as SemiFiniMouvement[];
    },
  });

  const { data: mouvements = [] } = useQuery({
    queryKey: ['finition_mouvements', openHistoId],
    enabled: Boolean(openHistoId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('finition_mouvements')
        .select('*')
        .eq('finition_suivi_id', openHistoId!)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) return [] as FinitionMouvement[];
      return (data ?? []) as FinitionMouvement[];
    },
  });

  const cmdMap = useMemo(() => {
    const m = new Map<string, FinitionCommandeCandidate>();
    for (const c of commandes) m.set(c.id, c);
    return m;
  }, [commandes]);

  const trackedCmdIds = useMemo(() => new Set(suiviRows.map((r) => r.commande_id)), [suiviRows]);

  const autoReadyCommandes = useMemo(() => {
    const persoSet = new Set(persoDoneCmdIds);
    const recSet = new Set(stockRecCmdIds);
    const sfCmdSet = new Set(sortiesChaine.map((s) => s.commande_id).filter(Boolean) as string[]);
    const q = search.trim();
    return commandes
      .filter((c) => {
        if (trackedCmdIds.has(c.id)) return false;
        const hasChaine =
          Boolean(c.chaine_production) ||
          sfCmdSet.has(c.id) ||
          recSet.has(c.id) ||
          (c.commande_lignes ?? []).some((l) => Number(l.rd_express_qte_faite ?? 0) > 0);
        const hasPersoFini = persoSet.has(c.id);
        if (!hasChaine && !hasPersoFini) return false;
        if (!q) return true;
        return matchesOrderSearch(q, [
          c.reference,
          c.clients?.nom,
          ...(c.commande_lignes ?? []).map((l) => l.modeles?.nom ?? ''),
        ]);
      })
      .map((c) => {
        const source: FinitionSuivi['source_type'] = persoSet.has(c.id)
          ? 'produit_fini_perso'
          : c.chaine_production === 'sous_traitant' || recSet.has(c.id)
            ? 'sous_traitant'
            : 'chaine';
        const chaine = c.chaine_production || (source === 'sous_traitant' ? 'sous_traitant' : source === 'produit_fini_perso' ? 'produit_fini_perso' : 'chaine_1');
        return { cmd: c, source, chaine };
      });
  }, [commandes, trackedCmdIds, persoDoneCmdIds, stockRecCmdIds, sortiesChaine, search]);

  function getDraft(row: FinitionSuivi): FinitionDraft {
    return (
      drafts[row.id] ?? {
        chaine: row.chaine_source || (row.source_type === 'sous_traitant' ? 'sous_traitant' : row.source_type === 'produit_fini_perso' ? 'produit_fini_perso' : 'chaine_1'),
        recue: '',
        controlee: '',
        emballee: '',
        retouche: '',
        note: '',
        stockPris: row.qte_pret_non_stocke > 0 ? String(row.qte_pret_non_stocke) : '',
        stockExpedie: row.qte_fini_stocke > 0 ? String(row.qte_fini_stocke) : '',
      }
    );
  }

  function setDraftField(id: string, row: FinitionSuivi, key: keyof FinitionDraft, val: string) {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...getDraft(row), [key]: val },
    }));
  }

  const initCommandeFinition = useMutation({
    mutationFn: async ({ cmdId, source, chaine }: { cmdId: string; source: FinitionSuivi['source_type']; chaine: string }) => {
      const cmd = cmdMap.get(cmdId);
      if (!cmd) throw new Error('Commande introuvable');
      const lines = cmd.commande_lignes ?? [];
      if (lines.length === 0) throw new Error('Cette commande ne contient aucune ligne article');
      const payload = lines.map((l) => ({
        commande_id: cmd.id,
        commande_ligne_id: l.id,
        source_type: source,
        chaine_source: chaine,
        article: l.modeles?.nom ?? 'Article',
        couleur: l.couleur || '',
        taille: l.taille || '',
        qte_commandee: l.quantite || 0,
        updated_by: session?.user.id ?? null,
      }));
      const { error } = await supabase
        .from('finition_suivi')
        .upsert(payload, { onConflict: 'commande_id,commande_ligne_id' });
      if (error) throw error;
      return cmd.reference;
    },
    onSuccess: (ref) => {
      qc.invalidateQueries({ queryKey: ['finition_suivi'] });
      setSelectedAddCmdId('');
      toast(`Commande ${ref} ouverte en Finition ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // Saisie Finition groupée (reçues de quelle chaîne + contrôlées + emballées + retouches + alerte Agent Stock)
  const saveFinitionEntry = useMutation({
    mutationFn: async ({ row, alertStockNow }: { row: FinitionSuivi; alertStockNow: boolean }) => {
      const dr = getDraft(row);
      const qRec = Math.max(0, parseInt(dr.recue, 10) || 0);
      const qCtrl = Math.max(0, parseInt(dr.controlee, 10) || 0);
      const qEmb = Math.max(0, parseInt(dr.emballee, 10) || 0);
      const qRet = Math.max(0, parseInt(dr.retouche, 10) || 0);
      const note = dr.note.trim();

      if (qRec === 0 && qCtrl === 0 && qEmb === 0 && qRet === 0 && !alertStockNow) {
        throw new Error('Saisissez au moins une quantité (reçues, contrôlées, emballées ou à retoucher)');
      }

      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = {
        chaine_source: dr.chaine,
        source_type:
          dr.chaine === 'sous_traitant'
            ? 'sous_traitant'
            : dr.chaine === 'produit_fini_perso'
              ? 'produit_fini_perso'
              : 'chaine',
        qte_recue: (row.qte_recue || 0) + qRec,
        qte_controlee: (row.qte_controlee || 0) + qCtrl,
        qte_emballee: (row.qte_emballee || 0) + qEmb,
        qte_a_retoucher: (row.qte_a_retoucher || 0) + qRet,
        // Les pièces emballées passent directement en "Prêt non stocké" pour que l'Agent Stock vienne les prendre
        qte_pret_non_stocke: (row.qte_pret_non_stocke || 0) + qEmb,
        updated_by: session?.user.id ?? null,
        updated_at: nowIso,
      };
      if (note) patch.note = note;

      const { error: uErr } = await supabase.from('finition_suivi').update(patch).eq('id', row.id);
      if (uErr) throw uErr;

      const mouvs: Array<{
        finition_suivi_id: string;
        commande_id: string;
        type_action: FinitionMouvement['type_action'];
        quantite: number;
        note: string;
        auteur_id: string | null;
        auteur_nom: string;
      }> = [];
      const auteurNom = profile?.full_name || 'Agent Finition';
      const chaineLbl = labelChaine(dr.chaine);

      if (qRec > 0) {
        mouvs.push({
          finition_suivi_id: row.id,
          commande_id: row.commande_id,
          type_action: 'reception_chaine',
          quantite: qRec,
          note: `Reçu de ${chaineLbl}${note ? ` · ${note}` : ''}`,
          auteur_id: session?.user.id ?? null,
          auteur_nom: auteurNom,
        });
      }
      if (qCtrl > 0) {
        mouvs.push({
          finition_suivi_id: row.id,
          commande_id: row.commande_id,
          type_action: 'controle',
          quantite: qCtrl,
          note,
          auteur_id: session?.user.id ?? null,
          auteur_nom: auteurNom,
        });
      }
      if (qEmb > 0) {
        mouvs.push({
          finition_suivi_id: row.id,
          commande_id: row.commande_id,
          type_action: 'emballage',
          quantite: qEmb,
          note: `Emballé → Prêt pour Agent Stock${note ? ` · ${note}` : ''}`,
          auteur_id: session?.user.id ?? null,
          auteur_nom: auteurNom,
        });
      }
      if (qRet > 0) {
        mouvs.push({
          finition_suivi_id: row.id,
          commande_id: row.commande_id,
          type_action: 'retouche',
          quantite: qRet,
          note,
          auteur_id: session?.user.id ?? null,
          auteur_nom: auteurNom,
        });
      }

      if (mouvs.length > 0) {
        const { error: mErr } = await supabase.from('finition_mouvements').insert(mouvs);
        if (mErr) throw mErr;
      }

      const cmdRef = cmdMap.get(row.commande_id)?.reference || 'Commande';
      const totalPret = (row.qte_pret_non_stocke || 0) + qEmb;
      if ((alertStockNow || qEmb > 0) && totalPret > 0) {
        try {
          await supabase.rpc('notifier_roles_app', {
            p_roles: ['responsable_stock', 'ordo'],
            p_type: 'finition_prete',
            p_titre: `📦 Pièces emballées prêtes à prendre — ${cmdRef}`,
            p_corps: `${row.article}${row.couleur ? ` · ${row.couleur}` : ''}${row.taille ? ` · T.${row.taille}` : ''} (${chaineLbl}) : ${totalPret} pcs emballées prêtes pour prise Stock & expédition.`,
            p_lien: '/finition',
          });
        } catch {
          // non bloquant
        }
      }

      return { qRec, qCtrl, qEmb, qRet, totalPret, notified: (alertStockNow || qEmb > 0) && totalPret > 0 };
    },
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['finition_suivi'] });
      qc.invalidateQueries({ queryKey: ['finition_mouvements', vars.row.id] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setDrafts((p) => {
        const next = { ...p };
        delete next[vars.row.id];
        return next;
      });
      toast(
        res.notified
          ? `✔ Finition enregistrée — Agent Stock alerté (${res.totalPret} pcs emballées prêtes à prendre) !`
          : '✔ Saisie Finition enregistrée',
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // Actions Agent Stock : prendre les pièces emballées (Fini stocké) et sortir en expédition (Livré)
  const stockAction = useMutation({
    mutationFn: async ({ row, mode }: { row: FinitionSuivi; mode: 'prendre' | 'expedier' }) => {
      const dr = getDraft(row);
      const qte = Math.max(0, parseInt(mode === 'prendre' ? dr.stockPris : dr.stockExpedie, 10) || 0);
      if (qte <= 0) throw new Error('Indiquez la quantité (> 0)');
      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = {
        updated_by: session?.user.id ?? null,
        updated_at: nowIso,
      };
      if (mode === 'prendre') {
        const move = Math.min(qte, Math.max(0, row.qte_pret_non_stocke || 0)) || qte;
        patch.qte_pret_non_stocke = Math.max(0, (row.qte_pret_non_stocke || 0) - move);
        patch.qte_fini_stocke = (row.qte_fini_stocke || 0) + qte;
      } else {
        const move = Math.min(qte, Math.max(0, row.qte_fini_stocke || 0)) || qte;
        patch.qte_fini_stocke = Math.max(0, (row.qte_fini_stocke || 0) - move);
        patch.qte_livree = (row.qte_livree || 0) + qte;
      }

      const { error: uErr } = await supabase.from('finition_suivi').update(patch).eq('id', row.id);
      if (uErr) throw uErr;

      const { error: mErr } = await supabase.from('finition_mouvements').insert({
        finition_suivi_id: row.id,
        commande_id: row.commande_id,
        type_action: mode === 'prendre' ? 'reception_stock' : 'livraison',
        quantite: qte,
        note: mode === 'prendre' ? 'Pris par Agent Stock (pièces emballées)' : 'Sorti en expédition par Agent Stock',
        auteur_id: session?.user.id ?? null,
        auteur_nom: profile?.full_name || 'Responsable Stock',
      });
      if (mErr) throw mErr;
      return { mode, qte };
    },
    onSuccess: ({ mode, qte }, vars) => {
      qc.invalidateQueries({ queryKey: ['finition_suivi'] });
      qc.invalidateQueries({ queryKey: ['finition_mouvements', vars.row.id] });
      setDrafts((p) => {
        const next = { ...p };
        delete next[vars.row.id];
        return next;
      });
      toast(
        mode === 'prendre'
          ? `📦 ${qte} pcs emballées prises en Stock (Fini stocké) ✔`
          : `🚚 ${qte} pcs sorties en expédition (Livré) ✔`,
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const kpis = useMemo(() => {
    const s = computeFinitionSummary(suiviRows);
    const aControlerSuivi = suiviRows.filter((r) => (r.qte_controlee || 0) < (r.qte_commandee || 0)).length;
    const pretNonStockeLines = suiviRows.filter((r) => (r.qte_pret_non_stocke || 0) > 0).length;
    const finiStockeLines = suiviRows.filter((r) => (r.qte_fini_stocke || 0) > 0).length;
    const retoucheLines = suiviRows.filter((r) => (r.qte_a_retoucher || 0) > 0).length;
    const livreeLines = suiviRows.filter((r) => (r.qte_livree || 0) >= (r.qte_commandee || 1) && (r.qte_livree || 0) > 0).length;
    return {
      ...s,
      aControler: aControlerSuivi + autoReadyCommandes.length,
      pretNonStockeLines,
      finiStockeLines,
      retoucheLines,
      livreeLines,
    };
  }, [suiviRows, autoReadyCommandes.length]);

  const filteredRows = useMemo(() => {
    const q = search.trim();
    return suiviRows.filter((r) => {
      if (filter === 'a_controler' && (r.qte_controlee || 0) >= (r.qte_commandee || 0)) return false;
      if (filter === 'pret_non_stocke' && (r.qte_pret_non_stocke || 0) <= 0) return false;
      if (filter === 'fini_stocke' && (r.qte_fini_stocke || 0) <= 0) return false;
      if (filter === 'retouche' && (r.qte_a_retoucher || 0) <= 0) return false;
      if (filter === 'livree' && !((r.qte_livree || 0) >= (r.qte_commandee || 1) && (r.qte_livree || 0) > 0)) return false;
      if (!q) return true;
      const cmd = cmdMap.get(r.commande_id);
      return matchesOrderSearch(q, [r.article, r.couleur, r.taille, r.chaine_source, cmd?.reference, cmd?.clients?.nom]);
    });
  }, [suiviRows, filter, search, cmdMap]);

  const filteredSorties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortiesChaine.filter((m) => {
      if (!q) return true;
      return `${m.article} ${m.couleur} ${m.taille} ${m.destination} ${m.operateur} ${m.note}`.toLowerCase().includes(q);
    });
  }, [sortiesChaine, search]);

  const showAutoReadyCards = filter === 'all' || filter === 'a_controler';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>Poste Finition · Réception Chaîne, Contrôle, Emballage &amp; Stock</PageTitle>
        {canReceiveStock && (
          <Link
            to="/a-expedier"
            className="inline-flex min-h-[36px] items-center rounded-lg border border-emerald-400 bg-emerald-50 px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-600 hover:text-white"
          >
            🚚 Aller vers Expédition →
          </Link>
        )}
      </div>

      {/* Onglets */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setViewTab('commandes')}
          className={`min-h-[38px] rounded-lg border px-3.5 text-xs font-bold ${
            viewTab === 'commandes' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
          }`}
        >
          ✅ Articles &amp; Commandes Finition ({suiviRows.length + autoReadyCommandes.length})
        </button>
        <button
          type="button"
          onClick={() => setViewTab('sorties_chaine')}
          className={`min-h-[38px] rounded-lg border px-3.5 text-xs font-bold ${
            viewTab === 'sorties_chaine' ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink'
          }`}
        >
          🏭 Sorties Chaîne &amp; Sous-traitants ({sortiesChaine.length})
        </button>
      </div>

      {/* KPI cliquables */}
      {viewTab === 'commandes' && (
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-6">
          {([
            { k: 'all', label: 'Toutes', count: suiviRows.length + autoReadyCommandes.length, sub: `${kpis.totalCmd} pcs suivies` },
            { k: 'a_controler', label: 'À contrôler', count: kpis.aControler, sub: `${kpis.controle} contrôlées` },
            { k: 'pret_non_stocke', label: 'Emballé (Attente Stock)', count: kpis.pretNonStockeLines, sub: `${kpis.pretNonStocke} pcs` },
            { k: 'fini_stocke', label: 'Fini stocké', count: kpis.finiStockeLines, sub: `${kpis.finiStocke} pcs` },
            { k: 'retouche', label: 'À retoucher', count: kpis.retoucheLines, sub: `${kpis.retouche} pcs` },
            { k: 'livree', label: 'Expédiées / Livrées', count: kpis.livreeLines, sub: `${kpis.livre} pcs` },
          ] as const).map((item) => {
            const active = filter === item.k;
            return (
              <button
                key={item.k}
                type="button"
                onClick={() => setFilter(item.k)}
                className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors ${
                  active ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink hover:border-gray-400'
                }`}
              >
                <span className="text-lg font-extrabold leading-none">{item.count}</span>
                <span className="mt-1 text-[11px] font-bold">{item.label}</span>
                <span className={`text-[10px] ${active ? 'text-white/80' : 'text-gray-500'}`}>{item.sub}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Recherche + ouverture manuelle */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher N° commande, client, article, chaîne…"
          className="!min-h-[38px] min-w-[200px] flex-1 text-xs"
        />
        {viewTab === 'commandes' && canDoFinition && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Select
              value={selectedAddCmdId}
              onChange={(e) => setSelectedAddCmdId(e.target.value)}
              className="!min-h-[38px] text-xs"
            >
              <option value="">+ Ouvrir une commande en Finition…</option>
              {commandes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.reference} · {c.clients?.nom || 'Client'}
                </option>
              ))}
            </Select>
            <Select
              value={selectedAddChaine}
              onChange={(e) => setSelectedAddChaine(e.target.value)}
              className="!min-h-[38px] text-xs"
            >
              {CHAINES_ORIGINE.map((ch) => (
                <option key={ch.v} value={ch.v}>
                  {ch.label}
                </option>
              ))}
            </Select>
            <Btn
              type="button"
              disabled={!selectedAddCmdId || initCommandeFinition.isPending}
              onClick={() =>
                initCommandeFinition.mutate({
                  cmdId: selectedAddCmdId,
                  source:
                    selectedAddChaine === 'sous_traitant'
                      ? 'sous_traitant'
                      : selectedAddChaine === 'produit_fini_perso'
                        ? 'produit_fini_perso'
                        : 'chaine',
                  chaine: selectedAddChaine,
                })
              }
              className="!min-h-[38px] text-xs font-bold"
            >
              Ouvrir en Finition
            </Btn>
          </div>
        )}
      </div>

      {/* CONTENU PRINCIPAL */}
      {loadingSuivi || loadingCmds ? (
        <Spinner />
      ) : viewTab === 'sorties_chaine' ? (
        filteredSorties.length === 0 ? (
          <Empty text="Aucune sortie chaîne ou sous-traitant enregistrée." />
        ) : (
          <div className="flex flex-col gap-2">
            {filteredSorties.map((m) => (
              <Card key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                      {DESTINATION_LABELS[m.destination] ?? (m.destination || 'Chaîne')}
                    </span>
                    <span className="font-bold text-ink">{m.article}</span>
                    {m.couleur && <span className="text-gray-600">· {m.couleur}</span>}
                    {m.taille && <span className="text-gray-600">· T.{m.taille}</span>}
                  </div>
                  <div className="mt-0.5 text-[11px] text-gray-500">
                    Date : {formatDate(m.date_mouvement)}
                    {m.operateur ? ` · Opérateur : ${m.operateur}` : ''}
                    {m.note ? ` · ${m.note}` : ''}
                  </div>
                </div>
                <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-950">
                  {m.quantite} pcs
                </span>
              </Card>
            ))}
          </div>
        )
      ) : filteredRows.length === 0 && (!showAutoReadyCards || autoReadyCommandes.length === 0) ? (
        <Empty text="Aucune ligne Finition dans ce filtre." />
      ) : (
        <div className="flex flex-col gap-3">
          {/* A. Lignes Finition actives */}
          {filteredRows.map((row) => {
            const cmd = cmdMap.get(row.commande_id);
            const dr = getDraft(row);
            const histoOpen = openHistoId === row.id;

            return (
              <Card key={row.id} className="flex flex-col gap-3 border-l-4 border-l-brand p-3.5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {cmd?.reference && (
                        <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                          {cmd.reference}
                        </span>
                      )}
                      <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-900">
                        {row.chaine_source ? `🏭 ${labelChaine(row.chaine_source)}` : SOURCE_LABELS[row.source_type]}
                      </span>
                      {cmd?.date_livraison && (
                        <span className="text-[11px] font-semibold text-gray-500">
                          Liv. {formatDate(cmd.date_livraison)}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1 font-serif text-sm font-bold text-ink">
                      {row.article}
                      {row.couleur ? ` · ${row.couleur}` : ''}
                      {row.taille ? ` · T.${row.taille}` : ''}{' '}
                      <span className="text-brand">(Commandé : {row.qte_commandee} pcs)</span>
                    </h3>
                    {cmd?.clients?.nom && (
                      <span className="text-[11px] text-gray-500">Client : <strong>{cmd.clients.nom}</strong></span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpenHistoId(histoOpen ? null : row.id)}
                    className="rounded border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-700 hover:border-ink"
                  >
                    📜 {histoOpen ? 'Masquer historique' : 'Historique'}
                  </button>
                </div>

                {/* 7 compteurs du circuit Finition → Stock → Expédition */}
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-7">
                  <div className="rounded bg-indigo-50 p-2 text-center text-indigo-950">
                    <div className="text-[10px] font-bold">Reçues chaîne</div>
                    <div className="text-sm font-extrabold">{row.qte_recue ?? 0}</div>
                  </div>
                  <div className="rounded bg-surface p-2 text-center">
                    <div className="text-[10px] text-gray-500">Contrôlées</div>
                    <div className="text-sm font-extrabold text-ink">{row.qte_controlee}</div>
                  </div>
                  <div className="rounded bg-surface p-2 text-center">
                    <div className="text-[10px] text-gray-500">Emballées</div>
                    <div className="text-sm font-extrabold text-ink">{row.qte_emballee}</div>
                  </div>
                  <div className={`rounded p-2 text-center ${row.qte_a_retoucher > 0 ? 'bg-red-50 text-brand' : 'bg-surface text-gray-700'}`}>
                    <div className="text-[10px]">À retoucher</div>
                    <div className="text-sm font-extrabold">{row.qte_a_retoucher}</div>
                  </div>
                  <div className={`rounded p-2 text-center ${row.qte_pret_non_stocke > 0 ? 'bg-amber-100 text-amber-950' : 'bg-surface text-gray-700'}`}>
                    <div className="text-[10px] font-bold">Prêt non stocké</div>
                    <div className="text-sm font-extrabold">{row.qte_pret_non_stocke}</div>
                  </div>
                  <div className={`rounded p-2 text-center ${row.qte_fini_stocke > 0 ? 'bg-blue-100 text-blue-950' : 'bg-surface text-gray-700'}`}>
                    <div className="text-[10px] font-bold">Fini stocké</div>
                    <div className="text-sm font-extrabold">{row.qte_fini_stocke}</div>
                  </div>
                  <div className={`rounded p-2 text-center ${row.qte_livree > 0 ? 'bg-emerald-100 text-emerald-950' : 'bg-surface text-gray-700'}`}>
                    <div className="text-[10px] font-bold">Expédié / Livré</div>
                    <div className="text-sm font-extrabold">{row.qte_livree}</div>
                  </div>
                </div>

                {/* BLOC 1 : Saisie Agent Finition (de quelle chaîne + reçues + contrôlées + emballées + retouches + alerte Stock) */}
                {canDoFinition && (
                  <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50/30 p-3">
                    <div className="text-[11px] font-extrabold text-ink">
                      ✂ Saisie Agent Finition (reçues de chaîne, contrôlées, emballées → alerte Agent Stock)
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                      <div className="col-span-2 sm:col-span-2">
                        <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Reçu de quelle chaîne ?</label>
                        <Select
                          value={dr.chaine}
                          onChange={(e) => setDraftField(row.id, row, 'chaine', e.target.value)}
                          className="!min-h-[34px] w-full bg-white text-xs font-semibold"
                        >
                          {CHAINES_ORIGINE.map((ch) => (
                            <option key={ch.v} value={ch.v}>
                              {ch.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] font-bold text-indigo-900">+ Reçues</label>
                        <Input
                          type="number"
                          min={0}
                          value={dr.recue}
                          onChange={(e) => setDraftField(row.id, row, 'recue', e.target.value)}
                          placeholder="0"
                          className="!min-h-[34px] w-full bg-white text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] font-bold text-gray-700">+ Contrôlées</label>
                        <Input
                          type="number"
                          min={0}
                          value={dr.controlee}
                          onChange={(e) => setDraftField(row.id, row, 'controlee', e.target.value)}
                          placeholder="0"
                          className="!min-h-[34px] w-full bg-white text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] font-bold text-emerald-900">+ Emballées</label>
                        <Input
                          type="number"
                          min={0}
                          value={dr.emballee}
                          onChange={(e) => setDraftField(row.id, row, 'emballee', e.target.value)}
                          placeholder="0"
                          className="!min-h-[34px] w-full bg-white text-xs font-bold text-emerald-900"
                        />
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] font-bold text-brand">+ À retoucher</label>
                        <Input
                          type="number"
                          min={0}
                          value={dr.retouche}
                          onChange={(e) => setDraftField(row.id, row, 'retouche', e.target.value)}
                          placeholder="0"
                          className="!min-h-[34px] w-full bg-white text-xs font-bold text-brand"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        value={dr.note}
                        onChange={(e) => setDraftField(row.id, row, 'note', e.target.value)}
                        placeholder="Remarque / défaut retouche (optionnel)…"
                        className="!min-h-[34px] min-w-[180px] flex-1 bg-white text-xs"
                      />
                      <Btn
                        type="button"
                        variant="orange"
                        disabled={saveFinitionEntry.isPending}
                        onClick={() => saveFinitionEntry.mutate({ row, alertStockNow: true })}
                        className="!min-h-[36px] text-xs font-extrabold"
                      >
                        💾 Enregistrer &amp; Alerter Agent Stock
                      </Btn>
                    </div>
                  </div>
                )}

                {/* BLOC 2 : Prise en charge Agent Stock → Fini stocké → Sortie en expédition */}
                {canReceiveStock && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50/40 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-extrabold text-emerald-950">
                        📦 Agent Stock :
                      </span>
                      <Input
                        type="number"
                        min={1}
                        value={dr.stockPris}
                        onChange={(e) => setDraftField(row.id, row, 'stockPris', e.target.value)}
                        placeholder="Qté emballée prise"
                        className="!min-h-[34px] w-32 bg-white text-xs font-bold"
                      />
                      <Btn
                        type="button"
                        variant="green"
                        disabled={stockAction.isPending}
                        onClick={() => stockAction.mutate({ row, mode: 'prendre' })}
                        className="!min-h-[34px] text-xs font-bold"
                      >
                        📦 Prendre emballées → Fini stocké
                      </Btn>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        type="number"
                        min={1}
                        value={dr.stockExpedie}
                        onChange={(e) => setDraftField(row.id, row, 'stockExpedie', e.target.value)}
                        placeholder="Qté expédiée"
                        className="!min-h-[34px] w-28 bg-white text-xs font-bold"
                      />
                      <Btn
                        type="button"
                        variant="ghost"
                        disabled={stockAction.isPending}
                        onClick={() => stockAction.mutate({ row, mode: 'expedier' })}
                        className="!min-h-[34px] border-emerald-500 bg-white text-xs font-bold text-emerald-900"
                      >
                        🚚 Sortir en expédition (Livré)
                      </Btn>
                    </div>
                  </div>
                )}

                {histoOpen && (
                  <div className="flex flex-col gap-1 rounded border border-gray-200 bg-white p-2.5 text-[11px]">
                    <span className="font-bold text-ink">Historique des mouvements :</span>
                    {mouvements.length === 0 ? (
                      <span className="text-gray-400">Aucun mouvement enregistré.</span>
                    ) : (
                      mouvements.map((m) => (
                        <div key={m.id} className="flex flex-wrap items-center justify-between gap-1 border-b border-gray-100 pb-1">
                          <span>
                            <strong>{ACTION_LABELS[m.type_action] ?? m.type_action}</strong> : +{m.quantite} pcs
                            {m.note && <span className="italic text-gray-600"> — {m.note}</span>}
                          </span>
                          <span className="text-[10px] text-gray-400">
                            {m.auteur_nom || 'Équipe'} · {formatDateTime(m.created_at)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </Card>
            );
          })}

          {/* B. Commandes prêtes à entrer en Finition */}
          {showAutoReadyCards && autoReadyCommandes.map(({ cmd, source, chaine }) => {
            const lines = cmd.commande_lignes ?? [];
            const totalPcs = lines.reduce((s, l) => s + (l.quantite || 0), 0);
            return (
              <Card key={cmd.id} className="flex flex-col gap-2.5 border-l-4 border-l-blue-500 bg-blue-50/20 p-3.5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        {cmd.reference}
                      </span>
                      <span className="rounded border border-blue-300 bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-950">
                        {SOURCE_LABELS[source]}
                      </span>
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                        À réceptionner en Finition
                      </span>
                    </div>
                    <h3 className="mt-1 font-serif text-sm font-bold text-ink">
                      {cmd.clients?.nom || 'Client'} — <span className="text-brand">{totalPcs} pcs</span>
                    </h3>
                  </div>
                  {canDoFinition && (
                    <Btn
                      type="button"
                      variant="orange"
                      disabled={initCommandeFinition.isPending}
                      onClick={() => initCommandeFinition.mutate({ cmdId: cmd.id, source, chaine })}
                      className="!min-h-[38px] text-xs font-extrabold"
                    >
                      ▶ Ouvrir &amp; noter réception chaîne
                    </Btn>
                  )}
                </div>
                {lines.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {lines.map((l) => (
                      <span key={l.id} className="rounded border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-ink">
                        {l.modeles?.nom || 'Article'} · {l.couleur || '—'} · T.{l.taille || '—'} ({l.quantite} pcs)
                      </span>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
