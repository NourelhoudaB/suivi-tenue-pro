import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ToggleExpedie } from '../components/ToggleExpedie';
import { formatDate } from '../lib/format';

interface Row {
  id: string; commande_id: string; reference: string; client: string; date_livraison: string | null;
  modele_code: string; modele_nom: string; taille: string; couleur: string; quantite: number; en_retard: boolean;
}

/** Liste live des lignes non expédiées (Realtime sur commande_lignes). */
export default function AExpedier() {
  const [q, setQ] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['a_expedier', 'liste'],
    queryFn: async () => {
      const { data, error } = await supabase.from('a_expedier').select('*').order('date_livraison', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as Row[];
    },
  });
  const list = (data ?? []).filter((r) => !q || `${r.client} ${r.reference} ${r.modele_code}`.toLowerCase().includes(q.toLowerCase()));
  const groups = new Map<string, Row[]>();
  list.forEach((r) => groups.set(r.commande_id, [...(groups.get(r.commande_id) ?? []), r]));

  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<span className="rounded-full bg-brand px-3 py-1 text-sm font-bold text-white">{data?.length ?? 0}</span>}>À expédier</PageTitle>
      <Input type="search" placeholder="Rechercher client, commande, modèle…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
      {isLoading ? <Spinner /> : groups.size === 0 ? <Empty text="Tout est expédié 🎉" /> : (
        [...groups.values()].map((ls) => (
          <section key={ls[0].commande_id} className="flex flex-col gap-2">
            <div className={`flex items-center justify-between rounded px-3 py-2 ${ls[0].en_retard ? 'border-2 border-brand text-brand' : 'bg-surface'}`}>
              <Link to={`/commandes/${ls[0].commande_id}`} className="font-serif font-bold">{ls[0].reference} · {ls[0].client}</Link>
              <span className="text-sm font-semibold">{ls[0].en_retard ? '⚠ ' : '🚚 '}{formatDate(ls[0].date_livraison)}</span>
            </div>
            {ls.map((r) => (
              <Card key={r.id} className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{r.modele_code} · {r.taille} · {r.couleur || '—'}</div>
                  <div className="text-sm text-gray-600">Quantité : <b>{r.quantite}</b></div>
                </div>
                <ToggleExpedie ligne={{ id: r.id, expedie: false }} />
              </Card>
            ))}
          </section>
        ))
      )}
    </div>
  );
}
