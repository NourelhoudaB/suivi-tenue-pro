import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { supabase } from '../lib/supabase';
import type { Bundle, Ordre } from '../lib/types';
import { Btn, Empty, Spinner } from '../components/ui';
import { ORDRE_SELECT } from '../components/Ordre';
import { formatDate } from '../lib/format';

function Qr({ text }: { text: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(text, { margin: 1, width: 220, errorCorrectionLevel: 'M' })
      .then((url) => { if (active) setSrc(url); })
      .catch(() => { if (active) setSrc(''); });
    return () => { active = false; };
  }, [text]);
  return src ? <img src={src} alt={`QR ${text}`} className="h-32 w-32" /> : <div className="h-32 w-32" />;
}

/** Tickets imprimables : un QR par bundle {ordre id, n° bundle, taille, qté}. */
export default function Ticket() {
  const { ordreId } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['bundles', 'tickets', ordreId],
    queryFn: async () => {
      const [o, b] = await Promise.all([
        supabase.from('ordres_production').select(ORDRE_SELECT).eq('id', ordreId!).single(),
        supabase.from('bundles').select('*').eq('ordre_id', ordreId!).order('numero'),
      ]);
      if (o.error) throw o.error;
      if (b.error) throw b.error;
      return { ordre: o.data as unknown as Ordre, bundles: b.data as Bundle[] };
    },
  });
  if (isLoading) return <Spinner />;
  if (!data?.bundles.length) return <Empty text="Aucun ticket" />;
  const { ordre, bundles } = data;
  return (
    <div>
      <div className="no-print mb-4 flex gap-2">
        <Link to="/ordres" className="flex min-h-[48px] items-center rounded border px-4">← Retour</Link>
        <Btn onClick={() => window.print()}>🖨 Imprimer ({bundles.length})</Btn>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:grid-cols-2">
        {bundles.map((b) => (
          <div key={b.id} className="ticket flex items-center gap-3 rounded border-2 border-ink p-3">
            <Qr text={JSON.stringify({ o: ordre.id, n: ordre.numero, b: b.numero, t: b.taille, q: b.quantite })} />
            <div className="leading-tight">
              <div className="font-serif text-xl font-bold">{b.numero}</div>
              <div className="text-sm">{ordre.commandes?.clients?.nom}</div>
              <div className="text-sm">{ordre.commandes?.reference} · {ordre.modeles?.code}</div>
              <div className="mt-1 text-2xl font-bold">T. {b.taille} · {b.quantite} pcs</div>
              <div className="text-xs text-gray-600">Livraison {formatDate(ordre.due_date)}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
