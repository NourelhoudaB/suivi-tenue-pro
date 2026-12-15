import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { updateRow, usePatched } from '../lib/offline';
import type { Ordre, Statut } from '../lib/types';
import { Btn, Card, PrioTag, StatusBadge } from './ui';
import { useToast } from './Toast';
import { formatDate, isLate } from '../lib/format';

export const ORDRE_SELECT = '*, commandes(reference, clients(nom)), modeles(code, nom)';

/** Boutons d'action 3 taps : Démarrer → Terminer (+ Bloquer). Fonctionne hors ligne. */
export function StatusActions({ id, status, extra, finishLabel = 'Terminer ✔', canFinish = true, disabled }: {
  id: string; status: Statut; extra?: Record<string, unknown>; finishLabel?: string; canFinish?: boolean; disabled?: boolean;
}) {
  const { session, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const row = usePatched('ordres_production', { id, status });
  const go = async (s: Statut) => {
    try {
      const patch: Record<string, unknown> = { status: s, ...(s === 'termine' ? extra : {}) };
      if (s === 'en_cours' && session?.user.id && !hasAnyRole(['admin', 'responsable'])) {
        patch.assigned_to = session.user.id;
      }
      const r = await updateRow('ordres_production', id, patch);
      if (r.queued) toast('Enregistré hors ligne – synchronisation au retour du réseau');
      qc.invalidateQueries({ predicate: (q) => ['ordres', 'file_coupe', 'taches', 'bundles', 'dashboard'].includes(String(q.queryKey[0])) });
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  const st = row.status;
  return (
    <div className="flex flex-col gap-2">
      {st === 'a_faire' && <Btn variant="orange" disabled={disabled} onClick={() => go('en_cours')}>▶ Démarrer</Btn>}
      {st === 'en_cours' && <Btn variant="green" disabled={disabled || !canFinish} onClick={() => go('termine')}>{finishLabel}</Btn>}
      {st === 'bloque' && <Btn variant="orange" disabled={disabled} onClick={() => go('en_cours')}>▶ Reprendre</Btn>}
      {(st === 'a_faire' || st === 'en_cours') && <Btn variant="danger" disabled={disabled} onClick={() => go('bloque')}>⚠ Bloquer</Btn>}
      {st === 'termine' && <p className="text-center font-semibold text-green-700">✔ Terminé</p>}
    </div>
  );
}

export function OrdreHeader({ o }: { o: Ordre & { assigne_nom?: string | null } }) {
  const row = usePatched('ordres_production', o);
  return (
    <div className="flex items-start justify-between gap-2">
      <div>
        <div className="font-serif text-lg font-bold">{o.numero} <span className="text-sm font-normal text-gray-600">· {o.modeles?.code}</span></div>
        <div className="text-sm text-gray-700">{o.commandes?.clients?.nom} · {o.commandes?.reference}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          <span>Qté <b>{o.quantite}</b></span>
          <span className={isLate(o.due_date) && row.status !== 'termine' ? 'font-semibold text-brand' : ''}>
            📅 {formatDate(o.due_date)}{isLate(o.due_date) && row.status !== 'termine' ? ' – retard' : ''}
          </span>
          <PrioTag p={o.priority} />
        </div>
      </div>
      <StatusBadge status={row.status} />
    </div>
  );
}

export function OrdreCard({ o, children }: { o: Ordre; children?: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-3">
      <OrdreHeader o={o} />
      {children}
    </Card>
  );
}

/** L'utilisateur peut-il agir sur cet ordre ? (assigné à lui, ou manager) */
export function useCanAct(assignedTo: string | null) {
  const { profile } = useAuth();
  if (!profile) return false;
  return ['admin', 'responsable'].includes(profile.role) || assignedTo === profile.id;
}
