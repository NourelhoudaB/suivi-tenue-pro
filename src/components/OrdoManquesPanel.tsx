import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useProfiles } from '../lib/queries';
import { shiftDate, todayDateStr } from '../lib/planJour';
import { formatDate, formatDateTime } from '../lib/format';
import type { DemandeManqueOrdo, DemandeManqueStatut } from '../lib/types';
import { Btn, Input, Select } from './ui';
import { recordLastUpdate } from './CommandeNotesAndUpdate';
import { useToast } from './Toast';

type DecisionKind = 'fournisseur' | 'reassort_traceur' | 'envoye_modeliste' | 'autre';

const DECISION_LABELS: Record<DemandeManqueStatut, string> = {
  en_attente: '⏳ En attente de décision Ordo',
  fournisseur: '📞 Appel fournisseur',
  reassort_traceur: '📐 Réassort stock → Traceur',
  envoye_modeliste: '✂ Envoyé au Modéliste',
  autre: '📝 Autre décision',
  resolu_production: '✔ Résolu (reçu de production)',
  resolu_fournisseur: '✔ Résolu (reçu fournisseur)',
  resolu_stock: '✔ Résolu (disponible stock)',
  resolu_autre: '✔ Résolu (stock mis à jour)',
};

export function OrdoManquesPanel() {
  const { session, hasAnyRole } = useAuth();
  const canDeleteOrGroup = hasAnyRole(['responsable', 'ordo']);
  const qc = useQueryClient();
  const toast = useToast();
  const { data: profils = [] } = useProfiles();

  const [open, setOpen] = useState(true);
  const [viewMode, setViewMode] = useState<'list' | 'grouped'>('list');
  const [showDecided, setShowDecided] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeBatch, setActiveBatch] = useState<DemandeManqueOrdo[] | null>(null);
  const [decision, setDecision] = useState<DecisionKind>('fournisseur');
  const [qteDraft, setQteDraft] = useState('');
  const [targetDate, setTargetDate] = useState(() => todayDateStr());
  const [modelisteId, setModelisteId] = useState('');
  const [noteDraft, setNoteDraft] = useState('');

  const modelistes = useMemo(
    () => profils.filter((p) => p.actif && p.role === 'modeliste'),
    [profils],
  );

  const { data: demandes = [] } = useQuery({
    queryKey: ['demandes_manque_ordo'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('demandes_manque_ordo')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(150);
      if (error) return [] as DemandeManqueOrdo[];
      return (data ?? []) as DemandeManqueOrdo[];
    },
  });

  const pending = useMemo(() => demandes.filter((d) => d.statut === 'en_attente'), [demandes]);
  const decided = useMemo(() => demandes.filter((d) => d.statut !== 'en_attente'), [demandes]);

  const groupedByArticle = useMemo(() => {
    const map = new Map<string, {
      key: string;
      article: string;
      couleur: string;
      taille: string;
      totalManquant: number;
      items: DemandeManqueOrdo[];
    }>();
    for (const d of pending) {
      const k = `${d.article.trim().toLowerCase()}|${d.couleur.trim().toLowerCase()}|${d.taille.trim().toLowerCase()}`;
      const cur = map.get(k);
      if (cur) {
        cur.totalManquant += d.qte_manquante;
        cur.items.push(d);
      } else {
        map.set(k, {
          key: k,
          article: d.article,
          couleur: d.couleur,
          taille: d.taille,
          totalManquant: d.qte_manquante,
          items: [d],
        });
      }
    }
    return [...map.values()].sort((a, b) => b.totalManquant - a.totalManquant);
  }, [pending]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  function openDecisionFor(items: DemandeManqueOrdo[]) {
    const total = items.reduce((s, x) => s + x.qte_manquante, 0);
    setActiveBatch(items);
    setDecision('fournisseur');
    setQteDraft(String(total));
    setTargetDate(todayDateStr());
    setModelisteId(modelistes[0]?.id ?? '');
    setNoteDraft('');
  }

  const deleteManques = useMutation({
    mutationFn: async (ids: string[]) => {
      if (!ids.length) return;
      const { error } = await supabase.from('demandes_manque_ordo').delete().in('id', ids);
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, ids) => {
      qc.invalidateQueries({ queryKey: ['demandes_manque_ordo'] });
      setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
      setActiveBatch((prev) => (prev ? prev.filter((x) => !ids.includes(x.id)) : null));
      toast(ids.length > 1 ? `${ids.length} manques supprimés ✔` : 'Manque supprimé ✔', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const applyDecision = useMutation({
    mutationFn: async (items: DemandeManqueOrdo[]) => {
      if (!items.length) return;
      const totalManq = items.reduce((s, x) => s + x.qte_manquante, 0);
      const qte = Math.max(1, parseInt(qteDraft || String(totalManq), 10) || totalManq);
      const note = noteDraft.trim();
      const isGrouped = items.length > 1;
      const first = items[0];

      if (decision === 'envoye_modeliste' && !modelisteId) {
        throw new Error('Sélectionnez le modéliste spécifique à qui accorder cette création');
      }
      if (decision === 'autre' && !note) {
        throw new Error('Précisez votre décision dans la note');
      }

      const groupeId = isGrouped && typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : null;

      let tacheCreeeId: string | null = null;
      const uniqueArticles = [...new Set(items.map((x) => x.article))];
      const uniqueRefs = [...new Set(items.map((x) => x.commande_ref).filter(Boolean))];
      const uniqueClients = [...new Set(items.map((x) => x.client_nom).filter(Boolean))];
      const labelInfo = isGrouped
        ? items
            .map((x) => `${x.article}${x.couleur ? ` ${x.couleur}` : ''}${x.taille ? ` T.${x.taille}` : ''} (${x.qte_manquante})`)
            .join(' + ')
        : `${first.article}${first.couleur ? ` · ${first.couleur}` : ''}${first.taille ? ` · T.${first.taille}` : ''}`;

      if (decision === 'fournisseur') {
        const { error: rpcErr } = await supabase.rpc('envoyer_alerte_fournisseur', {
          p_article: labelInfo,
          p_quantite: qte,
          p_commande_ref: uniqueRefs.join(', ') || null,
          p_note: note || `Décision Ordo${isGrouped ? ' (groupée)' : ''} sur manque stock (${totalManq} pcs manquantes)`,
        });
        if (rpcErr) throw new Error(rpcErr.message);
      } else if (decision === 'reassort_traceur' || decision === 'envoye_modeliste') {
        const isMod = decision === 'envoye_modeliste';
        const titreBase = isGrouped
          ? `${isMod ? 'Création / Manques groupés' : 'Réassort groupé'} : ${uniqueArticles.join(' + ')} — ${qte} pcs`
          : `${isMod ? 'Création / Manque' : 'Réassort stock'} : ${first.article} (${first.taille || '—'} · ${first.couleur || '—'}) — ${qte} pcs`;

        const { data: tache, error: tErr } = await supabase
          .from('taches_jour')
          .insert({
            date: targetDate || todayDateStr(),
            role_cible: isMod ? 'modeliste' : 'traceur',
            assigne_a: isMod ? modelisteId : null,
            commande_id: items.length === 1 ? first.commande_id : (uniqueRefs.length === 1 ? first.commande_id : null),
            modele: uniqueArticles.join(' + '),
            titre: titreBase,
            instructions: [
              `Décision Ordo${isGrouped ? ` (${items.length} manques groupés)` : ''} — qté lancée : ${qte} pcs`,
              uniqueRefs.length ? `Commandes : ${uniqueRefs.join(', ')}${uniqueClients.length ? ` (${uniqueClients.join(', ')})` : ''}` : '',
              isGrouped ? `Détail : ${labelInfo}` : '',
              note,
            ].filter(Boolean).join(' · '),
            priorite: 'haute',
            statut: 'a_faire',
            origine: 'manuelle',
            origine_note: `Décision Ordo${isGrouped ? ' groupée' : ''} · ${uniqueRefs.join(', ') || first.article}`,
            type_travail: 'fabrication',
          })
          .select('id')
          .single();
        if (tErr) throw new Error(tErr.message);
        tacheCreeeId = tache?.id ?? null;

        if (tacheCreeeId) {
          const taillesAgg = items.map((d) => ({
            taille: `${d.taille || 'Std'}${d.couleur ? ` (${d.couleur})` : ''}`,
            quantite: items.length === 1 ? qte : d.qte_manquante,
          }));
          const { error: detErr } = await supabase.from('tache_details').insert({
            tache_id: tacheCreeeId,
            tissu_couleur: [...new Set(items.map((x) => x.couleur).filter(Boolean))].join(', '),
            tailles: taillesAgg,
            quantite_prevue: qte,
            extras: {
              client_nom: uniqueClients.join(', '),
              commande_ref: uniqueRefs.join(', '),
              commande_ligne_id: items.length === 1 ? (first.commande_ligne_id ?? '') : '',
              ...(isMod ? {} : { reassort_stock: '1' }),
            },
          });
          if (detErr) throw new Error(detErr.message);
        }

        const ligneIds = items.map((x) => x.commande_ligne_id).filter(Boolean) as string[];
        if (ligneIds.length > 0) {
          await supabase
            .from('commande_lignes')
            .update({ statut_ligne: isMod ? 'en_production' : 'reassort_en_cours' })
            .in('id', ligneIds);
        }
      }

      const ids = items.map((x) => x.id);
      const { error: upErr } = await supabase
        .from('demandes_manque_ordo')
        .update({
          statut: decision,
          qte_decision: qte,
          decision_note: note,
          groupe_id: groupeId,
          assigned_modeliste_id: decision === 'envoye_modeliste' ? modelisteId : null,
          tache_creee_id: tacheCreeeId,
          decided_by: session?.user.id ?? null,
          decided_at: new Date().toISOString(),
        })
        .in('id', ids);
      if (upErr) throw new Error(upErr.message);

      const modName = decision === 'envoye_modeliste'
        ? modelistes.find((m) => m.id === modelisteId)?.full_name ?? 'Modéliste'
        : '';
      const notifiedCmds = new Set<string>();
      for (const d of items) {
        if (d.commande_id && !notifiedCmds.has(d.commande_id)) {
          notifiedCmds.add(d.commande_id);
          await recordLastUpdate(
            d.commande_id,
            tacheCreeeId,
            `Ordo : ${DECISION_LABELS[decision]}${modName ? ` (${modName})` : ''} — ${qte} pcs ${d.article}${isGrouped ? ' (groupé)' : ''}${note ? ` · ${note}` : ''}`,
          );
        }
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['demandes_manque_ordo'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commande_lignes'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setActiveBatch(null);
      setSelectedIds([]);
      setNoteDraft('');
      setModelisteId('');
      toast('Décision Ordo enregistrée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (demandes.length === 0) return null;

  const selectedPending = pending.filter((d) => selectedIds.includes(d.id));
  const selectedTotalPcs = selectedPending.reduce((s, d) => s + d.qte_manquante, 0);

  return (
    <section
      aria-label="Manques stock à arbitrer par Ordo"
      className="rounded-2xl border-2 border-red-300 bg-red-50/50 p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 text-left"
        >
          <span className="text-base font-bold text-brand">{open ? '▾' : '▸'}</span>
          <h2 className="font-serif text-base font-extrabold text-ink sm:text-lg">
            ⚠ Manques stock à décider (Ordo)
          </h2>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${pending.length > 0 ? 'bg-brand text-white' : 'bg-gray-200 text-gray-700'}`}>
            {pending.length} en attente
          </span>
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {open && pending.length > 1 && (
            <div className="inline-flex rounded-lg border border-red-200 bg-white p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`rounded-md px-2.5 py-1 ${viewMode === 'list' ? 'bg-ink text-white' : 'text-gray-600 hover:text-ink'}`}
              >
                Par commande
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grouped')}
                className={`rounded-md px-2.5 py-1 ${viewMode === 'grouped' ? 'bg-ink text-white' : 'text-gray-600 hover:text-ink'}`}
              >
                Groupé ({groupedByArticle.length})
              </button>
            </div>
          )}
          {decided.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDecided((v) => !v)}
              className="text-xs font-semibold text-gray-600 underline hover:text-ink"
            >
              {showDecided ? 'Masquer traités' : `Voir traités (${decided.length})`}
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="mt-3 flex flex-col gap-2.5">
          {/* Barre d'actions groupées (sélection multiple par Manager / Ordo) */}
          {canDeleteOrGroup && viewMode === 'list' && pending.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-white/90 px-3 py-2 text-xs">
              <label className="flex cursor-pointer items-center gap-2 font-semibold text-ink">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-red-600"
                  checked={selectedPending.length === pending.length && pending.length > 0}
                  onChange={(e) => setSelectedIds(e.target.checked ? pending.map((d) => d.id) : [])}
                />
                {selectedPending.length > 0
                  ? `${selectedPending.length} sélectionné(s) (${selectedTotalPcs} pcs)`
                  : 'Tout sélectionner pour grouper ou supprimer'}
              </label>
              {selectedPending.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Btn
                    type="button"
                    variant="primary"
                    onClick={() => openDecisionFor(selectedPending)}
                    className="!min-h-[34px] px-3 text-xs font-bold"
                  >
                    🔗 Grouper &amp; décider ({selectedPending.length})
                  </Btn>
                  <button
                    type="button"
                    disabled={deleteManques.isPending}
                    onClick={() => {
                      if (confirm(`Supprimer ${selectedPending.length} manque(s) sélectionné(s) ?`)) {
                        deleteManques.mutate(selectedPending.map((d) => d.id));
                      }
                    }}
                    className="min-h-[34px] rounded border border-red-300 bg-red-50 px-2.5 text-xs font-bold text-brand hover:bg-brand hover:text-white disabled:opacity-40"
                  >
                    🗑 Supprimer ({selectedPending.length})
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Formulaire de décision (individuel OU groupé) */}
          {activeBatch && activeBatch.length > 0 && (
            <div className="rounded-xl border-2 border-brand bg-white p-3.5 shadow-md">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-brand">
                  {activeBatch.length > 1
                    ? `🔗 Décision groupée pour ${activeBatch.length} manques (${activeBatch.reduce((s, x) => s + x.qte_manquante, 0)} pcs)`
                    : `Décision pour : ${activeBatch[0].article}${activeBatch[0].taille ? ` T.${activeBatch[0].taille}` : ''}`}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveBatch(null)}
                  className="text-xs font-bold text-gray-500 hover:text-ink"
                >
                  ✕ Fermer
                </button>
              </div>
              {activeBatch.length > 1 && (
                <div className="mb-2.5 flex flex-wrap gap-1 text-[11px]">
                  {activeBatch.map((x) => (
                    <span key={x.id} className="rounded bg-surface px-2 py-0.5 font-semibold text-ink">
                      {x.commande_ref ? `[${x.commande_ref}] ` : ''}{x.article}{x.couleur ? ` ${x.couleur}` : ''}{x.taille ? ` T.${x.taille}` : ''} ({x.qte_manquante})
                    </span>
                  ))}
                </div>
              )}
              <div className="flex flex-col gap-2.5 text-xs">
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {([
                    ['fournisseur', '📞 Appeler fournisseur'],
                    ['reassort_traceur', '📐 Réassort → Traceur'],
                    ['envoye_modeliste', '✂ Envoyer à Modéliste'],
                    ['autre', '📝 Autre décision'],
                  ] as const).map(([v, lbl]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setDecision(v)}
                      className={`min-h-[40px] rounded-lg border px-2 py-1.5 font-bold transition-colors ${
                        decision === v
                          ? 'border-brand bg-brand text-white'
                          : 'border-gray-200 bg-surface text-ink hover:border-brand/50'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-gray-700">
                      Quantité à spécifier (pcs)
                    </label>
                    <Input
                      type="number"
                      min={1}
                      value={qteDraft}
                      onChange={(e) => setQteDraft(e.target.value)}
                      className="!min-h-[38px] w-full text-xs font-bold"
                    />
                  </div>

                  {(decision === 'reassort_traceur' || decision === 'envoye_modeliste') && (
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-gray-700">
                        📅 Date planifiée
                      </label>
                      <div className="flex gap-1">
                        <Input
                          type="date"
                          value={targetDate}
                          onChange={(e) => setTargetDate(e.target.value)}
                          className="!min-h-[38px] flex-1 text-xs font-semibold"
                        />
                        <button
                          type="button"
                          onClick={() => setTargetDate(shiftDate(todayDateStr(), 1))}
                          className="rounded border border-blue-200 bg-blue-50 px-2 text-[11px] font-bold text-blue-900 hover:border-blue-500"
                          title={`Planifier pour demain (${formatDate(shiftDate(todayDateStr(), 1))})`}
                        >
                          Demain
                        </button>
                      </div>
                    </div>
                  )}

                  {decision === 'envoye_modeliste' && (
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-brand">
                        Modéliste spécifique *
                      </label>
                      <Select
                        value={modelisteId}
                        onChange={(e) => setModelisteId(e.target.value)}
                        className="!min-h-[38px] w-full text-xs"
                      >
                        <option value="">— Choisir un modéliste —</option>
                        {modelistes.map((m) => (
                          <option key={m.id} value={m.id}>{m.full_name}</option>
                        ))}
                      </Select>
                    </div>
                  )}

                  <div className={decision === 'fournisseur' || decision === 'autre' ? 'sm:col-span-2' : 'sm:col-span-3'}>
                    <label className="mb-1 block text-[11px] font-bold text-gray-700">
                      Note / consignes {decision === 'autre' ? '*' : '(optionnel)'}
                    </label>
                    <Input
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder={
                        decision === 'fournisseur'
                          ? 'Ex. Appeler fournisseur X pour 20 pcs…'
                          : 'Précisions pour le service concerné…'
                      }
                      className="!min-h-[38px] w-full text-xs"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <Btn type="button" variant="ghost" onClick={() => setActiveBatch(null)} className="!min-h-[38px] text-xs">
                    Annuler
                  </Btn>
                  <Btn
                    type="button"
                    variant="green"
                    disabled={applyDecision.isPending}
                    onClick={() => applyDecision.mutate(activeBatch)}
                    className="!min-h-[38px] px-4 text-xs font-bold"
                  >
                    {applyDecision.isPending ? 'Validation…' : '✔ Valider la décision'}
                  </Btn>
                </div>
              </div>
            </div>
          )}

          {pending.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 bg-white/80 px-3 py-2 text-xs text-gray-600">
              Aucun manque en attente de décision Ordo.
            </p>
          ) : viewMode === 'grouped' ? (
            groupedByArticle.map((grp) => (
              <div key={grp.key} className="rounded-xl border border-red-200 bg-white p-3 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-ink">{grp.article}</span>
                      {grp.couleur && <span className="text-xs text-gray-600">· {grp.couleur}</span>}
                      {grp.taille && <span className="rounded bg-surface px-1.5 py-0.5 text-xs font-bold">T. {grp.taille}</span>}
                      <span className="rounded bg-brand px-2 py-0.5 text-xs font-extrabold text-white">
                        Total manque : {grp.totalManquant} pcs
                      </span>
                      <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-900">
                        {grp.items.length} demande{grp.items.length > 1 ? 's' : ''}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-gray-600">
                      {grp.items.map((it) => (
                        <span key={it.id} className="rounded border border-gray-200 bg-surface/60 px-2 py-0.5">
                          <strong>{it.commande_ref || 'Sans réf.'}</strong>
                          {it.client_nom ? ` (${it.client_nom})` : ''} : {it.qte_manquante} pcs
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Btn
                      type="button"
                      variant="primary"
                      onClick={() => openDecisionFor(grp.items)}
                      className="!min-h-[38px] px-3 text-xs font-bold"
                    >
                      Décider ({grp.totalManquant} pcs) →
                    </Btn>
                    {canDeleteOrGroup && (
                      <button
                        type="button"
                        disabled={deleteManques.isPending}
                        onClick={() => {
                          if (confirm(`Supprimer les ${grp.items.length} manque(s) pour « ${grp.article} » ?`)) {
                            deleteManques.mutate(grp.items.map((x) => x.id));
                          }
                        }}
                        className="min-h-[38px] rounded border border-red-200 bg-white px-2.5 text-xs font-bold text-brand hover:bg-red-50 disabled:opacity-40"
                        title="Supprimer ce groupe"
                      >
                        🗑
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          ) : (
            pending.map((d) => {
              const checked = selectedIds.includes(d.id);
              return (
                <div key={d.id} className={`rounded-xl border bg-white p-3 shadow-sm ${checked ? 'border-brand ring-1 ring-brand/40' : 'border-red-200'}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-start gap-2.5 text-sm">
                      {canDeleteOrGroup && (
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 shrink-0 accent-red-600"
                          checked={checked}
                          onChange={() => toggleSelect(d.id)}
                          aria-label={`Sélectionner ${d.article}`}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {d.commande_ref && (
                            <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                              {d.commande_ref}
                            </span>
                          )}
                          <span className="font-bold text-ink">{d.article}</span>
                          {d.couleur && <span className="text-xs text-gray-600">· {d.couleur}</span>}
                          {d.taille && <span className="rounded bg-surface px-1.5 py-0.5 text-xs font-bold">T. {d.taille}</span>}
                          <span className="rounded bg-brand px-2 py-0.5 text-xs font-extrabold text-white">
                            Manque : {d.qte_manquante} pcs
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-gray-500">
                          {d.client_nom ? `${d.client_nom} · ` : ''}
                          Commandé : <strong>{d.qte_commandee}</strong> · Réservé : <strong>{d.qte_reservee}</strong> · Signalé le {formatDateTime(d.created_at)}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Btn
                        type="button"
                        variant="primary"
                        onClick={() => openDecisionFor([d])}
                        className="!min-h-[38px] px-3 text-xs font-bold"
                      >
                        Décider →
                      </Btn>
                      {canDeleteOrGroup && (
                        <button
                          type="button"
                          disabled={deleteManques.isPending}
                          onClick={() => {
                            if (confirm(`Supprimer ce manque (${d.article}) ?`)) {
                              deleteManques.mutate([d.id]);
                            }
                          }}
                          className="min-h-[38px] rounded border border-red-200 bg-white px-2.5 text-xs font-bold text-brand hover:bg-red-50 disabled:opacity-40"
                          title="Supprimer ce manque"
                        >
                          🗑
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {showDecided && decided.length > 0 && (
            <div className="mt-1 flex flex-col gap-1.5 border-t border-red-200/70 pt-2">
              <div className="text-[11px] font-bold uppercase text-gray-500">Décisions récentes &amp; ruptures résolues</div>
              {decided.slice(0, 15).map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white/80 px-3 py-2 text-xs">
                  <span>
                    <strong>{d.commande_ref || '—'}</strong> · {d.article}
                    {d.taille ? ` T.${d.taille}` : ''} ({d.qte_decision ?? d.qte_manquante} pcs)
                    {d.decision_note ? ` — ${d.decision_note}` : ''}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-green-100 px-2 py-0.5 font-bold text-green-800">
                      {DECISION_LABELS[d.statut] ?? d.statut}
                    </span>
                    {canDeleteOrGroup && (
                      <button
                        type="button"
                        disabled={deleteManques.isPending}
                        onClick={() => {
                          if (confirm('Supprimer cette entrée de l\'historique des manques ?')) {
                            deleteManques.mutate([d.id]);
                          }
                        }}
                        className="rounded border border-gray-200 px-1.5 py-0.5 text-[11px] text-gray-500 hover:border-brand hover:text-brand"
                        title="Supprimer"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
