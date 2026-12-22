import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useProfiles } from '../lib/queries';
import { todayDateStr } from '../lib/planJour';
import { formatDateTime } from '../lib/format';
import type { DemandeManqueOrdo } from '../lib/types';
import { Btn, Input, Select } from './ui';
import { recordLastUpdate } from './CommandeNotesAndUpdate';
import { useToast } from './Toast';

type DecisionKind = 'fournisseur' | 'reassort_traceur' | 'envoye_modeliste' | 'autre';

const DECISION_LABELS: Record<DemandeManqueOrdo['statut'], string> = {
  en_attente: '⏳ En attente de décision Ordo',
  fournisseur: '📞 Appel fournisseur',
  reassort_traceur: '📐 Réassort stock → Traceur',
  envoye_modeliste: '✂ Envoyé au Modéliste',
  autre: '📝 Autre décision',
};

export function OrdoManquesPanel() {
  const { session } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: profils = [] } = useProfiles();

  const [open, setOpen] = useState(true);
  const [showDecided, setShowDecided] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [decision, setDecision] = useState<DecisionKind>('fournisseur');
  const [qteDraft, setQteDraft] = useState('');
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
        .limit(100);
      if (error) return [] as DemandeManqueOrdo[];
      return (data ?? []) as DemandeManqueOrdo[];
    },
  });

  const pending = useMemo(() => demandes.filter((d) => d.statut === 'en_attente'), [demandes]);
  const decided = useMemo(() => demandes.filter((d) => d.statut !== 'en_attente'), [demandes]);

  const applyDecision = useMutation({
    mutationFn: async (d: DemandeManqueOrdo) => {
      const qte = Math.max(1, parseInt(qteDraft || String(d.qte_manquante), 10) || d.qte_manquante);
      const note = noteDraft.trim();

      if (decision === 'envoye_modeliste' && !modelisteId) {
        throw new Error('Sélectionnez le modéliste spécifique à qui accorder cette création');
      }
      if (decision === 'autre' && !note) {
        throw new Error('Précisez votre décision dans la note');
      }

      let tacheCreeeId: string | null = null;
      const labelInfo = `${d.article}${d.couleur ? ` · ${d.couleur}` : ''}${d.taille ? ` · T.${d.taille}` : ''}`;

      if (decision === 'fournisseur') {
        const { error: rpcErr } = await supabase.rpc('envoyer_alerte_fournisseur', {
          p_article: labelInfo,
          p_quantite: qte,
          p_commande_ref: d.commande_ref || null,
          p_note: note || `Décision Ordo sur manque stock (${d.qte_manquante} pcs manquantes)`,
        });
        if (rpcErr) throw new Error(rpcErr.message);
      } else if (decision === 'reassort_traceur' || decision === 'envoye_modeliste') {
        const isMod = decision === 'envoye_modeliste';
        const { data: tache, error: tErr } = await supabase
          .from('taches_jour')
          .insert({
            date: todayDateStr(),
            role_cible: isMod ? 'modeliste' : 'traceur',
            assigne_a: isMod ? modelisteId : null,
            commande_id: d.commande_id,
            modele: d.article,
            titre: `${isMod ? 'Création / Manque' : 'Réassort stock'} : ${d.article} (${d.taille || '—'} · ${d.couleur || '—'}) — ${qte} pcs`,
            instructions: [
              `Décision Ordo suite à manque stock (${d.qte_manquante} pcs manquantes, qté lancée : ${qte} pcs)`,
              d.commande_ref ? `Commande ${d.commande_ref}${d.client_nom ? ` (${d.client_nom})` : ''}` : '',
              note,
            ].filter(Boolean).join(' · '),
            priorite: 'haute',
            statut: 'a_faire',
            origine: 'manuelle',
            origine_note: `Décision Ordo · ${d.commande_ref || d.article}`,
            type_travail: 'fabrication',
          })
          .select('id')
          .single();
        if (tErr) throw new Error(tErr.message);
        tacheCreeeId = tache?.id ?? null;

        if (tacheCreeeId) {
          const { error: detErr } = await supabase.from('tache_details').insert({
            tache_id: tacheCreeeId,
            tissu_couleur: d.couleur,
            tailles: [{ taille: `${d.taille}${d.couleur ? ` (${d.couleur})` : ''}`, quantite: qte }],
            quantite_prevue: qte,
            extras: {
              client_nom: d.client_nom,
              commande_ref: d.commande_ref,
              commande_ligne_id: d.commande_ligne_id ?? '',
              ...(isMod ? {} : { reassort_stock: '1' }),
            },
          });
          if (detErr) throw new Error(detErr.message);
        }

        if (d.commande_ligne_id) {
          await supabase
            .from('commande_lignes')
            .update({ statut_ligne: isMod ? 'en_production' : 'reassort_en_cours' })
            .eq('id', d.commande_ligne_id);
        }
      }

      const { error: upErr } = await supabase
        .from('demandes_manque_ordo')
        .update({
          statut: decision,
          qte_decision: qte,
          decision_note: note,
          assigned_modeliste_id: decision === 'envoye_modeliste' ? modelisteId : null,
          tache_creee_id: tacheCreeeId,
          decided_by: session?.user.id ?? null,
          decided_at: new Date().toISOString(),
        })
        .eq('id', d.id);
      if (upErr) throw new Error(upErr.message);

      if (d.commande_id) {
        const modName = decision === 'envoye_modeliste'
          ? modelistes.find((m) => m.id === modelisteId)?.full_name ?? 'Modéliste'
          : '';
        await recordLastUpdate(
          d.commande_id,
          tacheCreeeId,
          `Ordo : ${DECISION_LABELS[decision]}${modName ? ` (${modName})` : ''} — ${qte} pcs ${d.article}${note ? ` · ${note}` : ''}`,
        );
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['demandes_manque_ordo'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['commande_lignes'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setActiveId(null);
      setNoteDraft('');
      setModelisteId('');
      toast('Décision Ordo enregistrée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (demandes.length === 0) return null;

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

      {open && (
        <div className="mt-3 flex flex-col gap-2.5">
          {pending.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 bg-white/80 px-3 py-2 text-xs text-gray-600">
              Aucun manque en attente de décision Ordo.
            </p>
          ) : (
            pending.map((d) => {
              const isEditing = activeId === d.id;
              return (
                <div key={d.id} className="rounded-xl border border-red-200 bg-white p-3 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 text-sm">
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
                    <Btn
                      type="button"
                      variant={isEditing ? 'ghost' : 'primary'}
                      onClick={() => {
                        if (isEditing) {
                          setActiveId(null);
                        } else {
                          setActiveId(d.id);
                          setDecision('fournisseur');
                          setQteDraft(String(d.qte_manquante));
                          setModelisteId(modelistes[0]?.id ?? '');
                          setNoteDraft('');
                        }
                      }}
                      className="!min-h-[40px] px-3 text-xs font-bold"
                    >
                      {isEditing ? 'Fermer' : 'Décider →'}
                    </Btn>
                  </div>

                  {isEditing && (
                    <div className="mt-3 flex flex-col gap-2.5 border-t border-gray-100 pt-3 text-xs">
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

                        <div className={decision === 'envoye_modeliste' ? '' : 'sm:col-span-2'}>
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
                        <Btn type="button" variant="ghost" onClick={() => setActiveId(null)} className="!min-h-[38px] text-xs">
                          Annuler
                        </Btn>
                        <Btn
                          type="button"
                          variant="green"
                          disabled={applyDecision.isPending}
                          onClick={() => applyDecision.mutate(d)}
                          className="!min-h-[38px] px-4 text-xs font-bold"
                        >
                          {applyDecision.isPending ? 'Validation…' : '✔ Valider la décision'}
                        </Btn>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {showDecided && decided.length > 0 && (
            <div className="mt-1 flex flex-col gap-1.5 border-t border-red-200/70 pt-2">
              <div className="text-[11px] font-bold uppercase text-gray-500">Décisions récentes</div>
              {decided.slice(0, 10).map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white/80 px-3 py-2 text-xs">
                  <span>
                    <strong>{d.commande_ref || '—'}</strong> · {d.article} ({d.qte_decision ?? d.qte_manquante} pcs)
                    {d.decision_note ? ` — ${d.decision_note}` : ''}
                  </span>
                  <span className="rounded bg-green-100 px-2 py-0.5 font-bold text-green-800">
                    {DECISION_LABELS[d.statut]}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
