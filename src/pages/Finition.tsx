import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { DESTINATION_LABELS, isRdOrExpress } from '../lib/constants';
import { useCatalogueProduits, useCommandeImages } from '../lib/planJour';
import { matchCatalogueImage } from '../lib/reclamations';
import { formatDate, formatDateTime, matchesOrderSearch } from '../lib/format';
import type { FinitionMouvement, FinitionSuivi, SemiFiniMouvement } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

interface FinitionCommandeCandidate {
  id: string;
  reference: string;
  date_livraison: string | null;
  chaine_production: string | null;
  rd_express_finition?: boolean | null;
  clients?: { nom: string } | null;
  commande_lignes?: {
    id: string;
    taille: string;
    couleur: string;
    quantite: number;
    rd_express_qte_faite?: number | null;
    rd_express_qte_finition?: number | null;
    modeles?: { nom: string } | null;
    articles_referentiel?: { nom_officiel: string; image_url?: string | null } | null;
  }[];
}

const CHAINES_ORIGINE = [
  { v: 'chaine_1', label: 'Chaîne 1' },
  { v: 'chaine_2', label: 'Chaîne 2' },
  { v: 'chaine_express', label: 'Chaîne Express' },
  { v: 'rd', label: 'R&D' },
  { v: 'sous_traitant', label: 'Sous-traitant' },
  { v: 'produit_fini_perso', label: 'Stock / Perso fini' },
] as const;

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
  if (!code) return 'Chaîne';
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
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [selectedAddCmdId, setSelectedAddCmdId] = useState('');
  const [selectedAddChaine, setSelectedAddChaine] = useState<string>('chaine_1');
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const [openHistoId, setOpenHistoId] = useState<string | null>(null);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, FinitionDraft>>({});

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
        .select(
          'id, reference, date_livraison, chaine_production, rd_express_finition, clients(nom), commande_lignes(id, taille, couleur, quantite, rd_express_qte_faite, rd_express_qte_finition, modeles(nom), articles_referentiel(nom_officiel, image_url))',
        )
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
        const hasRdExpress =
          isRdOrExpress(c.chaine_production) ||
          Boolean(c.rd_express_finition) ||
          (c.commande_lignes ?? []).some((l) => Number(l.rd_express_qte_faite ?? 0) > 0 || Number(l.rd_express_qte_finition ?? 0) > 0);
        const hasChaine = Boolean(c.chaine_production) || sfCmdSet.has(c.id) || recSet.has(c.id) || hasRdExpress;
        const hasPersoFini = persoSet.has(c.id);
        if (!hasChaine && !hasPersoFini) return false;
        if (!q) return true;
        return matchesOrderSearch(q, [
          c.reference,
          c.clients?.nom,
          c.chaine_production,
          ...(c.commande_lignes ?? []).map((l) => l.articles_referentiel?.nom_officiel || l.modeles?.nom || ''),
        ]);
      })
      .map((c) => {
        const isRdExp = isRdOrExpress(c.chaine_production) || Boolean(c.rd_express_finition);
        const source: FinitionSuivi['source_type'] = isRdExp
          ? 'chaine'
          : persoSet.has(c.id)
            ? 'produit_fini_perso'
            : c.chaine_production === 'sous_traitant' || recSet.has(c.id)
              ? 'sous_traitant'
              : 'chaine';
        const chaine =
          c.chaine_production ||
          (source === 'sous_traitant' ? 'sous_traitant' : source === 'produit_fini_perso' ? 'produit_fini_perso' : 'chaine_1');
        return { cmd: c, source, chaine, isRdExp };
      });
  }, [commandes, trackedCmdIds, persoDoneCmdIds, stockRecCmdIds, sortiesChaine, search]);

  // Charger les images de toutes les commandes affichées (task_images + articles_referentiel)
  const allDisplayedCmdIds = useMemo(
    () => [
      ...new Set([
        ...suiviRows.map((r) => r.commande_id),
        ...autoReadyCommandes.map((x) => x.cmd.id),
      ]),
    ],
    [suiviRows, autoReadyCommandes],
  );
  const { data: imagesByCmd } = useCommandeImages(allDisplayedCmdIds);
  const { data: catalogue = [] } = useCatalogueProduits();

  function resolveCataloguePhoto(name: string, couleur?: string): string | null {
    if (!name || catalogue.length === 0) return null;
    const prod = matchCatalogueImage(name, catalogue);
    if (!prod) return null;
    if (couleur && prod.couleurs_images) {
      const target = couleur.trim().toLowerCase();
      for (const [k, url] of Object.entries(prod.couleurs_images)) {
        if (url && (k.toLowerCase() === target || k.toLowerCase().includes(target) || target.includes(k.toLowerCase()))) {
          return url;
        }
      }
    }
    return prod.image_url || null;
  }

  function getArticleImage(cmdId: string, articleName?: string, ligneId?: string | null, couleur?: string): string | null {
    const cmdImgs = imagesByCmd?.[cmdId] ?? [];
    if (articleName && cmdImgs.length > 1) {
      const needle = articleName.trim().toLowerCase();
      const matched = cmdImgs.find((im) => (im.titre || '').toLowerCase().includes(needle));
      if (matched?.url) return matched.url;
    }
    if (cmdImgs[0]?.url) return cmdImgs[0].url;
    const cmd = cmdMap.get(cmdId);
    if (ligneId) {
      const ln = (cmd?.commande_lignes ?? []).find((l) => l.id === ligneId);
      if (ln?.articles_referentiel?.image_url) return ln.articles_referentiel.image_url;
    }
    const firstRefImg = (cmd?.commande_lignes ?? []).find((l) => l.articles_referentiel?.image_url)?.articles_referentiel?.image_url;
    if (firstRefImg) return firstRefImg;

    // Fallback catalogue Tenue Pro (avec photo par couleur si disponible)
    const targetName =
      articleName ||
      cmd?.commande_lignes?.[0]?.articles_referentiel?.nom_officiel ||
      cmd?.commande_lignes?.[0]?.modeles?.nom ||
      '';
    const targetColor = couleur || cmd?.commande_lignes?.[0]?.couleur || '';
    return resolveCataloguePhoto(targetName, targetColor);
  }

  function getDraft(row: FinitionSuivi): FinitionDraft {
    return (
      drafts[row.id] ?? {
        chaine:
          row.chaine_source ||
          (row.source_type === 'sous_traitant'
            ? 'sous_traitant'
            : row.source_type === 'produit_fini_perso'
              ? 'produit_fini_perso'
              : 'chaine_1'),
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
        article: l.articles_referentiel?.nom_officiel || l.modeles?.nom || 'Article',
        couleur: l.couleur || '',
        taille: l.taille || '',
        qte_commandee: l.quantite || 0,
        qte_recue: Number(l.rd_express_qte_faite ?? 0) > 0 ? Number(l.rd_express_qte_faite) : 0,
        updated_by: session?.user.id ?? null,
      }));
      const { data: inserted, error } = await supabase
        .from('finition_suivi')
        .upsert(payload, { onConflict: 'commande_id,commande_ligne_id' })
        .select('id');
      if (error) throw error;
      return { ref: cmd.reference, firstId: inserted?.[0]?.id ?? null };
    },
    onSuccess: ({ ref, firstId }) => {
      qc.invalidateQueries({ queryKey: ['finition_suivi'] });
      setSelectedAddCmdId('');
      setShowManualAdd(false);
      if (firstId) setOpenCardId(firstId);
      toast(`Commande ${ref} ouverte en Contrôle ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const saveFinitionEntry = useMutation({
    mutationFn: async ({ row }: { row: FinitionSuivi }) => {
      const dr = getDraft(row);
      const qRec = Math.max(0, parseInt(dr.recue, 10) || 0);
      const qCtrl = Math.max(0, parseInt(dr.controlee, 10) || 0);
      const qEmb = Math.max(0, parseInt(dr.emballee, 10) || 0);
      const qRet = Math.max(0, parseInt(dr.retouche, 10) || 0);
      const note = dr.note.trim();

      if (qRec === 0 && qCtrl === 0 && qEmb === 0 && qRet === 0) {
        throw new Error('Saisissez au moins une quantité (reçues, contrôlées, emballées ou à retoucher)');
      }

      const nowIso = new Date().toISOString();
      const nextEmballee = (row.qte_emballee || 0) + qEmb;
      const nextPret = (row.qte_pret_non_stocke || 0) + qEmb;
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
        qte_emballee: nextEmballee,
        qte_a_retoucher: (row.qte_a_retoucher || 0) + qRet,
        qte_pret_non_stocke: nextPret,
        updated_by: session?.user.id ?? null,
        updated_at: nowIso,
      };
      if (note) patch.note = note;

      const { error: uErr } = await supabase.from('finition_suivi').update(patch).eq('id', row.id);
      if (uErr) throw uErr;

      // Si article de Chaîne R&D / Express : synchroniser aussi rd_express_qte_finition sur commande_lignes
      if ((dr.chaine === 'rd' || dr.chaine === 'chaine_express') && row.commande_ligne_id && qEmb > 0) {
        await supabase
          .from('commande_lignes')
          .update({ rd_express_qte_finition: Math.min(row.qte_commandee || nextEmballee, nextEmballee) })
          .eq('id', row.commande_ligne_id);
      }

      const mouvs: Array<{
        finition_suivi_id: string;
        commande_id: string;
        type_action: FinitionMouvement['type_action'];
        quantite: number;
        note: string;
        auteur_id: string | null;
        auteur_nom: string;
      }> = [];
      const auteurNom = profile?.full_name || 'Agent Contrôle';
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
          note: `Emballé (${chaineLbl}) → Remonte vers Agent Stock${note ? ` · ${note}` : ''}`,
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
      if (qEmb > 0) {
        try {
          await supabase.rpc('notifier_roles_app', {
            p_roles: ['responsable_stock', 'ordo'],
            p_type: 'finition_prete',
            p_titre: `📦 Pièces emballées prêtes pour Stock — ${cmdRef}`,
            p_corps: `${row.article}${row.couleur ? ` · ${row.couleur}` : ''}${row.taille ? ` · T.${row.taille}` : ''} (${chaineLbl}) : +${qEmb} pcs emballées (total prêt : ${nextPret} pcs) à prendre pour expédition.`,
            p_lien: '/a-expedier',
          });
        } catch {
          // non bloquant
        }
      }

      return { qEmb, nextPret };
    },
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['finition_suivi'] });
      qc.invalidateQueries({ queryKey: ['finition_mouvements', vars.row.id] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setDrafts((p) => {
        const next = { ...p };
        delete next[vars.row.id];
        return next;
      });
      toast(
        res.qEmb > 0
          ? `✔ Enregistré — Agent Stock alerté (${res.nextPret} pcs emballées prêtes à prendre) !`
          : '✔ Saisie Contrôle enregistrée',
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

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

  const removeFinitionRow = useMutation({
    mutationFn: async ({ row, wholeOrder }: { row: FinitionSuivi; wholeOrder: boolean }) => {
      if (wholeOrder) {
        const { error } = await supabase
          .from('finition_suivi')
          .delete()
          .eq('commande_id', row.commande_id)
          .eq('qte_fini_stocke', 0)
          .eq('qte_livree', 0);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('finition_suivi').delete().eq('id', row.id);
        if (error) throw error;
      }
      return { wholeOrder, ref: cmdMap.get(row.commande_id)?.reference || row.article };
    },
    onSuccess: ({ wholeOrder, ref }) => {
      qc.invalidateQueries({ queryKey: ['finition_suivi'] });
      setOpenCardId(null);
      toast(
        wholeOrder
          ? `Commande ${ref} retirée de la liste Finition ✔`
          : `Ligne retirée de la liste Finition ✔`,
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
    <div className="flex flex-col gap-3">
      {/* En-tête épuré */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>Poste Contrôle</PageTitle>
        <div className="flex flex-wrap items-center gap-1.5">
          {canDoFinition && (
            <button
              type="button"
              onClick={() => setShowManualAdd((v) => !v)}
              className="min-h-[34px] rounded-lg border border-gray-300 bg-white px-3 text-xs font-bold text-ink hover:border-brand hover:text-brand"
            >
              {showManualAdd ? '✕ Fermer' : '+ Ouvrir commande'}
            </button>
          )}
          {canReceiveStock && (
            <Link
              to="/a-expedier"
              className="inline-flex min-h-[34px] items-center rounded-lg border border-emerald-400 bg-emerald-50 px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-600 hover:text-white"
            >
              🚚 Expédition →
            </Link>
          )}
        </div>
      </div>

      {/* Ajout manuel (replié par défaut pour ne pas encombrer) */}
      {showManualAdd && canDoFinition && (
        <Card className="flex flex-wrap items-center gap-2 border-brand/30 bg-surface/50 p-3 text-xs">
          <Select
            value={selectedAddCmdId}
            onChange={(e) => setSelectedAddCmdId(e.target.value)}
            className="!min-h-[36px] min-w-[200px] flex-1 bg-white text-xs"
          >
            <option value="">Choisir une commande…</option>
            {commandes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.reference} · {c.clients?.nom || 'Client'}
              </option>
            ))}
          </Select>
          <Select
            value={selectedAddChaine}
            onChange={(e) => setSelectedAddChaine(e.target.value)}
            className="!min-h-[36px] bg-white text-xs"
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
            className="!min-h-[36px] text-xs font-bold"
          >
            Ouvrir
          </Btn>
        </Card>
      )}

      {/* Onglets + recherche sur 1 barre compacte */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-0.5 text-xs font-bold">
          <button
            type="button"
            onClick={() => setViewTab('commandes')}
            className={`min-h-[34px] rounded-md px-3 transition-colors ${
              viewTab === 'commandes' ? 'bg-white text-brand shadow-sm' : 'text-gray-600 hover:text-ink'
            }`}
          >
            ✅ Contrôle ({suiviRows.length + autoReadyCommandes.length})
          </button>
          <button
            type="button"
            onClick={() => setViewTab('sorties_chaine')}
            className={`min-h-[34px] rounded-md px-3 transition-colors ${
              viewTab === 'sorties_chaine' ? 'bg-white text-ink shadow-sm' : 'text-gray-600 hover:text-ink'
            }`}
          >
            🏭 Sorties Chaînes ({sortiesChaine.length})
          </button>
        </div>
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher réf, client, article, chaîne…"
          className="!min-h-[36px] min-w-[180px] flex-1 text-xs"
        />
      </div>

      {/* Filtres KPI compacts (1 ligne) */}
      {viewTab === 'commandes' && (
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {([
            { k: 'all', label: 'Toutes', count: suiviRows.length + autoReadyCommandes.length },
            { k: 'a_controler', label: 'À contrôler', count: kpis.aControler },
            { k: 'pret_non_stocke', label: 'Emballé (Attente Stock)', count: kpis.pretNonStockeLines },
            { k: 'fini_stocke', label: 'Fini stocké', count: kpis.finiStockeLines },
            { k: 'retouche', label: 'À retoucher', count: kpis.retoucheLines },
            { k: 'livree', label: 'Expédiées', count: kpis.livreeLines },
          ] as const).map((item) => {
            const active = filter === item.k;
            return (
              <button
                key={item.k}
                type="button"
                onClick={() => setFilter(item.k)}
                className={`min-h-[32px] shrink-0 rounded-full border px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-ink bg-ink text-white'
                    : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
                }`}
              >
                {item.label} <span className="ml-1 font-extrabold">({item.count})</span>
              </button>
            );
          })}
        </div>
      )}

      {/* LISTE PRINCIPALE ÉPURÉE */}
      {loadingSuivi || loadingCmds ? (
        <Spinner />
      ) : viewTab === 'sorties_chaine' ? (
        filteredSorties.length === 0 ? (
          <Empty text="Aucune sortie chaîne enregistrée." />
        ) : (
          <div className="flex flex-col gap-2">
            {filteredSorties.map((m) => {
              const sImg = resolveCataloguePhoto(m.article, m.couleur);
              return (
                <Card key={m.id} className="flex items-center gap-3 p-3 text-xs">
                  {sImg ? (
                    <button
                      type="button"
                      onClick={() => setZoomImg(sImg)}
                      className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-200 transition-transform hover:scale-105"
                    >
                      <img src={sImg} alt={m.article} className="h-full w-full object-cover" />
                    </button>
                  ) : (
                    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-dashed border-gray-200 bg-surface text-lg text-gray-400">
                      👕
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                        {labelChaine(m.destination)}
                      </span>
                      <span className="font-bold text-ink">{m.article}</span>
                      {m.couleur && <span className="text-gray-600">· {m.couleur}</span>}
                      {m.taille && <span className="text-gray-600">· T.{m.taille}</span>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-gray-500">
                      {formatDate(m.date_mouvement)}
                      {m.operateur ? ` · ${m.operateur}` : ''}
                      {m.note ? ` · ${m.note}` : ''}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-extrabold text-amber-950">
                    {m.quantite} pcs
                  </span>
                </Card>
              );
            })}
          </div>
        )
      ) : filteredRows.length === 0 && (!showAutoReadyCards || autoReadyCommandes.length === 0) ? (
        <Empty text="Aucun article dans ce filtre." />
      ) : (
        <div className="flex flex-col gap-2.5">
          {/* A. Cartes Finition en cours (épurées avec photo + tiroir de saisie au clic) */}
          {filteredRows.map((row) => {
            const cmd = cmdMap.get(row.commande_id);
            const imgUrl = getArticleImage(row.commande_id, row.article, row.commande_ligne_id, row.couleur);
            const dr = getDraft(row);
            const isOpen = openCardId === row.id;
            const histoOpen = openHistoId === row.id;
            const isRdExp = row.chaine_source === 'rd' || row.chaine_source === 'chaine_express' || isRdOrExpress(cmd?.chaine_production);

            return (
              <Card key={row.id} className="flex flex-col gap-2.5 p-3 text-xs">
                <div className="flex items-start gap-3">
                  {/* Photo article */}
                  {imgUrl ? (
                    <button
                      type="button"
                      onClick={() => setZoomImg(imgUrl)}
                      className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-200 transition-transform hover:scale-105"
                      title="Agrandir la photo"
                    >
                      <img src={imgUrl} alt={row.article} className="h-full w-full object-cover" />
                    </button>
                  ) : (
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-dashed border-gray-200 bg-surface text-xl text-gray-400">
                      👕
                    </div>
                  )}

                  {/* Infos essentielles */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {cmd?.reference && (
                        <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                          {cmd.reference}
                        </span>
                      )}
                      <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${isRdExp ? 'bg-purple-100 text-purple-950' : 'bg-blue-50 text-blue-900'}`}>
                        {isRdExp ? '⚡ ' : '🏭 '}{labelChaine(row.chaine_source || cmd?.chaine_production)}
                      </span>
                      {row.qte_pret_non_stocke > 0 && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-950">
                          📦 {row.qte_pret_non_stocke} prêtes Stock
                        </span>
                      )}
                    </div>

                    <div className="mt-1 font-serif text-sm font-bold text-ink">
                      {row.article}
                      {row.couleur ? ` · ${row.couleur}` : ''}
                      {row.taille ? ` · T.${row.taille}` : ''}{' '}
                      <span className="text-brand">({row.qte_commandee} pcs)</span>
                    </div>

                    {cmd?.clients?.nom && (
                      <div className="text-[11px] text-gray-500">Client : <strong className="text-ink">{cmd.clients.nom}</strong></div>
                    )}

                    {/* Résumé compact en 1 ligne */}
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-600">
                      <span>Reçues : <strong className="text-indigo-900">{row.qte_recue ?? 0}</strong></span>
                      <span>Contrôlées : <strong className="text-ink">{row.qte_controlee}</strong></span>
                      <span>Emballées : <strong className="text-emerald-800">{row.qte_emballee}</strong></span>
                      {row.qte_a_retoucher > 0 && (
                        <span className="font-bold text-brand">Retouche : {row.qte_a_retoucher}</span>
                      )}
                      {row.qte_fini_stocke > 0 && (
                        <span>Stocké : <strong className="text-blue-900">{row.qte_fini_stocke}</strong></span>
                      )}
                      {row.qte_livree > 0 && (
                        <span>Expédié : <strong className="text-emerald-900">{row.qte_livree}</strong></span>
                      )}
                    </div>
                  </div>

                  {/* Bouton principal unique pour ouvrir/fermer la saisie */}
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Btn
                      type="button"
                      variant={isOpen ? 'ghost' : 'orange'}
                      onClick={() => setOpenCardId(isOpen ? null : row.id)}
                      className="!min-h-[34px] px-3 text-xs font-bold"
                    >
                      {isOpen ? '▴ Fermer' : '✏ Saisir'}
                    </Btn>
                    <button
                      type="button"
                      onClick={() => setOpenHistoId(histoOpen ? null : row.id)}
                      className="text-[11px] font-semibold text-gray-500 hover:text-ink"
                    >
                      📜 Historique
                    </button>
                    {canDoFinition && (row.qte_fini_stocke || 0) === 0 && (row.qte_livree || 0) === 0 && (
                      <button
                        type="button"
                        disabled={removeFinitionRow.isPending}
                        onClick={() => {
                          if (!window.confirm(`Retirer « ${row.article} » de la liste Finition ?`)) return;
                          removeFinitionRow.mutate({ row, wholeOrder: false });
                        }}
                        className="text-[11px] font-semibold text-gray-400 hover:text-brand disabled:opacity-50"
                        title="Retirer cette ligne de Finition"
                      >
                        ✕ Retirer
                      </button>
                    )}
                  </div>
                </div>

                {/* Tiroir de saisie (ouvert uniquement sur la carte sélectionnée) */}
                {isOpen && (
                  <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-2.5">
                    {canDoFinition && (
                      <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50/40 p-2.5">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                          <div className="col-span-2">
                            <label className="mb-0.5 block text-[10px] font-bold text-gray-600">Chaîne d&apos;origine</label>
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
                            <Input type="number" min={0} value={dr.recue} onChange={(e) => setDraftField(row.id, row, 'recue', e.target.value)} placeholder="0" className="!min-h-[34px] w-full bg-white text-xs font-bold" />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-bold text-gray-700">+ Contrôlées</label>
                            <Input type="number" min={0} value={dr.controlee} onChange={(e) => setDraftField(row.id, row, 'controlee', e.target.value)} placeholder="0" className="!min-h-[34px] w-full bg-white text-xs font-bold" />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-bold text-emerald-900">+ Emballées</label>
                            <Input type="number" min={0} value={dr.emballee} onChange={(e) => setDraftField(row.id, row, 'emballee', e.target.value)} placeholder="0" className="!min-h-[34px] w-full bg-white text-xs font-bold text-emerald-900" />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-bold text-brand">+ Retouche</label>
                            <Input type="number" min={0} value={dr.retouche} onChange={(e) => setDraftField(row.id, row, 'retouche', e.target.value)} placeholder="0" className="!min-h-[34px] w-full bg-white text-xs font-bold text-brand" />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            value={dr.note}
                            onChange={(e) => setDraftField(row.id, row, 'note', e.target.value)}
                            placeholder="Remarque (optionnel)…"
                            className="!min-h-[34px] min-w-[160px] flex-1 bg-white text-xs"
                          />
                          <Btn
                            type="button"
                            variant="orange"
                            disabled={saveFinitionEntry.isPending}
                            onClick={() => saveFinitionEntry.mutate({ row })}
                            className="!min-h-[36px] text-xs font-extrabold"
                          >
                            💾 Enregistrer &amp; Alerter Stock
                          </Btn>
                        </div>
                        {(row.qte_fini_stocke || 0) === 0 && (row.qte_livree || 0) === 0 && (
                          <div className="flex justify-end border-t border-amber-200/60 pt-1.5">
                            <button
                              type="button"
                              disabled={removeFinitionRow.isPending}
                              onClick={() => {
                                const ref = cmd?.reference || row.article;
                                if (!window.confirm(`Retirer toute la commande ${ref} (lignes non stockées/non livrées) de la liste Finition ?`)) return;
                                removeFinitionRow.mutate({ row, wholeOrder: true });
                              }}
                              className="text-[11px] font-semibold text-brand hover:underline disabled:opacity-50"
                            >
                              🗑 Retirer toute la commande {cmd?.reference || ''} de Finition
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {canReceiveStock && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50/40 p-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-bold text-emerald-950">📦 Agent Stock :</span>
                          <Input
                            type="number"
                            min={1}
                            value={dr.stockPris}
                            onChange={(e) => setDraftField(row.id, row, 'stockPris', e.target.value)}
                            placeholder="Qté prise"
                            className="!min-h-[34px] w-24 bg-white text-xs font-bold"
                          />
                          <Btn
                            type="button"
                            variant="green"
                            disabled={stockAction.isPending}
                            onClick={() => stockAction.mutate({ row, mode: 'prendre' })}
                            className="!min-h-[34px] text-xs font-bold"
                          >
                            Prendre → Stock
                          </Btn>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Input
                            type="number"
                            min={1}
                            value={dr.stockExpedie}
                            onChange={(e) => setDraftField(row.id, row, 'stockExpedie', e.target.value)}
                            placeholder="Qté expédiée"
                            className="!min-h-[34px] w-24 bg-white text-xs font-bold"
                          />
                          <Btn
                            type="button"
                            variant="ghost"
                            disabled={stockAction.isPending}
                            onClick={() => stockAction.mutate({ row, mode: 'expedier' })}
                            className="!min-h-[34px] border-emerald-500 bg-white text-xs font-bold text-emerald-900"
                          >
                            🚚 Sortir Expédition
                          </Btn>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {histoOpen && (
                  <div className="flex flex-col gap-1 border-t border-gray-100 pt-2 text-[11px]">
                    {mouvements.length === 0 ? (
                      <span className="text-gray-400">Aucun mouvement enregistré.</span>
                    ) : (
                      mouvements.map((m) => (
                        <div key={m.id} className="flex flex-wrap items-center justify-between gap-1 text-gray-700">
                          <span>
                            <strong>{ACTION_LABELS[m.type_action] ?? m.type_action}</strong> : +{m.quantite} pcs
                            {m.note && <span className="italic text-gray-500"> — {m.note}</span>}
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

          {/* B. Commandes prêtes à réceptionner en Finition (compactes avec photo article) */}
          {showAutoReadyCards && autoReadyCommandes.map(({ cmd, source, chaine, isRdExp }) => {
            const lines = cmd.commande_lignes ?? [];
            const totalPcs = lines.reduce((s, l) => s + (l.quantite || 0), 0);
            const imgUrl = getArticleImage(cmd.id, lines[0]?.articles_referentiel?.nom_officiel || lines[0]?.modeles?.nom, lines[0]?.id, lines[0]?.couleur);

            return (
              <Card key={cmd.id} className="flex items-center gap-3 p-3 text-xs">
                {imgUrl ? (
                  <button
                    type="button"
                    onClick={() => setZoomImg(imgUrl)}
                    className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-200 transition-transform hover:scale-105"
                    title="Agrandir la photo"
                  >
                    <img src={imgUrl} alt={cmd.reference} className="h-full w-full object-cover" />
                  </button>
                ) : (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-dashed border-gray-200 bg-surface text-xl text-gray-400">
                    👕
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                      {cmd.reference}
                    </span>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${isRdExp ? 'bg-purple-100 text-purple-950' : 'bg-blue-50 text-blue-900'}`}>
                      {isRdExp ? '⚡ ' : '🏭 '}{labelChaine(chaine)}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-serif text-sm font-bold text-ink">
                    {cmd.clients?.nom || 'Client'} · <span className="text-brand">{totalPcs} pcs</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-gray-500">
                    {lines.map((l) => `${l.articles_referentiel?.nom_officiel || l.modeles?.nom || 'Article'} (${l.couleur || '—'} ${l.taille || '—'} ×${l.quantite})`).join(' · ')}
                  </div>
                </div>

                {canDoFinition && (
                  <Btn
                    type="button"
                    variant="orange"
                    disabled={initCommandeFinition.isPending}
                    onClick={() => initCommandeFinition.mutate({ cmdId: cmd.id, source, chaine })}
                    className="!min-h-[36px] shrink-0 px-3 text-xs font-bold"
                  >
                    ▶ Contrôle
                  </Btn>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Lightbox zoom photo */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setZoomImg(null)}
        >
          <img
            src={zoomImg}
            alt="Aperçu article"
            className="max-h-[85vh] max-w-full rounded-xl bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
