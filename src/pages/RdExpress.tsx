import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { DESTINATION_LABELS, isRdOrExpress } from '../lib/constants';
import { useCommandeImages } from '../lib/planJour';
import { formatDate } from '../lib/format';
import type { TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ClearArticleImages, type PickedImage } from '../components/ImagePicker';
import { PrintFicheBtn } from '../components/FicheTenuePro';
import { HighlightedNotesBlock, LastUpdateBadge } from '../components/CommandeNotesAndUpdate';
import { useToast } from '../components/Toast';

interface RdExpressLigne {
  id: string;
  taille: string;
  couleur: string;
  quantite: number;
  expedie: boolean;
  rd_express_qte_faite: number;
  rd_express_qte_finition: number;
  modeles?: { nom: string } | null;
}

interface RdExpressCommande {
  id: string;
  reference: string;
  date_commande: string;
  date_livraison: string | null;
  chaine_production: string | null;
  rd_express_travail_fait: boolean;
  rd_express_finition: boolean;
  notes?: string | null;
  last_update_at?: string | null;
  last_update_by?: string | null;
  last_update_role?: string | null;
  last_update_summary?: string | null;
  clients?: { nom: string } | null;
  commande_lignes?: RdExpressLigne[];
}

interface LineDraft {
  faite: number;
  finition: number;
}

function clampQty(val: number, max: number) {
  if (!Number.isFinite(val) || val < 0) return 0;
  return Math.min(Math.round(val), max);
}

function QtyStepper({
  label,
  value,
  max,
  accent,
  onChange,
  onAll,
}: {
  label: string;
  value: number;
  max: number;
  accent: 'emerald' | 'green';
  onChange: (next: number) => void;
  onAll: () => void;
}) {
  const isFull = value >= max && max > 0;
  const activeAllCls =
    accent === 'green'
      ? 'border-green-600 bg-green-600 text-white'
      : 'border-emerald-600 bg-emerald-600 text-white';

  return (
    <div className="flex flex-col gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{label}</span>
        <span className="text-[11px] font-bold text-ink">
          {value} <span className="font-normal text-gray-400">/ {max}</span>
        </span>
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(value - 1)}
          disabled={value <= 0}
          aria-label={`Diminuer ${label}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-200 bg-surface text-sm font-bold text-ink hover:border-gray-400 disabled:opacity-35"
        >
          −
        </button>
        <input
          type="number"
          min={0}
          max={max}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-8 w-full min-w-[44px] rounded border border-gray-200 bg-white px-1 text-center text-xs font-bold text-ink focus:border-brand focus:outline-none"
        />
        <button
          type="button"
          onClick={() => onChange(value + 1)}
          disabled={value >= max}
          aria-label={`Augmenter ${label}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-200 bg-surface text-sm font-bold text-ink hover:border-gray-400 disabled:opacity-35"
        >
          +
        </button>
        <button
          type="button"
          onClick={onAll}
          className={`h-8 shrink-0 rounded border px-2 text-[11px] font-bold transition-colors ${
            isFull ? activeAllCls : 'border-gray-200 bg-surface text-ink hover:border-gray-400'
          }`}
        >
          Tout
        </button>
      </div>
    </div>
  );
}

