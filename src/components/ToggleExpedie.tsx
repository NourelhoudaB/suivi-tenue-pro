import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { updateRow, usePatched } from '../lib/offline';
import { useToast } from './Toast';

export type EtatExpedition = 'non_pret' | 'pret' | 'livree_tout' | 'livree_partiel';

interface ToggleExpedieLigne {
  id: string;
  expedie: boolean;
  quantite?: number;
  etat_expedition?: EtatExpedition | null;
  qte_livree?: number | null;
}

const ETAT_STYLE: Record<EtatExpedition, string> = {
  non_pret: 'border-gray-300 bg-white text-gray-700',
  pret: 'border-blue-400 bg-blue-50 text-blue-900',
  livree_partiel: 'border-amber-400 bg-amber-50 text-amber-900',
  livree_tout: 'border-green-600 bg-green-600 text-white',
};

/**
 * Liste de choix d'état d'expédition : Non prêt | Prêt | Livrée (tout) | Quantité livrée à noter.
 * Compatible hors-ligne (mise en file d'attente) et synchronise expedie + qte_livree.
 */
export function ToggleExpedie<T extends ToggleExpedieLigne>({
  ligne,
  disabled,
}: {
  ligne: T;
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const row = usePatched('commande_lignes', ligne);
  const totalQte = row.quantite ?? 0;

  const derivedEtat: EtatExpedition =
    row.etat_expedition ??
    (row.expedie ? 'livree_tout' : (row.qte_livree ?? 0) > 0 ? 'livree_partiel' : 'non_pret');

  const [etat, setEtat] = useState<EtatExpedition>(derivedEtat);
  const [qtyDraft, setQtyDraft] = useState<string>(
    row.qte_livree && row.qte_livree > 0 ? String(row.qte_livree) : '',
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEtat(derivedEtat);
    if (row.qte_livree != null && row.qte_livree > 0) setQtyDraft(String(row.qte_livree));
  }, [derivedEtat, row.qte_livree]);

  async function persist(nextEtat: EtatExpedition, qteLivree: number) {
    const prevEtat = derivedEtat;
    const prevQty = row.qte_livree && row.qte_livree > 0 ? String(row.qte_livree) : '';
    setSaving(true);
    try {
      const isFullyDelivered =
        nextEtat === 'livree_tout' ||
        (nextEtat === 'livree_partiel' && totalQte > 0 && qteLivree >= totalQte);
      const finalEtat: EtatExpedition = isFullyDelivered ? 'livree_tout' : nextEtat;
      const finalQte = isFullyDelivered ? (totalQte || qteLivree) : Math.max(0, qteLivree);
      const r = await updateRow('commande_lignes', ligne.id, {
        etat_expedition: finalEtat,
        qte_livree: finalQte,
        expedie: isFullyDelivered,
      });
      if (r.queued) toast('Enregistré hors ligne – synchronisation au retour du réseau');
      else toast('État de livraison mis à jour ✔', 'ok');
      qc.invalidateQueries({ predicate: (q) => ['commandes', 'a_expedier'].includes(String(q.queryKey[0])) });
    } catch (e) {
      setEtat(prevEtat);
      setQtyDraft(prevQty);
      toast((e as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  }

  function handleSelectChange(next: EtatExpedition) {
    setEtat(next);
    if (next === 'non_pret') {
      setQtyDraft('');
      void persist('non_pret', 0);
    } else if (next === 'pret') {
      const preservedQte =
        row.qte_livree != null && totalQte > 0 && row.qte_livree >= totalQte ? 0 : (row.qte_livree ?? 0);
      if (preservedQte === 0) setQtyDraft('');
      void persist('pret', preservedQte);
    } else if (next === 'livree_tout') {
      if (totalQte > 0) setQtyDraft(String(totalQte));
      void persist('livree_tout', totalQte);
    }
    // Si 'livree_partiel', on attend que l'utilisateur saisisse la quantité et valide
  }

  function submitPartial() {
    const n = parseInt(qtyDraft, 10);
    if (!n || n <= 0) return toast('Indiquez une quantité livrée > 0', 'err');
    if (totalQte > 0 && n > totalQte) {
      return toast(`La quantité livrée (${n}) dépasse la quantité commandée (${totalQte})`, 'err');
    }
    void persist('livree_partiel', n);
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <select
        disabled={disabled || saving}
        value={etat}
        onChange={(e) => handleSelectChange(e.target.value as EtatExpedition)}
        aria-label="État de livraison"
        className={`min-h-[38px] rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:opacity-50 ${ETAT_STYLE[etat]}`}
      >
        <option value="non_pret" className="bg-white text-ink">Non prêt</option>
        <option value="pret" className="bg-white text-ink">Prêt</option>
        <option value="livree_tout" className="bg-white text-ink">Livrée (tout)</option>
        <option value="livree_partiel" className="bg-white text-ink">Quantité livrée…</option>
      </select>

      {etat === 'livree_partiel' && (
        <div className="flex items-center gap-1">
          <input
            type="number"
            min={1}
            max={totalQte || undefined}
            value={qtyDraft}
            onChange={(e) => setQtyDraft(e.target.value)}
            placeholder={totalQte ? `/${totalQte}` : 'Qté'}
            className="h-8 w-16 rounded-md border border-amber-400 bg-white px-2 text-center text-xs font-bold text-ink"
            aria-label="Quantité livrée"
          />
          <button
            type="button"
            disabled={saving}
            onClick={submitPartial}
            className="h-8 rounded-md bg-amber-600 px-2.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            OK
          </button>
        </div>
      )}

      {(row.qte_livree ?? 0) > 0 && !row.expedie && (
        <span className="text-[10px] font-semibold text-amber-800">
          Livrée : {row.qte_livree}{totalQte ? `/${totalQte}` : ''} pcs
        </span>
      )}
    </div>
  );
}
