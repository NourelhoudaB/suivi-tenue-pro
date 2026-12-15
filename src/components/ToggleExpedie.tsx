import { useQueryClient } from '@tanstack/react-query';
import { updateRow, usePatched } from '../lib/offline';
import { useToast } from './Toast';
import { TiqueTique } from './ui';

/** Ligne avec bouton tique-tique Expédié (fonctionne hors-ligne : mise en file d'attente). */
export function ToggleExpedie<T extends { id: string; expedie: boolean }>({ ligne, disabled }: { ligne: T; disabled?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const row = usePatched('commande_lignes', ligne);
  const pending = row.expedie !== ligne.expedie;
  const toggle = async (v: boolean) => {
    try {
      const r = await updateRow('commande_lignes', ligne.id, { expedie: v });
      if (r.queued) toast('Enregistré hors ligne – synchronisation au retour du réseau');
      qc.invalidateQueries({ predicate: (q) => ['commandes', 'a_expedier'].includes(String(q.queryKey[0])) });
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  return <TiqueTique checked={row.expedie} onChange={toggle} disabled={disabled} pending={pending} />;
}