function CommandeRdCard({
  commande,
  images,
  onSaved,
}: {
  commande: RdExpressCommande;
  images: PickedImage[];
  onSaved: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const lines = commande.commande_lignes ?? [];

  const initialDrafts = useMemo(() => {
    const out: Record<string, LineDraft> = {};
    for (const l of lines) {
      out[l.id] = {
        faite: Number(l.rd_express_qte_faite ?? 0),
        finition: Number(l.rd_express_qte_finition ?? 0),
      };
    }
    return out;
  }, [lines]);

  const [drafts, setDrafts] = useState<Record<string, LineDraft>>(initialDrafts);

  useEffect(() => {
    setDrafts(initialDrafts);
  }, [initialDrafts]);

  const dirty = useMemo(() => {
    for (const l of lines) {
      const d = drafts[l.id];
      if (!d) continue;
      if (d.faite !== Number(l.rd_express_qte_faite ?? 0) || d.finition !== Number(l.rd_express_qte_finition ?? 0)) {
        return true;
      }
    }
    return false;
  }, [lines, drafts]);

  const totalPcs = lines.reduce((s, l) => s + l.quantite, 0);
  const donePcs = lines.reduce((s, l) => s + (drafts[l.id]?.faite ?? 0), 0);
  const finPcs = lines.reduce((s, l) => s + (drafts[l.id]?.finition ?? 0), 0);
  const donePct = totalPcs > 0 ? Math.round((donePcs / totalPcs) * 100) : 0;
  const finPct = totalPcs > 0 ? Math.round((finPcs / totalPcs) * 100) : 0;

  const allDone = totalPcs > 0 ? donePcs >= totalPcs : Boolean(commande.rd_express_travail_fait);
  const allFin = totalPcs > 0 ? finPcs >= totalPcs : Boolean(commande.rd_express_finition);
  const partialFin = !allFin && finPcs > 0;
  const destLabel = commande.chaine_production
    ? (DESTINATION_LABELS[commande.chaine_production] ?? commande.chaine_production)
    : '';

  const updateLineDraft = (line: RdExpressLigne, patch: Partial<LineDraft>) => {
    setDrafts((prev) => {
      const cur = prev[line.id] ?? { faite: 0, finition: 0 };
      const nextFin = patch.finition !== undefined ? clampQty(patch.finition, line.quantite) : cur.finition;
      let nextFaite = patch.faite !== undefined ? clampQty(patch.faite, line.quantite) : cur.faite;
      if (nextFin > nextFaite) nextFaite = nextFin;
      const finalFin = Math.min(nextFin, nextFaite);
      return {
        ...prev,
        [line.id]: { faite: nextFaite, finition: finalFin },
      };
    });
  };

  const saveProgress = useMutation({
    mutationFn: async (targetDrafts: Record<string, LineDraft>) => {
      let increasedFin = false;
      for (const l of lines) {
        const d = targetDrafts[l.id] ?? { faite: 0, finition: 0 };
        const prevFaite = Number(l.rd_express_qte_faite ?? 0);
        const prevFin = Number(l.rd_express_qte_finition ?? 0);
        if (d.faite !== prevFaite || d.finition !== prevFin) {
          if (d.finition > prevFin) increasedFin = true;
          const { error } = await supabase
            .from('commande_lignes')
            .update({
              rd_express_qte_faite: d.faite,
              rd_express_qte_finition: d.finition,
            })
            .eq('id', l.id);
          if (error) throw new Error(error.message);
        }
      }

      const nextAllDone = lines.length > 0
        ? lines.every((l) => (targetDrafts[l.id]?.faite ?? 0) >= l.quantite)
        : Boolean(commande.rd_express_travail_fait);
      const nextAllFin = lines.length > 0
        ? lines.every((l) => (targetDrafts[l.id]?.finition ?? 0) >= l.quantite)
        : Boolean(commande.rd_express_finition);

      const { error: cmdErr } = await supabase
        .from('commandes')
        .update({
          rd_express_travail_fait: nextAllDone,
          rd_express_finition: nextAllFin,
        })
        .eq('id', commande.id);
      if (cmdErr) throw new Error(cmdErr.message);

      return { increasedFin, nextAllFin };
    },
    onSuccess: ({ increasedFin, nextAllFin }) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      onSaved(
        nextAllFin
          ? '✔ Commande complète descendue à la finition — Ordo notifié !'
          : increasedFin
            ? '✔ Envoi partiel à la finition enregistré — Ordo notifié !'
            : 'Avancement enregistré ✔',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const markAllDone = () => {
    const next: Record<string, LineDraft> = {};
    for (const l of lines) {
      next[l.id] = { faite: l.quantite, finition: drafts[l.id]?.finition ?? 0 };
    }
    setDrafts(next);
    saveProgress.mutate(next);
  };

  const markAllFinition = () => {
    const next: Record<string, LineDraft> = {};
    for (const l of lines) {
      next[l.id] = { faite: l.quantite, finition: l.quantite };
    }
    setDrafts(next);
    saveProgress.mutate(next);
  };

  return (
    <Card
      id={`fiche-rd-${commande.id}`}
      className={`fiche-card overflow-hidden !p-0 border-l-4 ${
        allFin
          ? 'border-l-green-600'
          : partialFin
            ? 'border-l-blue-600'
            : 'border-l-brand'
      }`}
    >
      {/* ZONE 1 : En-tête commande + barre de progression */}
      <div className="flex flex-col gap-3 border-b border-gray-200 bg-surface/50 px-4 py-3.5">
        <LastUpdateBadge
          at={commande.last_update_at}
          by={commande.last_update_by}
          role={commande.last_update_role}
          summary={commande.last_update_summary}
        />
        <HighlightedNotesBlock commandeId={commande.id} legacyNote={commande.notes} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-serif text-lg font-bold text-ink">{commande.clients?.nom || 'Client'}</h3>
              <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">
                {destLabel}
              </span>
              {allFin ? (
                <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-[11px] font-bold text-green-800">
                  ✔ Tout en finition
                </span>
              ) : partialFin ? (
                <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-blue-900">
                  Partiel en finition
                </span>
              ) : allDone ? (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                  ✔ Fait · En attente finition
                </span>
              ) : (
                <span className="rounded-full bg-gray-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-gray-700">
                  En cours
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500">
              <span className="font-mono font-medium text-gray-700">{commande.reference}</span>
              <span>· {totalPcs} pcs ({lines.length} article{lines.length > 1 ? 's' : ''})</span>
              {commande.date_livraison && (
                <span>· Livraison : <strong className="text-ink">{formatDate(commande.date_livraison)}</strong></span>
              )}
            </div>
          </div>

          <div className="no-print shrink-0">
            <PrintFicheBtn cardId={`fiche-rd-${commande.id}`} label="🖨 Imprimer fiche" />
          </div>
        </div>

        {images.length > 0 && (
          <ClearArticleImages
            images={images}
            title={`${commande.reference} — ${commande.clients?.nom || 'Client'} (${destLabel})`}
            label="🖼 Photos de l’article (haute clarté · imprimables)"
            printable
          />
        )}

        {/* Barre de progression double : Fait (émeraude clair) + Finition (vert foncé) */}
        {totalPcs > 0 && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-gray-600">
                Travail fait : <strong className="text-ink">{donePcs}/{totalPcs} pcs</strong> ({donePct}%)
              </span>
              <span className="text-green-700">
                Descendu finition : <strong>{finPcs}/{totalPcs} pcs</strong> ({finPct}%)
              </span>
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-gray-200">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-amber-400 transition-all duration-300"
                style={{ width: `${donePct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-green-600 transition-all duration-300"
                style={{ width: `${finPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* ZONE 2 : Liste structurée des articles */}
      {lines.length > 0 && (
        <div className="divide-y divide-gray-100 bg-white">
          {lines.map((l) => {
            const d = drafts[l.id] ?? { faite: 0, finition: 0 };
            const lineAllFin = d.finition >= l.quantite;
            const linePartialFin = d.finition > 0 && d.finition < l.quantite;
            const lineAllDone = d.faite >= l.quantite;

            return (
              <div
                key={l.id}
                className={`flex flex-col gap-2.5 px-4 py-3 ${
                  lineAllFin ? 'bg-green-50/35' : linePartialFin ? 'bg-blue-50/25' : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded bg-ink px-1.5 text-xs font-bold text-white">
                      {l.quantite}×
                    </span>
                    <span className="text-sm font-semibold text-ink">{l.modeles?.nom ?? 'Article'}</span>
                    <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-medium text-gray-700">
                      T. {l.taille}
                    </span>
                    {l.couleur && (
                      <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-medium text-gray-700">
                        {l.couleur}
                      </span>
                    )}
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      lineAllFin
                        ? 'bg-green-100 text-green-800'
                        : linePartialFin
                          ? 'bg-blue-100 text-blue-900'
                          : lineAllDone
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {lineAllFin
                      ? '✔ Tout en finition'
                      : linePartialFin
                        ? `${d.finition}/${l.quantite} en finition`
                        : lineAllDone
                          ? '✔ Fait'
                          : d.faite > 0
                            ? `${d.faite}/${l.quantite} faites`
                            : 'À faire'}
                  </span>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <QtyStepper
                    label="Pièces faites"
                    value={d.faite}
                    max={l.quantite}
                    accent="emerald"
                    onChange={(v) => updateLineDraft(l, { faite: v })}
                    onAll={() => updateLineDraft(l, { faite: l.quantite })}
                  />
                  <QtyStepper
                    label="Descendues finition"
                    value={d.finition}
                    max={l.quantite}
                    accent="green"
                    onChange={(v) => updateLineDraft(l, { finition: v })}
                    onAll={() => updateLineDraft(l, { faite: l.quantite, finition: l.quantite })}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ZONE 3 : Pied de carte — Raccourcis globaux + Enregistrement */}
      {lines.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-surface/40 px-4 py-2.5">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={saveProgress.isPending || allDone}
              onClick={markAllDone}
              className="min-h-[34px] rounded border border-gray-300 bg-white px-2.5 text-xs font-semibold text-ink hover:border-emerald-500 hover:text-emerald-800 disabled:opacity-40"
            >
              Tout marquer fait
            </button>
            <button
              type="button"
              disabled={saveProgress.isPending || allFin}
              onClick={markAllFinition}
              className="min-h-[34px] rounded border border-green-600 bg-green-600 px-2.5 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-40"
            >
              ✔ Tout descendre en finition
            </button>
          </div>

          {dirty ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDrafts(initialDrafts)}
                className="min-h-[36px] rounded border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-600 hover:bg-surface"
              >
                Annuler
              </button>
              <Btn
                type="button"
                disabled={saveProgress.isPending}
                onClick={() => saveProgress.mutate(drafts)}
                className="!min-h-[36px] text-xs"
              >
                {saveProgress.isPending ? 'Enregistrement…' : 'Enregistrer & notifier'}
              </Btn>
            </div>
          ) : (
            <span className="text-[11px] font-medium text-gray-400">✔ À jour</span>
          )}
        </div>
      )}
    </Card>
  );
}

export default function RdExpress() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [destFilter, setDestFilter] = useState<'all' | 'rd' | 'chaine_express'>('all');
  const [stateFilter, setStateFilter] = useState<'all' | 'a_valider' | 'partiel' | 'finition'>('a_valider');

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'rd_express'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, chaine_production, rd_express_travail_fait, rd_express_finition, notes, last_update_at, last_update_by, last_update_role, last_update_summary, clients(nom), commande_lignes(id, taille, couleur, quantite, expedie, rd_express_qte_faite, rd_express_qte_finition, modeles(nom))')
        .in('chaine_production', ['rd', 'chaine_express'])
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw error;
      return (data ?? []) as unknown as RdExpressCommande[];
    },
  });

  const { data: etiqTasks = [], isLoading: loadingTasks } = useQuery({
    queryKey: ['taches_jour', 'rd_express_standalone'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_jour')
        .select('id, date, titre, modele, statut, commande_id, tache_details(*), task_images(*)')
        .eq('role_cible', 'etiquetage')
        .is('commande_id', null)
        .order('date', { ascending: false })
        .limit(100);
      if (error) return [] as TacheJour[];
      return ((data ?? []) as unknown as TacheJour[]).filter((t) =>
        isRdOrExpress(t.tache_details?.extras?.etiquetage_destination),
      );
    },
  });

  const cmdIds = useMemo(() => commandes.map((c) => c.id), [commandes]);
  const { data: imagesByCmd } = useCommandeImages(cmdIds);

  const toggleStandaloneTask = useMutation({
    mutationFn: async ({
      task,
      patch,
    }: {
      task: TacheJour;
      patch: Record<string, string>;
    }) => {
      const prevExtras = task.tache_details?.extras ?? {};
      const nextExtras = { ...prevExtras, ...patch };
      const { error } = await supabase
        .from('tache_details')
        .update({ extras: nextExtras })
        .eq('tache_id', task.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast('Statut mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // KPIs & compteurs en direct
  const stats = useMemo(() => {
    let aValider = 0;
    let partiel = 0;
    let finition = 0;
    let totalPcs = 0;
    let donePcs = 0;
    let finPcs = 0;

    for (const c of commandes) {
      if (destFilter !== 'all' && c.chaine_production !== destFilter) continue;
      const lines = c.commande_lignes ?? [];
      const tot = lines.reduce((s, l) => s + l.quantite, 0);
      const dn = lines.reduce((s, l) => s + Number(l.rd_express_qte_faite ?? 0), 0);
      const fn = lines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
      totalPcs += tot;
      donePcs += dn;
      finPcs += fn;

      const isFullFin = tot > 0 ? fn >= tot : Boolean(c.rd_express_finition);
      const isPartial = !isFullFin && fn > 0;
      if (isFullFin) finition += 1;
      else {
        aValider += 1;
        if (isPartial) partiel += 1;
      }
    }

    return { aValider, partiel, finition, all: aValider + finition, totalPcs, donePcs, finPcs };
  }, [commandes, destFilter]);

  const filteredCmds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return commandes.filter((c) => {
      if (destFilter !== 'all' && c.chaine_production !== destFilter) return false;
      const lines = c.commande_lignes ?? [];
      const total = lines.reduce((s, l) => s + l.quantite, 0);
      const fin = lines.reduce((s, l) => s + Number(l.rd_express_qte_finition ?? 0), 0);
      const isFullFin = total > 0 ? fin >= total : Boolean(c.rd_express_finition);
      const isPartial = !isFullFin && fin > 0;
      if (stateFilter === 'finition' && !isFullFin) return false;
      if (stateFilter === 'partiel' && !isPartial) return false;
      if (stateFilter === 'a_valider' && isFullFin) return false;
      if (!q) return true;
      const hay = `${c.reference} ${c.clients?.nom ?? ''} ${lines.map((l) => `${l.modeles?.nom ?? ''} ${l.couleur} ${l.taille}`).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [commandes, search, destFilter, stateFilter]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return etiqTasks.filter((t) => {
      const ex = t.tache_details?.extras ?? {};
      const dest = ex.etiquetage_destination;
      const fin = ex.rd_express_finition === '1';
      if (destFilter !== 'all' && dest !== destFilter) return false;
      if (stateFilter === 'finition' && !fin) return false;
      if (stateFilter === 'partiel') return false;
      if (stateFilter === 'a_valider' && fin) return false;
      if (!q) return true;
      return `${t.titre} ${t.modele} ${ex.etiquetage_operateur ?? ''}`.toLowerCase().includes(q);
    });
  }, [etiqTasks, search, destFilter, stateFilter]);

  const isLoading = loadingCmds || loadingTasks;
  const totalCount = filteredCmds.length + filteredTasks.length;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Poste R&amp;D &amp; Chaîne Express</PageTitle>

      {/* Bandeau KPIs */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-lg border border-gray-200 bg-white p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">À traiter</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-brand">{stats.aValider}</span>
            <span className="text-xs text-gray-500">cmd{stats.aValider > 1 ? 's' : ''}</span>
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 bg-white p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Pièces faites</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-ink">{stats.donePcs}</span>
            <span className="text-xs text-gray-500">/ {stats.totalPcs}</span>
          </div>
        </div>
        <div className="rounded-lg border border-green-200 bg-green-50/40 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-green-800">En finition</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-green-700">{stats.finPcs}</span>
            <span className="text-xs text-green-700/75">/ {stats.totalPcs}</span>
          </div>
        </div>
      </div>

      {/* Barre de filtres propre */}
      <Card className="flex flex-col gap-2.5 p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            type="search"
            placeholder="Rechercher client, référence, article…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!min-h-[40px] flex-1 text-xs"
          />
          <div className="inline-flex rounded-lg border border-gray-200 bg-surface p-0.5">
            {([
              ['all', 'Toutes'],
              ['rd', 'R&D'],
              ['chaine_express', 'Chaîne Express'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setDestFilter(v)}
                className={`min-h-[34px] rounded-md px-3 text-xs font-semibold transition-colors ${
                  destFilter === v ? 'bg-brand text-white shadow-sm' : 'text-ink hover:bg-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-gray-100 pt-2">
          {([
            ['a_valider', `À traiter (${stats.aValider})`],
            ['partiel', `Partiel finition (${stats.partiel})`],
            ['finition', `✔ Tout finition (${stats.finition})`],
            ['all', `Toutes (${stats.all})`],
          ] as const).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              onClick={() => setStateFilter(v)}
              className={`min-h-[32px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                stateFilter === v ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </Card>

      {isLoading ? (
        <Spinner />
      ) : totalCount === 0 ? (
        <Empty text="Aucune commande dans cette vue." />
      ) : (
        <div className="flex flex-col gap-4">
          {filteredCmds.map((c) => (
            <CommandeRdCard
              key={c.id}
              commande={c}
              images={(imagesByCmd?.[c.id] ?? []).map((im) => ({
                source: im.source,
                url: im.url,
                titre: im.titre,
                produit_url: im.produit_url,
              }))}
              onSaved={(msg) => toast(msg, 'ok')}
            />
          ))}

          {filteredTasks.map((t) => {
            const ex = t.tache_details?.extras ?? {};
            const dest = ex.etiquetage_destination ?? '';
            const destLabel = DESTINATION_LABELS[dest] ?? dest;
            const fait = ex.rd_express_travail_fait === '1';
            const fin = ex.rd_express_finition === '1';
            const done = fait && fin;
            const qteTotal = Number(ex.qte_etiquetee || t.tache_details?.quantite_prevue || 0);
            const imgs = t.task_images ?? [];
            return (
              <Card
                key={t.id}
                id={`fiche-rd-task-${t.id}`}
                className={`fiche-card flex flex-col gap-3 border-l-4 ${done ? 'border-l-green-600 bg-green-50/20' : 'border-l-brand'}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base font-bold text-ink">{t.titre}</span>
                      <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                        {destLabel}
                      </span>
                      {done && (
                        <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-[11px] font-bold text-green-800">
                          ✔ Descendu en finition
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-gray-500">
                      Lot étiquetage · {formatDate(t.date)}
                      {qteTotal > 0 ? ` · ${qteTotal} pcs` : ''}
                      {ex.etiquetage_operateur ? ` · Étiqueté par ${ex.etiquetage_operateur}` : ''}
                    </div>
                  </div>
                  <div className="no-print shrink-0">
                    <PrintFicheBtn cardId={`fiche-rd-task-${t.id}`} label="🖨 Imprimer" />
                  </div>
                </div>

                {imgs.length > 0 && (
                  <ClearArticleImages
                    images={imgs.map((im) => ({
                      source: im.source,
                      url: im.url,
                      titre: im.titre,
                      produit_url: im.produit_url,
                    }))}
                    title={`${t.titre} (${destLabel})`}
                    label="🖼 Photos de l’article (haute clarté · imprimables)"
                    printable
                  />
                )}

                <div className="grid gap-2 border-t border-gray-200 pt-3 sm:grid-cols-2">
                  <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                    fait ? 'border-emerald-400 bg-emerald-50 text-emerald-900' : 'border-gray-200 bg-surface text-ink'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={toggleStandaloneTask.isPending}
                      checked={fait}
                      onChange={(e) =>
                        toggleStandaloneTask.mutate({
                          task: t,
                          patch: { rd_express_travail_fait: e.target.checked ? '1' : '' },
                        })
                      }
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span>Travail terminé</span>
                  </label>

                  <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                    fin ? 'border-green-500 bg-green-50 text-green-900' : 'border-gray-200 bg-surface text-ink'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={toggleStandaloneTask.isPending}
                      checked={fin}
                      onChange={(e) =>
                        toggleStandaloneTask.mutate({
                          task: t,
                          patch: {
                            rd_express_finition: e.target.checked ? '1' : '',
                            ...(e.target.checked ? { rd_express_travail_fait: '1' } : {}),
                          },
                        })
                      }
                      className="h-4 w-4 accent-green-600"
                    />
                    <span>Pièce descendue à la finition</span>
                  </label>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
