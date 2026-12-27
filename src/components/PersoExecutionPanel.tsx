import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { updateRow } from '../lib/offline';
import { ETAT_PERSO_LABELS } from '../lib/constants';
import { formatDateTime } from '../lib/format';
import type { EtatPerso, TacheJour, TachePause, TacheReceptionPiece } from '../lib/types';
import { Btn, Input } from './ui';
import { recordLastUpdate } from './CommandeNotesAndUpdate';
import { useToast } from './Toast';

interface PersoExecutionPanelProps {
  task: TacheJour;
  userId: string;
  userName: string;
  serviceLabel: string; // Ex: 'Broderie' | 'Presse 1' | 'DTF'
  defaultSourceType?: 'etiquetage' | 'stock';
  etapeReception?: 'impression' | 'presse';
  receptionOnly?: boolean;
  blockStartReason?: string | null;
  readOnly?: boolean;
}

export function PersoExecutionPanel({
  task,
  userId,
  userName,
  serviceLabel,
  defaultSourceType,
  etapeReception = 'presse',
  receptionOnly = false,
  blockStartReason = null,
  readOnly = false,
}: PersoExecutionPanelProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const commandeRef = ex.commande_ref || task.commandes?.reference || '';
  const defaultArticle = task.modele || task.titre;
  const qteEnvoyeePresse = Number(ex.qte_envoyee_presse) || 0;
  const baseQtePrevue =
    (d?.quantite_prevue && d.quantite_prevue > 0
      ? d.quantite_prevue
      : (d?.tailles ?? []).reduce((s, t) => s + (Number(t.quantite) || 0), 0)) || 0;
  const qtePrevueTotale =
    etapeReception === 'presse' && qteEnvoyeePresse > 0 ? qteEnvoyeePresse : baseQtePrevue;

  const inferredSource: 'etiquetage' | 'stock' =
    defaultSourceType ??
    (task.circuit_perso === 'stock' || ex.produit_fini === '1' || ex.broderie_provenance === 'stock'
      ? 'stock'
      : 'etiquetage');

  const [sourceTypeOverride, setSourceTypeOverride] = useState<'etiquetage' | 'stock' | null>(null);
  const [recArticle, setRecArticle] = useState(defaultArticle);
  const [recCouleur, setRecCouleur] = useState(d?.tissu_couleur ?? '');
  const [recTaille, setRecTaille] = useState('');
  const [recQte, setRecQte] = useState('');
  const [recNote, setRecNote] = useState('');
  const [signalerEcart, setSignalerEcart] = useState(false);

  const [showReceptionForm, setShowReceptionForm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showPauseBox, setShowPauseBox] = useState(false);
  const [pauseMotif, setPauseMotif] = useState('');
  const [showPartialFinish, setShowPartialFinish] = useState(false);
  const [partialQte, setPartialQte] = useState('');
  const [busy, setBusy] = useState(false);

  // 1. Réceptions enregistrées pour cette tâche (filtrées par étape : impression vs presse)
  const { data: allReceptions = [] } = useQuery({
    queryKey: ['taches_receptions_pieces', task.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_receptions_pieces')
        .select('*')
        .eq('tache_id', task.id)
        .order('created_at', { ascending: false });
      if (error) return [] as TacheReceptionPiece[];
      return (data ?? []) as TacheReceptionPiece[];
    },
  });
  const receptions = useMemo(
    () => allReceptions.filter((r) => (r.etape_reception ?? 'presse') === etapeReception),
    [allReceptions, etapeReception],
  );

  // 2. Historique des pauses pour cette tâche
  const { data: pauses = [] } = useQuery({
    queryKey: ['taches_pauses', task.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('taches_pauses')
        .select('*')
        .eq('tache_id', task.id)
        .order('paused_at', { ascending: false });
      if (error) return [] as TachePause[];
      return (data ?? []) as TachePause[];
    },
  });

  const totalRecu = useMemo(
    () => receptions.reduce((s, r) => s + (Number(r.qte_recue) || 0), 0),
    [receptions],
  );
  const sourceType: 'etiquetage' | 'stock' =
    sourceTypeOverride ??
    (receptions[0]?.source_type === 'stock' || receptions[0]?.source_type === 'etiquetage'
      ? receptions[0].source_type
      : inferredSource);
  const resteARecevoir = Math.max(0, qtePrevueTotale - totalRecu);
  const ecartCumule = totalRecu - qtePrevueTotale;
  const senderRoleForEcart =
    etapeReception === 'impression'
      ? 'responsable_stock'
      : sourceType === 'stock'
        ? 'responsable_impression'
        : 'etiquetage';
  const senderLabelForEcart =
    senderRoleForEcart === 'responsable_stock'
      ? 'Responsable Stock'
      : senderRoleForEcart === 'responsable_impression'
        ? 'Responsable Impression'
        : 'Étiquetage';
  const activePause = pauses.find((p) => !p.resumed_at) ?? null;

  const isDone = task.statut === 'termine' || task.etat_perso === 'termine';
  const isPaused = Boolean(activePause) || task.etat_perso === 'en_pause';
  const isRunning = task.statut === 'en_cours' && !isPaused;
  const effectiveEtat: EtatPerso =
    isDone
      ? 'termine'
      : isPaused
        ? 'en_pause'
        : isRunning
          ? 'en_cours'
          : totalRecu > 0
            ? 'pret_a_demarrer'
            : (task.etat_perso ?? 'a_venir');

  async function notifyRoles(roles: string[], type: string, titre: string, corps: string, lien = '/plan-du-jour') {
    try {
      await supabase.rpc('notifier_roles_app', {
        p_roles: roles,
        p_type: type,
        p_titre: titre,
        p_corps: corps,
        p_lien: lien,
      });
    } catch {
      // Non bloquant
    }
  }

  async function handleAddReception(fullQuick = false) {
    const qteVal = fullQuick ? Math.max(1, resteARecevoir || qtePrevueTotale) : parseInt(recQte, 10) || 0;
    if (qteVal <= 0) return toast('Indiquez un nombre de pièces reçues (> 0)', 'err');
    const art = recArticle.trim() || defaultArticle;
    const typePiece: 'semi_fini' | 'fini' = sourceType === 'stock' ? 'fini' : 'semi_fini';
    const nextTotalRecu = totalRecu + qteVal;
    const hasEcart = signalerEcart || (qtePrevueTotale > 0 && nextTotalRecu !== qtePrevueTotale && !fullQuick);

    setBusy(true);
    try {
      const { error } = await supabase.from('taches_receptions_pieces').insert({
        tache_id: task.id,
        commande_id: task.commande_id ?? null,
        article: art,
        couleur: recCouleur.trim(),
        taille: recTaille.trim(),
        source_type: sourceType,
        type_piece: typePiece,
        etape_reception: etapeReception,
        expediteur_role: senderRoleForEcart,
        qte_prevue: qtePrevueTotale,
        qte_recue: qteVal,
        ecart_signale: signalerEcart,
        note: recNote.trim(),
        created_by: userId || null,
        created_by_nom: userName || serviceLabel,
      });
      if (error) throw error;

      // Passer etat_perso de 'a_venir' à 'pret_a_demarrer' dès réception (côté presse/broderie)
      if (!receptionOnly && task.statut === 'a_faire' && task.etat_perso !== 'pret_a_demarrer') {
        await supabase.from('taches_jour').update({ etat_perso: 'pret_a_demarrer' }).eq('id', task.id);
      }

      if (signalerEcart) {
        const diff = nextTotalRecu - qtePrevueTotale;
        await notifyRoles(
          ['ordo', senderRoleForEcart],
          'ecart_reception',
          `⚠ Écart réception ${serviceLabel} (${commandeRef || art})`,
          `${art}${recCouleur ? ` · ${recCouleur}` : ''}${recTaille ? ` · T.${recTaille}` : ''} — Prévu : ${qtePrevueTotale} pcs, Reçu : ${nextTotalRecu} pcs (écart ${diff >= 0 ? `+${diff}` : diff}). ${recNote.trim()}`.trim(),
          senderRoleForEcart === 'responsable_impression' ? '/etape/impression' : '/plan-du-jour',
        );
      }

      qc.invalidateQueries({ queryKey: ['taches_receptions_pieces', task.id] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      await recordLastUpdate(
        task.commande_id,
        task.id,
        `${serviceLabel} : +${qteVal} pcs reçues (${typePiece === 'fini' ? 'Stock fini' : 'Étiquetage semi-fini'}, cumul ${nextTotalRecu}/${qtePrevueTotale || '?'})`,
      );
      setRecQte('');
      setRecTaille('');
      setRecNote('');
      setSignalerEcart(false);
      toast(
        signalerEcart
          ? `Réception enregistrée (+${qteVal} pcs) et écart signalé à Ordo & ${senderLabelForEcart} ⚠`
          : hasEcart
            ? `Réception partielle enregistrée (+${qteVal} pcs · écart ${nextTotalRecu - qtePrevueTotale >= 0 ? `+${nextTotalRecu - qtePrevueTotale}` : nextTotalRecu - qtePrevueTotale} pcs) ✔`
            : `Réception complète confirmée (${nextTotalRecu} pcs) ✔`,
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur enregistrement réception', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleStart() {
    if (blockStartReason) {
      return toast(blockStartReason, 'err');
    }
    if (totalRecu <= 0 && task.statut === 'a_faire') {
      return toast('Déclarez d’abord les pièces reçues avant de démarrer (démarrage limité aux quantités reçues)', 'err');
    }
    setBusy(true);
    try {
      const patch: Record<string, unknown> = {
        statut: 'en_cours',
        etat_perso: 'en_cours',
        started_at: task.started_at || new Date().toISOString(),
      };
      if (!task.assigne_a && userId) patch.assigne_a = userId;
      await updateRow('taches_jour', task.id, patch);
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, `${serviceLabel} : démarré (${totalRecu} pcs reçues) ▶`);
      toast(`${serviceLabel} démarré (${totalRecu} pcs reçues) ▶`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur démarrage', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handlePause() {
    const clean = pauseMotif.trim();
    if (!clean) return toast('Le motif de pause est obligatoire', 'err');
    setBusy(true);
    try {
      const { error } = await supabase.from('taches_pauses').insert({
        tache_id: task.id,
        motif: clean,
        paused_by: userId || null,
        paused_by_nom: userName || serviceLabel,
      });
      if (error) throw error;
      await supabase.from('taches_jour').update({ etat_perso: 'en_pause' }).eq('id', task.id);
      qc.invalidateQueries({ queryKey: ['taches_pauses', task.id] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, `${serviceLabel} : en pause (${clean})`);
      setPauseMotif('');
      setShowPauseBox(false);
      toast(`Tâche mise en pause : ${clean}`, 'info');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur mise en pause', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleResume() {
    setBusy(true);
    try {
      if (activePause) {
        await supabase
          .from('taches_pauses')
          .update({
            resumed_at: new Date().toISOString(),
            resumed_by: userId || null,
            resumed_by_nom: userName || serviceLabel,
          })
          .eq('id', activePause.id);
      }
      await supabase.from('taches_jour').update({ statut: 'en_cours', etat_perso: 'en_cours' }).eq('id', task.id);
      qc.invalidateQueries({ queryKey: ['taches_pauses', task.id] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      await recordLastUpdate(task.commande_id, task.id, `${serviceLabel} : reprise ▶`);
      toast(`${serviceLabel} repris ▶`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur reprise', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleFinish(isPartial: boolean) {
    const qteDone = isPartial
      ? parseInt(partialQte, 10) || 0
      : totalRecu > 0
        ? totalRecu
        : qtePrevueTotale;

    if (isPartial && qteDone <= 0) {
      return toast('Indiquez la quantité partielle terminée (> 0)', 'err');
    }

    const destRole = sourceType === 'stock' ? 'responsable_stock' : 'etiquetage';
    const destLabel = sourceType === 'stock' ? 'Responsable Stock (produits finis)' : 'Étiquetage (semi-fini)';
    const msgPrefix = isPartial ? 'Fin partielle' : 'Personnalisation terminée';

    if (!isPartial && !window.confirm(`Confirmer la fin de ${serviceLabel} (${qteDone} pcs) et alerter Ordo + ${destLabel} ?`)) {
      return;
    }

    setBusy(true);
    try {
      const nowIso = new Date().toISOString();
      if (!isPartial) {
        if (activePause) {
          await supabase
            .from('taches_pauses')
            .update({ resumed_at: nowIso, resumed_by: userId || null, resumed_by_nom: userName || serviceLabel })
            .eq('id', activePause.id);
        }
        const patch: Record<string, unknown> = {
          statut: 'termine',
          etat_perso: 'termine',
          started_at: task.started_at || nowIso,
          finished_at: nowIso,
        };
        if (!task.assigne_a && userId) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);

        // Circuit A (Semi-fini retour Étiquetage) : mettre l'état retour Étiquetage à "Prêt à coudre (brodé / imprimé)" via RPC SECURITY DEFINER
        if (sourceType === 'etiquetage') {
          const retourLabel = serviceLabel.toLowerCase().includes('brod')
            ? 'Prêt à coudre (brodé)'
            : 'Prêt à coudre (imprimé)';
          await supabase.rpc('marquer_retour_etiquetage_perso', {
            p_tache_id: task.id,
            p_retour_etat: retourLabel,
          });
        }
      }

      // Alerter Ordo + Étiquetage (semi-fini prêt à coudre) ou Responsable Stock (produit fini personnalisé)
      const isBrod = serviceLabel.toLowerCase().includes('brod');
      const modeAdj = isBrod ? 'brodé' : 'imprimé';
      const notifTitle =
        sourceType === 'stock'
          ? `📦 ${isPartial ? 'Fin partielle' : 'Article fini personnalisé'} ${modeAdj} — ${serviceLabel} (${commandeRef || defaultArticle})`
          : `🏷 ${isPartial ? 'Fin partielle' : 'Semi-fini prêt à couture'} (${modeAdj}) — ${serviceLabel} (${commandeRef || defaultArticle})`;
      const notifBody =
        sourceType === 'stock'
          ? `Réception Stock à faire (article fini personnalisé ${modeAdj}) · Commande : ${commandeRef || '—'} · Article : ${defaultArticle} · Quantité : ${qteDone} pcs.`
          : `Article semi-fini prêt à couture (${modeAdj}) → Retour Étiquetage · Commande : ${commandeRef || '—'} · Article : ${defaultArticle} · Quantité : ${qteDone} pcs.`;

      await notifyRoles(
        ['ordo', destRole],
        'perso_terminee',
        notifTitle,
        notifBody,
        destRole === 'responsable_stock' ? '/reservations' : '/etape/etiquetage',
      );

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['taches_pauses', task.id] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['commandes'] });
      await recordLastUpdate(
        task.commande_id,
        task.id,
        `${serviceLabel} : ${msgPrefix} (${qteDone} pcs) → Ordo & ${destLabel} alertés ✔`,
      );
      setShowPartialFinish(false);
      setPartialQte('');
      toast(`✔ ${msgPrefix} (${qteDone} pcs) — Ordo & ${destLabel} alertés !`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur fin de tâche', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-surface/40 p-2.5 text-xs">
      {/* Ligne 1 compacte : État + Prévu / Reçu / Reste + raccourcis */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
              effectiveEtat === 'termine'
                ? 'bg-emerald-600 text-white'
                : effectiveEtat === 'en_pause'
                  ? 'bg-amber-500 text-white'
                  : effectiveEtat === 'en_cours'
                    ? 'bg-orange-500 text-white'
                    : effectiveEtat === 'pret_a_demarrer'
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-200 text-gray-800'
            }`}
          >
            {ETAT_PERSO_LABELS[effectiveEtat]}
          </span>
          <span className="text-[11px] font-semibold text-gray-700">
            Prévu <strong>{qtePrevueTotale}</strong> · Reçu <strong className="text-blue-900">{totalRecu}</strong> · Écart{' '}
            <strong
              className={
                totalRecu === 0
                  ? 'text-gray-500'
                  : ecartCumule === 0
                    ? 'text-emerald-800'
                    : 'text-brand'
              }
            >
              {totalRecu === 0 && qtePrevueTotale > 0 ? `−${qtePrevueTotale}` : ecartCumule > 0 ? `+${ecartCumule}` : ecartCumule}
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!readOnly && !isDone && qtePrevueTotale > 0 && resteARecevoir > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleAddReception(true)}
              className="rounded border border-emerald-400 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-900 hover:bg-emerald-600 hover:text-white disabled:opacity-50"
            >
              ✔ Tout reçu ({resteARecevoir})
            </button>
          )}
          {!readOnly && !isDone && (
            <button
              type="button"
              onClick={() => setShowReceptionForm((v) => !v)}
              className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-ink hover:border-brand hover:text-brand"
            >
              {showReceptionForm ? '▴ Fermer réception' : '📥 Réception partielle / Écart'}
            </button>
          )}
          {(receptions.length > 0 || pauses.length > 0) && (
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="rounded border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-600 hover:text-ink"
            >
              📜 {receptions.length + pauses.length}
            </button>
          )}
        </div>
      </div>

      {/* Ligne 2 : Type de pièces reçues (toujours visible avant réception / fin, masqué en mode réception impression) */}
      {!readOnly && !isDone && !receptionOnly && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-gray-500">Pièces reçues :</span>
          {([
            { v: 'etiquetage', label: '🏷 Semi-fini (Étiquetage)' },
            { v: 'stock', label: '📦 Produit fini (Stock)' },
          ] as const).map((opt) => (
            <button
              key={opt.v}
              type="button"
              onClick={() => setSourceTypeOverride(opt.v)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                sourceType === opt.v
                  ? opt.v === 'stock'
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-indigo-700 bg-indigo-700 text-white'
                  : 'border-gray-300 bg-white text-gray-700 hover:border-gray-500'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {/* Formulaire réception partielle / écart (replié par défaut) */}
      {showReceptionForm && !readOnly && !isDone && (
        <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-white p-2.5">
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
            <Input
              value={recArticle}
              onChange={(e) => setRecArticle(e.target.value)}
              placeholder="Article"
              className="!min-h-[34px] text-xs sm:col-span-2"
            />
            <Input
              value={recCouleur}
              onChange={(e) => setRecCouleur(e.target.value)}
              placeholder="Couleur"
              className="!min-h-[34px] text-xs"
            />
            <Input
              value={recTaille}
              onChange={(e) => setRecTaille(e.target.value)}
              placeholder="Taille"
              className="!min-h-[34px] text-xs"
            />
            <Input
              type="number"
              min={1}
              value={recQte}
              onChange={(e) => setRecQte(e.target.value)}
              placeholder="Qté reçue"
              className="!min-h-[34px] text-xs font-bold"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <Input
                value={recNote}
                onChange={(e) => setRecNote(e.target.value)}
                placeholder="Note / détail écart (optionnel)…"
                className="!min-h-[32px] min-w-[160px] flex-1 text-xs"
              />
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-brand">
                <input
                  type="checkbox"
                  checked={signalerEcart}
                  onChange={(e) => setSignalerEcart(e.target.checked)}
                />
                ⚠ Signaler écart
              </label>
            </div>
            <Btn
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => handleAddReception(false)}
              className="!min-h-[34px] px-3 text-xs font-bold"
            >
              + Enregistrer
            </Btn>
          </div>
        </div>
      )}

      {/* Alerte Pause active */}
      {activePause && (
        <div className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
          <strong>⏸ En pause</strong> — {activePause.motif}{' '}
          <span className="text-[11px] text-amber-800">({formatDateTime(activePause.paused_at)})</span>
        </div>
      )}

      {/* Zone saisie motif Pause (obligatoire) */}
      {showPauseBox && !isDone && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50/70 p-2">
          <Input
            value={pauseMotif}
            onChange={(e) => setPauseMotif(e.target.value)}
            placeholder="Motif de pause obligatoire…"
            className="!min-h-[34px] flex-1 bg-white text-xs"
          />
          <Btn type="button" variant="orange" disabled={busy || !pauseMotif.trim()} onClick={handlePause} className="!min-h-[34px] text-xs">
            Confirmer pause
          </Btn>
          <button
            type="button"
            onClick={() => {
              setShowPauseBox(false);
              setPauseMotif('');
            }}
            className="px-2 text-xs text-gray-500 hover:text-ink"
          >
            Annuler
          </button>
        </div>
      )}

      {/* Zone fin partielle */}
      {showPartialFinish && !isDone && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50/70 p-2">
          <Input
            type="number"
            min={1}
            max={totalRecu > 0 ? totalRecu : undefined}
            value={partialQte}
            onChange={(e) => setPartialQte(e.target.value)}
            placeholder="Qté terminée…"
            className="!min-h-[34px] w-36 bg-white text-xs font-bold"
          />
          <Btn type="button" variant="green" disabled={busy} onClick={() => handleFinish(true)} className="!min-h-[34px] text-xs">
            Alerter fin partielle
          </Btn>
          <button
            type="button"
            onClick={() => {
              setShowPartialFinish(false);
              setPartialQte('');
            }}
            className="px-2 text-xs text-gray-500 hover:text-ink"
          >
            Annuler
          </button>
        </div>
      )}

      {/* Verrouillage démarrage presse avant validation & sortie des logos DTF */}
      {!receptionOnly && !readOnly && !isDone && blockStartReason && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-950">
          🔒 {blockStartReason}
        </div>
      )}

      {/* Boutons Démarrer / Pause / Reprendre / Terminer */}
      {!receptionOnly && !readOnly && !isDone && (
        <div className="flex flex-wrap items-center gap-1.5">
          {!isRunning && !isPaused && (
            <Btn
              type="button"
              variant="orange"
              disabled={busy || Boolean(blockStartReason)}
              onClick={handleStart}
              className="!min-h-[36px] px-4 text-xs font-extrabold"
            >
              {blockStartReason ? '🔒 En attente logos DTF' : `▶ Démarrer${totalRecu > 0 ? ` (${totalRecu} pcs)` : ''}`}
            </Btn>
          )}
          {isRunning && (
            <Btn
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setShowPauseBox((v) => !v)}
              className="!min-h-[36px] border-amber-400 text-xs font-bold text-amber-900"
            >
              ⏸ Pause
            </Btn>
          )}
          {isPaused && (
            <Btn
              type="button"
              variant="orange"
              disabled={busy}
              onClick={handleResume}
              className="!min-h-[36px] px-4 text-xs font-extrabold"
            >
              ▶ Reprendre
            </Btn>
          )}
          {(isRunning || isPaused) && (
            <>
              <Btn
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setShowPartialFinish((v) => !v)}
                className="!min-h-[36px] text-xs font-semibold text-emerald-800"
              >
                📤 Fin partielle
              </Btn>
              <Btn
                type="button"
                variant="green"
                disabled={busy}
                onClick={() => handleFinish(false)}
                className="!min-h-[36px] px-4 text-xs font-extrabold"
              >
                ✔ Terminer
              </Btn>
            </>
          )}
        </div>
      )}

      {isDone && (
        <div className="font-bold text-emerald-800">
          ✔ {serviceLabel} terminé — Ordo &amp; {sourceType === 'stock' ? 'Stock' : 'Étiquetage'} alertés
        </div>
      )}

      {/* Historique réceptions & pauses (replié par défaut) */}
      {showHistory && (receptions.length > 0 || pauses.length > 0) && (
        <div className="flex flex-col gap-1.5 border-t border-gray-200 pt-1.5 text-[11px] text-gray-700">
          {receptions.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-1">
              <span>
                📥 <strong>+{r.qte_recue} pcs</strong> ·{' '}
                <span className="rounded bg-gray-100 px-1 py-0.5 text-[10px] font-semibold text-gray-700">
                  {r.source_type === 'stock' ? 'Produit fini' : 'Semi-fini'}
                </span>{' '}
                {r.article}
                {r.couleur ? ` (${r.couleur})` : ''}
                {r.taille ? ` T.${r.taille}` : ''}
                {r.ecart_signale && <span className="ml-1 font-bold text-brand">⚠ Écart</span>}
              </span>
              <span className="text-[10px] text-gray-400">{formatDateTime(r.created_at)}</span>
            </div>
          ))}
          {pauses.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-1">
              <span>
                ⏸ <strong>{p.motif}</strong> {p.resumed_at ? `(repris ${formatDateTime(p.resumed_at)})` : '(en cours)'}
              </span>
              <span className="text-[10px] text-gray-400">{formatDateTime(p.paused_at)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
