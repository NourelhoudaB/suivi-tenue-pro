import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { count, useMyTaches } from '../lib/queries';
import { Card, Empty, PageTitle, Spinner, StageTag, StatusBadge } from '../components/ui';
import { STAGES, STAGE_LABELS, STATUT_CLASSES, STATUT_ICONS, STATUT_LABELS } from '../lib/constants';
import type { Statut } from '../lib/types';
import { formatDate, formatDateTime, isLate } from '../lib/format';

const LEGACY_STATUT_ORDER: Record<Statut, number> = {
  a_faire: 0,
  en_cours: 1,
  bloque: 2,
  termine: 3,
};

export default function Taches() {
  const { profile } = useAuth();
  const { data, isLoading } = useMyTaches();
  const manager = !!profile && ['admin', 'responsable'].includes(profile.role);
  const sorted = data
    ? [...data].sort((a, b) => (LEGACY_STATUT_ORDER[a.status] ?? 2) - (LEGACY_STATUT_ORDER[b.status] ?? 2))
    : [];
  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<span className="rounded-full bg-ink px-3 py-1 text-sm font-bold text-white">{data?.length ?? 0}</span>}>Mes tâches</PageTitle>
      <div className="grid grid-cols-4 gap-2">
        {(['a_faire', 'en_cours', 'termine', 'bloque'] as Statut[]).map((s) => (
          <div key={s} className={`flex flex-col items-center rounded border p-2 ${STATUT_CLASSES[s]}`}>
            <span className="text-2xl font-bold">{count(data, s)}</span>
            <span className="text-center text-[11px] font-semibold">{STATUT_ICONS[s]} {STATUT_LABELS[s]}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        {STAGES.map((s) => {
          const n = data?.filter((t) => t.stage === s).length ?? 0;
          return n > 0 && <span key={s} className="rounded bg-surface px-2 py-1"><b>{STAGE_LABELS[s]}</b> : {n}</span>;
        })}
      </div>
      {isLoading ? <Spinner /> : !sorted.length ? <Empty text="Aucune tâche assignée" /> : (
        <ul className="flex flex-col gap-2">
          {sorted.map((t) => {
            const o = t.ordres_production;
            const target = manager || profile?.role === t.stage ? `/etape/${t.stage}` : '#';
            return (
              <li key={t.id}>
                <Link to={target}>
                  <Card className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-serif font-bold">{o?.numero} <span className="text-sm font-normal text-gray-600">· {o?.modeles?.code}</span></span>
                      <StatusBadge status={t.status} />
                    </div>
                    <div className="text-sm text-gray-700">{o?.commandes?.clients?.nom} · Qté {o?.quantite}</div>
                    <div className="flex items-center justify-between text-sm">
                      <StageTag stage={t.stage} />
                      <span className={isLate(t.due_date) && t.status !== 'termine' ? 'font-semibold text-brand' : 'text-gray-600'}>
                        {t.status === 'termine' ? `✔ ${formatDateTime(t.finished_at)}` : `📅 ${formatDate(t.due_date)}`}
                      </span>
                    </div>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
