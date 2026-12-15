import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { supabase } from '../lib/supabase';
import type { Bundle } from '../lib/types';
import { Btn, Card, Input, PageTitle } from '../components/ui';
import { BundlePicker } from '../components/BundlePicker';
import { useToast } from '../components/Toast';

function extractNumero(text: string): string {
  try { const j = JSON.parse(text); if (j.b) return String(j.b); } catch { /* texte simple */ }
  return text.trim();
}

export default function Scan() {
  const toast = useToast();
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [manual, setManual] = useState('');
  const [scanning, setScanning] = useState(false);
  const scanner = useRef<Html5Qrcode | null>(null);

  const find = async (numero: string) => {
    const { data, error } = await supabase.from('bundles').select('*').eq('numero', numero).maybeSingle();
    if (error || !data) { toast('Bundle introuvable : ' + numero, 'err'); return; }
    setBundle(data as Bundle);
  };

  const stop = async () => {
    const s = scanner.current;
    if (s?.isScanning) await s.stop();
    setScanning(false);
  };
  const start = async () => {
    setBundle(null);
    setScanning(true);
    try {
      scanner.current = new Html5Qrcode('qr-reader');
      await scanner.current.start({ facingMode: 'environment' }, { fps: 10, qrbox: 240 },
        async (text) => { await stop(); await find(extractNumero(text)); }, () => {});
    } catch {
      setScanning(false);
      toast('Caméra indisponible – saisissez le numéro', 'err');
    }
  };
  useEffect(() => () => { void stop(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Scanner un ticket</PageTitle>
      <div id="qr-reader" className={scanning ? 'overflow-hidden rounded border-2 border-brand' : 'hidden'} />
      {!scanning
        ? <Btn onClick={start}>📷 {bundle ? 'Scanner un autre ticket' : 'Lancer la caméra'}</Btn>
        : <Btn variant="ghost" onClick={stop}>Arrêter la caméra</Btn>}
      <Card className="flex gap-2">
        <Input className="flex-1" placeholder="Ou saisir : OP-0009-B02" value={manual} onChange={(e) => setManual(e.target.value)} aria-label="Numéro de bundle" />
        <Btn disabled={!manual.trim()} onClick={() => find(manual.trim().toUpperCase())}>OK</Btn>
      </Card>
      {bundle && <BundlePicker key={bundle.id} b={bundle} />}
    </div>
  );
}
