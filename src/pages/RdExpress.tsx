import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { DESTINATION_LABELS, isRdOrExpress } from '../lib/constants';
import { useCommandeImages } from '../lib/planJour';
import { formatDate } from '../lib/format';
import type { TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ImageThumbs, type PickedImage } from '../components/ImagePicker';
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
      // Si des pièces descendent en finition, elles sont au moins terminées
      if (nextFin > nextFaite) nextFaite = nextFin;
      // Si on réduit le nombre fait en dessous du nombre en finition, on ajuste finition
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
          ? '✔ Commande complète descendue à la finition — Manager notifié !'
          : increasedFin
            ? '✔ Pièces descendues à la finition enregistrées — Manager notifié !'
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
      className={`flex flex-col gap-3 border-l-4 ${
        allFin
          ? 'border-l-green-600 bg-green-50/20'
          : partialFin
            ? 'border-l-blue-600 bg-blue-50/15'
            : 'border-l-brand'
      }`}
    >
      {/* En-tête commande + résumé global */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-serif text-base font-bold text-ink">{commande.clients?.nom || 'Client'}</span>
            <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">{destLabel}</span>
            {allFin ? (
              <span className="rounded bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">
                ✔ Tout en finition ({finPcs}/{totalPcs} pcs)
              </span>
            ) : partialFin ? (
              <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-900">
                Partiel en finition ({finPcs}/{totalPcs} pcs)
              </span>
            ) : allDone ? (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                ✔ Tout fait ({donePcs}/{totalPcs} pcs)
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 text-xs text-gray-500">
            {commande.reference} · {totalPcs} pcs au total
            {commande.date_livraison ? ` · Livraison : ${formatDate(commande.date_livraison)}` : ''}
          </div>
        </div>

        {/* Raccourcis globaux (toute la commande d'un coup) */}
        {lines.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={saveProgress.isPending || allDone}
              onClick={markAllDone}
              className="min-h-[32px] rounded border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
            >
              ✔ Tout terminé
            </button>
            <button
              type="button"
              disabled={saveProgress.isPending || allFin}
              onClick={markAllFinition}
              className="min-h-[32px] rounded border border-green-600 bg-green-600 px-2.5 text-[11px] font-semibold text-white hover:bg-green-700 disabled:opacity-50"
            >
              ✔ Tout en finition
            </button>
          </div>
        )}
      </div>

      {/* Photos commande */}
      {images.length > 0 && <ImageThumbs images={images} />}

      {/* Suivi détaillé par article (partiel ou complet) */}
      {lines.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-gray-200 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
            <span>Détail par article (partiel ou complet)</span>
            <span className="normal-case tracking-normal text-ink">
              Fait : <strong>{donePcs}/{totalPcs}</strong> · En finition : <strong className="text-green-700">{finPcs}/{totalPcs}</strong>
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {lines.map((l) => {
              const d = drafts[l.id] ?? { faite: 0, finition: 0 };
              const lineAllFin = d.finition >= l.quantite;
              const linePartialFin = d.finition > 0 && d.finition < l.quantite;
              const lineAllDone = d.faite >= l.quantite;
              const linePartialDone = d.faite > 0 && d.faite < l.quantite;

              return (
                <div
                  key={l.id}
                  className={`rounded-lg border p-2.5 ${
                    lineAllFin
                      ? 'border-green-300 bg-green-50/50'
                      : linePartialFin
                        ? 'border-blue-300 bg-blue-50/40'
                        : lineAllDone
                          ? 'border-emerald-300 bg-emerald-50/40'
                          : 'border-gray-200 bg-surface/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-ink">
                      <strong className="text-sm">{l.quantite}×</strong>{' '}
                      <span className="font-semibold">{l.modeles?.nom ?? 'Article'}</span>
                      <span className="text-gray-600"> · T. {l.taille}{l.couleur ? ` · ${l.couleur}` : ''}</span>
                    </div>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                        lineAllFin
                          ? 'bg-green-100 text-green-800'
                          : linePartialFin
                            ? 'bg-blue-100 text-blue-900'
                            : lineAllDone
                              ? 'bg-emerald-100 text-emerald-900'
                              : linePartialDone
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {lineAllFin
                        ? `✔ Tout en finition (${d.finition}/${l.quantite})`
                        : linePartialFin
                          ? `Partiel finition (${d.finition}/${l.quantite} pcs)`
                          : lineAllDone
                            ? `✔ Fait (${d.faite}/${l.quantite})`
                            : linePartialDone
                              ? `En cours (${d.faite}/${l.quantite} faites)`
                              : 'À faire'}
                    </span>
                  </div>

                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {/* Quantité terminée */}
                    <div className="flex items-center justify-between gap-2 rounded border border-gray-200 bg-white px-2.5 py-1.5">
                      <span className="text-[11px] font-semibold text-gray-700">Pièces faites</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={l.quantite}
                          value={d.faite}
                          onChange={(e) => updateLineDraft(l, { faite: Number(e.target.value) })}
                          className="w-16 rounded border border-gray-300 px-2 py-1 text-center text-xs font-bold text-ink focus:border-brand focus:outline-none"
                        />
                        <span className="text-xs text-gray-500">/ {l.quantite}</span>
                        <button
                          type="button"
                          onClick={() => updateLineDraft(l, { faite: l.quantite })}
                          className={`rounded border px-2 py-1 text-[10px] font-bold ${
                            lineAllDone
                              ? 'border-emerald-500 bg-emerald-500 text-white'
                              : 'border-gray-200 bg-surface text-ink hover:border-emerald-400'
                          }`}
                        >
                          Tout
                        </button>
                      </div>
                    </div>

                    {/* Quantité descendue à la finition */}
                    <div className="flex items-center justify-between gap-2 rounded border border-gray-200 bg-white px-2.5 py-1.5">
                      <span className="text-[11px] font-semibold text-gray-700">En finition</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={l.quantite}
                          value={d.finition}
                          onChange={(e) => updateLineDraft(l, { finition: Number(e.target.value) })}
                          className="w-16 rounded border border-gray-300 px-2 py-1 text-center text-xs font-bold text-green-800 focus:border-green-600 focus:outline-none"
                        />
                        <span className="text-xs text-gray-500">/ {l.quantite}</span>
                        <button
                          type="button"
                          onClick={() => updateLineDraft(l, { faite: l.quantite, finition: l.quantite })}
                          className={`rounded border px-2 py-1 text-[10px] font-bold ${
                            lineAllFin
                              ? 'border-green-600 bg-green-600 text-white'
                              : 'border-gray-200 bg-surface text-ink hover:border-green-500'
                          }`}
                        >
                          Tout
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {dirty && (
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDrafts(initialDrafts)}
                className="min-h-[38px] rounded border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-600 hover:bg-surface"
              >
                Annuler
              </button>
              <Btn
                type="button"
                disabled={saveProgress.isPending}
                onClick={() => saveProgress.mutate(drafts)}
                className="!min-h-[38px] text-xs"
              >
                {saveProgress.isPending ? 'Enregistrement…' : 'Enregistrer et notifier la finition'}
              </Btn>
            </div>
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
  const [stateFilter, setStateFilter] = useState<'all' | 'a_valider' | 'partiel' | 'finition'>('all');

  const { data: commandes = [], isLoading: loadingCmds } = useQuery({
    queryKey: ['commandes', 'rd_express'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_commande, date_livraison, chaine_production, rd_express_travail_fait, rd_express_finition, clients(nom), commande_lignes(id, taille, couleur, quantite, expedie, rd_express_qte_faite, rd_express_qte_finition, modeles(nom))')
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
      <PageTitle>R&amp;D &amp; Chaîne Express</PageTitle>

      <Card className="p-3 text-xs text-gray-600">
        Indiquez pour chaque article le <strong>nombre de pièces terminées</strong> (ou cliquez sur <strong>Tout</strong>) et les pièces <strong>descendues à la finition</strong>. Le Manager est automatiquement notifié pour chaque envoi partiel ou complet en finition.
      </Card>

      {/* Recherche & filtres */}
      <div className="flex flex-col gap-2">
        <Input
          type="search"
          placeholder="Rechercher commande, client, article…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!min-h-[42px] text-xs"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {([
              ['all', 'Toutes'],
              ['rd', 'R&D'],
              ['chaine_express', 'Chaîne Express'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setDestFilter(v)}
                className={`min-h-[34px] rounded-full border px-3 text-xs font-semibold ${
                  destFilter === v ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ['all', 'Tous'],
              ['a_valider', 'En cours'],
              ['partiel', 'Partiel finition'],
              ['finition', '✔ Tout finition'],
            ] as const).map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setStateFilter(v)}
                className={`min-h-[34px] rounded-full border px-3 text-xs font-semibold ${
                  stateFilter === v ? 'border-ink bg-ink text-white' : 'border-gray-200 bg-white text-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? (
        <Spinner />
      ) : totalCount === 0 ? (
        <Empty text="Aucune commande ou lot assigné à R&D / Chaîne Express." />
      ) : (
        <div className="flex flex-col gap-3">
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
                className={`flex flex-col gap-3 border-l-4 ${done ? 'border-l-green-600 bg-green-50/20' : 'border-l-brand'}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base font-bold text-ink">{t.titre}</span>
                      <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                        {destLabel}
                      </span>
                      {done && (
                        <span className="rounded bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">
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
                </div>

                {imgs.length > 0 && (
                  <ImageThumbs
                    images={imgs.map((im) => ({
                      source: im.source,
                      url: im.url,
                      titre: im.titre,
                      produit_url: im.produit_url,
                    }))}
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
