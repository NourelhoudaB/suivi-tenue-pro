import { useQueryClient } from '@tanstack/react-query';
import type { Bundle, SousStatut } from '../lib/types';
import { SOUS_STATUT_CLASSES, SOUS_STATUT_LABELS } from '../lib/constants';
import { updateRow, usePatched } from '../lib/offline';
import { useAuth } from '../lib/auth';
import { Card, Seg } from './ui';
import { useToast } from './Toast';

/** Sélecteur rapide du sous-statut d'un bundle (Prêt / En sous-assemblage / En attente / Terminé). */
export function BundlePicker({ b, onChanged }: { b: Bundle; onChanged?: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { profile } = useAuth();
  const row = usePatched('bundles', b);
  const can = !!profile && ['admin', 'responsable', 'semi_fini'].includes(profile.role);
  const change = async (s: SousStatut) => {
    try {
      const r = await updateRow('bundles', b.id, { sous_statut: s });
      if (r.queued) toast('Enregistré hors ligne – synchronisation au retour du réseau');
      qc.invalidateQueries({ predicate: (q) => ['bundles', 'ordres', 'dashboard', 'taches'].includes(String(q.queryKey[0])) });
      onChanged?.();
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="font-serif text-lg font-bold">{b.numero}</span>
        <span className="text-sm">T. <b>{b.taille}</b> · <b>{b.quantite}</b> pcs</span>
      </div>
      <Seg disabled={!can} value={row.sous_statut} onChange={change}
        options={(Object.keys(SOUS_STATUT_LABELS) as SousStatut[]).map((s) => ({ v: s, label: SOUS_STATUT_LABELS[s], cls: SOUS_STATUT_CLASSES[s] + ' border' }))} />
    </Card>
  );
}
