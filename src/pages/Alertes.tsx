import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useNotifications } from '../lib/hooks';
import { Btn, Empty, PageTitle, Spinner } from '../components/ui';
import { formatDateTime } from '../lib/format';
import type { Notif } from '../lib/types';

const ICON: Record<string, string> = { etape: '➡️', assignation: '👤', stock: '📉', retard: '⏰' };

export default function Alertes() {
  const qc = useQueryClient();
  const { data, isLoading } = useNotifications();
  const read = useMutation({
    mutationFn: async (ids: string[]) => { await supabase.from('notifications').update({ lu: true }).in('id', ids); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = data?.filter((n) => !n.lu) ?? [];
  const Item = ({ n }: { n: Notif }) => {
    const inner = (
      <div className={`flex gap-3 rounded border p-3 ${n.lu ? 'border-gray-200 bg-white' : 'border-brand bg-red-50'}`}>
        <span className="text-2xl" aria-hidden>{ICON[n.type] ?? '🔔'}</span>
        <div className="flex-1">
          <div className="font-semibold">{n.titre}</div>
          <div className="text-sm text-gray-700">{n.message}</div>
          <div className="text-xs text-gray-500">{formatDateTime(n.created_at)}</div>
        </div>
        {!n.lu && <span className="mt-1 h-3 w-3 rounded-full bg-brand" aria-label="Non lu" />}
      </div>
    );
    return n.lien
      ? <Link to={n.lien} onClick={() => !n.lu && read.mutate([n.id])}>{inner}</Link>
      : <button className="w-full text-left" onClick={() => !n.lu && read.mutate([n.id])}>{inner}</button>;
  };
  return (
    <div className="flex flex-col gap-3">
      <PageTitle right={unread.length > 0 && <Btn variant="ghost" onClick={() => read.mutate(unread.map((n) => n.id))}>Tout lire</Btn>}>Alertes</PageTitle>
      {isLoading ? <Spinner /> : !data?.length ? <Empty text="Aucune notification" /> : data.map((n) => <Item key={n.id} n={n} />)}
    </div>
  );
}
