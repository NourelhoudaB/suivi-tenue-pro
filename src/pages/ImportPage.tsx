import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { CSV_TEMPLATE, parseFile, validateRows, type ImportRow } from '../lib/importer';
import { Btn, Card, PageTitle } from '../components/ui';
import { useToast } from '../components/Toast';
import { formatDate } from '../lib/format';

export default function ImportPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string | null>(null);

  const onFile = async (f: File | undefined) => {
    setReport(null);
    if (!f) return;
    setFileName(f.name);
    try {
      const raw = await parseFile(f);
      const res = validateRows(raw);
      setRows(res.rows); setMissing(res.missing);
    } catch { toast('Fichier illisible', 'err'); }
  };

  const ok = rows.filter((r) => r.errors.length === 0);
  const ko = rows.length - ok.length;

  const run = async () => {
    setBusy(true);
    try {
      const clientNames = [...new Set(ok.map((r) => r.client))];
      const codes = [...new Set(ok.map((r) => r.modele))];
      const refs = [...new Set(ok.map((r) => r.reference))];

      let e = (await supabase.from('clients').upsert(clientNames.map((nom) => ({ nom })), { onConflict: 'nom', ignoreDuplicates: true })).error;
      if (e) throw e;
      e = (await supabase.from('modeles').upsert(codes.map((code) => ({ code, nom: code })), { onConflict: 'code', ignoreDuplicates: true })).error;
      if (e) throw e;
      const cl = await supabase.from('clients').select('id,nom').in('nom', clientNames);
      const mo = await supabase.from('modeles').select('id,code').in('code', codes);
      const ex = await supabase.from('commandes').select('reference').in('reference', refs);
      if (cl.error || mo.error || ex.error) throw (cl.error || mo.error || ex.error);
      const existing = new Set(ex.data!.map((x) => x.reference));
      const clientId = new Map(cl.data!.map((x) => [x.nom, x.id]));
      const modeleId = new Map(mo.data!.map((x) => [x.code, x.id]));

      const newRefs = refs.filter((r) => !existing.has(r));
      const first = new Map(ok.map((r) => [r.reference, r]));
      if (newRefs.length) {
        const ins = await supabase.from('commandes').insert(newRefs.map((ref) => ({
          reference: ref, client_id: clientId.get(first.get(ref)!.client), date_livraison: first.get(ref)!.dateLivraison,
        })));
        if (ins.error) throw ins.error;
      }
      const cmd = await supabase.from('commandes').select('id,reference').in('reference', newRefs);
      if (cmd.error) throw cmd.error;
      const cmdId = new Map(cmd.data!.map((x) => [x.reference, x.id]));
      const lignes = ok.filter((r) => !existing.has(r.reference)).map((r) => ({
        commande_id: cmdId.get(r.reference), modele_id: modeleId.get(r.modele),
        taille: r.taille, couleur: r.couleur, quantite: r.quantite,
      }));
      for (let i = 0; i < lignes.length; i += 200) {
        const r = await supabase.from('commande_lignes').insert(lignes.slice(i, i + 200));
        if (r.error) throw r.error;
      }
      setReport(`✔ ${newRefs.length} commande(s) et ${lignes.length} ligne(s) importées.` +
        (existing.size ? ` ${existing.size} commande(s) déjà existante(s) ignorée(s) : ${[...existing].join(', ')}.` : ''));
      setRows([]);
      qc.invalidateQueries({
        predicate: (q) => ['commandes', 'a_expedier', 'besoin', 'dashboard', 'clients', 'modeles'].includes(String(q.queryKey[0])),
      });
    } catch (err) {
      toast((err as Error).message || 'Échec de l\'import', 'err');
    } finally { setBusy(false); }
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob(['\uFEFF' + CSV_TEMPLATE], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = 'modele-import-commandes.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Importer le « sheet commercial »</PageTitle>
      <Card className="flex flex-col gap-3">
        <p className="text-sm text-gray-700">Colonnes : <b>Client, Référence commande, Date livraison, Modèle, Taille, Couleur, Quantité</b> (CSV « ; » ou « , », ou Excel).</p>
        <label className="flex min-h-[56px] cursor-pointer items-center justify-center rounded border-2 border-dashed border-brand font-semibold text-brand">
          📄 Choisir un fichier CSV / Excel
          <input type="file" accept=".csv,.xlsx,.xls,text/csv" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <Btn variant="ghost" onClick={downloadTemplate}>⬇ Télécharger un modèle CSV</Btn>
        {fileName && <p className="text-sm">Fichier : {fileName}</p>}
      </Card>

      {missing.length > 0 && <p role="alert" className="rounded border-2 border-brand p-3 text-sm text-brand">Colonnes manquantes : {missing.join(', ')}</p>}
      {report && <p className="rounded bg-green-100 p-3 text-green-800">{report} <Link to="/a-expedier" className="font-semibold underline">Voir À expédier</Link></p>}

      {rows.length > 0 && (
        <>
          <div className="flex gap-3 text-sm font-semibold">
            <span className="text-green-700">✔ {ok.length} valide(s)</span>
            {ko > 0 && <span className="text-brand">⚠ {ko} en erreur (ignorées)</span>}
          </div>
          <div className="overflow-x-auto rounded border border-gray-200">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-surface"><tr>{['L.', 'Client', 'Réf.', 'Livraison', 'Modèle', 'Taille', 'Couleur', 'Qté', 'Contrôle'].map((h) => <th key={h} className="px-2 py-2">{h}</th>)}</tr></thead>
              <tbody>
                {rows.slice(0, 100).map((r) => (
                  <tr key={r.line} className={r.errors.length ? 'bg-red-50 text-brand' : 'border-t'}>
                    <td className="px-2 py-1">{r.line}</td><td className="px-2">{r.client}</td><td className="px-2">{r.reference}</td>
                    <td className="px-2">{formatDate(r.dateLivraison)}</td><td className="px-2">{r.modele}</td><td className="px-2">{r.taille}</td>
                    <td className="px-2">{r.couleur}</td><td className="px-2">{r.quantite}</td><td className="px-2">{r.errors.join(', ') || '✔'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 100 && <p className="text-xs text-gray-500">Aperçu limité aux 100 premières lignes.</p>}
          <Btn onClick={run} disabled={busy || ok.length === 0}>{busy ? 'Import en cours…' : `Importer ${ok.length} ligne(s)`}</Btn>
        </>
      )}
    </div>
  );
}
