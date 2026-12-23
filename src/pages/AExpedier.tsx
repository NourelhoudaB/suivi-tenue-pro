import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { updateRow } from '../lib/offline';
import { Card, Empty, Input, PageTitle, Seg, Spinner } from '../components/ui';
import { ToggleExpedie, type EtatExpedition } from '../components/ToggleExpedie';
import { generateBonLivraisonPdf, printBonCommandePdf, resolveTypeMarquageLabel } from '../lib/bonCommandePdf';
import { formatDate, formatDateTime } from '../lib/format';
import { useToast } from '../components/Toast';

interface Row {
  id: string;
  commande_id: string;
  reference: string;
  client: string;
  date_livraison: string | null;
  modele_code: string;
  modele_nom: string;
  taille: string;
  couleur: string;
  quantite: number;
  en_retard: boolean;
  type_ligne?: string | null;
  etat_expedition?: EtatExpedition | null;
  qte_livree?: number | null;
  commande_notes?: string | null;
}

interface DeliveredRow {
  id: string;
  commande_id: string;
  taille: string;
  couleur: string;
  quantite: number;
  expedie: boolean;
  expedie_at: string | null;
  etat_expedition?: EtatExpedition | null;
  qte_livree?: number | null;
  modeles?: { code: string; nom: string } | null;
  commandes?: { reference: string; clients?: { nom: string } | null } | null;
}

/** Liste live des lignes non expédiées (Realtime sur commande_lignes) + annulation des livraisons récentes. */
export default function AExpedier() {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'a_expedier' | 'livrees'>('a_expedier');
  const [q, setQ] = useState('');
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [undoBusy, setUndoBusy] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['a_expedier', 'liste'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('a_expedier')
        .select('*')
        .order('date_livraison', { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as Row[];
    },
  });

  const { data: delivered = [], isLoading: loadingDelivered } = useQuery({
    queryKey: ['a_expedier', 'livrees_recentes'],
    enabled: tab === 'livrees',
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commande_lignes')
        .select('id, commande_id, taille, couleur, quantite, expedie, expedie_at, etat_expedition, qte_livree, modeles(code, nom), commandes(reference, clients(nom))')
        .eq('expedie', true)
        .order('expedie_at', { ascending: false, nullsFirst: false })
        .limit(80);
      if (error) throw error;
      return (data ?? []) as unknown as DeliveredRow[];
    },
  });

  async function undoDelivered(row: DeliveredRow) {
    setUndoBusy(row.id);
    try {
      await updateRow('commande_lignes', row.id, {
        expedie: false,
        expedie_at: null,
        etat_expedition: 'non_pret',
        qte_livree: 0,
      });
      qc.invalidateQueries({ predicate: (qr) => ['commandes', 'a_expedier'].includes(String(qr.queryKey[0])) });
      toast('Livraison annulée — la pièce est revenue dans « À expédier » ✔', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setUndoBusy(null);
    }
  }

  const list = (data ?? []).filter(
    (r) => !q || `${r.client} ${r.reference} ${r.modele_code} ${r.modele_nom}`.toLowerCase().includes(q.toLowerCase()),
  );
  const groups = new Map<string, Row[]>();
  list.forEach((r) => groups.set(r.commande_id, [...(groups.get(r.commande_id) ?? []), r]));

  async function handlePdf(ls: Row[], kind: 'commande' | 'livraison') {
    const key = `${ls[0].commande_id}-${kind}`;
    setPdfBusy(key);
    try {
      const payload = {
        reference: ls[0].reference,
        client: ls[0].client,
        dateLivraison: ls[0].date_livraison,
        notes: ls[0].commande_notes,
        rows: ls.map((r) => ({
          article: r.modele_nom || r.modele_code,
          taille: r.taille,
          couleur: r.couleur,
          quantite: r.quantite,
          qte_livree: r.qte_livree,
          type_ligne: r.type_ligne,
        })),
      };
      if (kind === 'commande') {
        await printBonCommandePdf(payload);
        toast(`Impression du Bon de commande ${ls[0].reference} ouverte ✔`, 'ok');
      } else {
        await generateBonLivraisonPdf(payload);
        toast(`Bon de livraison BL-${ls[0].reference}.pdf téléchargé ✔`, 'ok');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur génération PDF', 'err');
    } finally {
      setPdfBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <span className="rounded-full bg-brand px-3 py-1 text-xs font-bold text-white">
            {data?.length ?? 0} ligne(s)
          </span>
        }
      >
        À expédier / Livraison
      </PageTitle>

      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { v: 'a_expedier', label: `À expédier (${data?.length ?? 0})` },
          { v: 'livrees', label: '✔ Livrées récemment (Annuler)' },
        ]}
      />

      <Input
        type="search"
        placeholder="Rechercher client, commande, modèle…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Rechercher"
      />

      {tab === 'livrees' ? (
        loadingDelivered ? (
          <Spinner />
        ) : (() => {
          const filteredDel = delivered.filter(
            (r) =>
              !q ||
              `${r.commandes?.clients?.nom ?? ''} ${r.commandes?.reference ?? ''} ${r.modeles?.nom ?? ''} ${r.modeles?.code ?? ''} ${r.couleur} ${r.taille}`
                .toLowerCase()
                .includes(q.toLowerCase()),
          );
          if (!filteredDel.length) return <Empty text="Aucune ligne livrée récemment." />;
          return (
            <div className="flex flex-col gap-2">
              {filteredDel.map((r) => (
                <Card key={r.id} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {r.commandes?.reference && (
                        <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                          {r.commandes.reference}
                        </span>
                      )}
                      {r.commandes?.clients?.nom && (
                        <span className="font-serif text-sm font-bold text-ink">{r.commandes.clients.nom}</span>
                      )}
                    </div>
                    <div className="mt-1 font-semibold text-ink">
                      {r.modeles?.nom || r.modeles?.code || 'Article'} · {r.taille} · {r.couleur || '—'} ·{' '}
                      <span className="text-brand">{r.quantite} pcs</span>
                    </div>
                    <div className="mt-0.5 text-xs text-gray-500">
                      ✔ Marquée livrée {r.expedie_at ? `le ${formatDateTime(r.expedie_at)}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={undoBusy === r.id}
                    onClick={() => {
                      if (confirm('Annuler le statut « Livrée » et remettre cette pièce dans À expédier ?')) {
                        void undoDelivered(r);
                      }
                    }}
                    className="min-h-[38px] shrink-0 rounded-lg border border-amber-400 bg-amber-50 px-3 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-40"
                  >
                    {undoBusy === r.id ? '…' : '↩ Annuler livrée'}
                  </button>
                </Card>
              ))}
            </div>
          );
        })()
      ) : isLoading ? (
        <Spinner />
      ) : groups.size === 0 ? (
        <Empty text="Tout est expédié" />
      ) : (
        [...groups.values()].map((ls) => {
          const cmdId = ls[0].commande_id;
          const totalPcs = ls.reduce((s, r) => s + r.quantite, 0);
          return (
            <section key={cmdId} className="flex flex-col gap-2">
              {/* Bandeau clair commande + impression Bon de commande / Bon de livraison */}
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 ${
                  ls[0].en_retard
                    ? 'border-red-300 border-l-4 border-l-brand bg-red-50/50'
                    : 'border-gray-200 bg-white'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                      {ls[0].reference}
                    </span>
                    <span className="font-serif text-sm font-bold text-ink">{ls[0].client}</span>
                    <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-gray-700">
                      {totalPcs} pcs
                    </span>
                  </div>
                  <div className={`mt-0.5 text-xs font-medium ${ls[0].en_retard ? 'text-brand' : 'text-gray-500'}`}>
                    {ls[0].en_retard ? 'En retard · ' : 'Livraison prévue : '}
                    {formatDate(ls[0].date_livraison)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={pdfBusy === `${cmdId}-commande`}
                    onClick={() => handlePdf(ls, 'commande')}
                    className="min-h-[36px] rounded-lg bg-ink px-3 text-xs font-semibold text-white transition-colors hover:bg-gray-800 disabled:opacity-50"
                  >
                    {pdfBusy === `${cmdId}-commande` ? 'PDF…' : 'Imprimer Bon de commande'}
                  </button>
                  <button
                    type="button"
                    disabled={pdfBusy === `${cmdId}-livraison`}
                    onClick={() => handlePdf(ls, 'livraison')}
                    className="min-h-[36px] rounded-lg border border-gray-300 bg-white px-3 text-xs font-semibold text-ink transition-colors hover:border-brand hover:text-brand disabled:opacity-50"
                  >
                    {pdfBusy === `${cmdId}-livraison` ? 'PDF…' : 'Bon de livraison (PDF)'}
                  </button>
                </div>
              </div>

              {ls.map((r) => {
                const typeMarquage = resolveTypeMarquageLabel(
                  { article: r.modele_nom || r.modele_code, type_ligne: r.type_ligne },
                  r.commande_notes,
                );
                return (
                  <Card key={r.id} className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-ink">
                        {r.modele_nom || r.modele_code} · {r.taille} · {r.couleur || '—'}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-gray-600">
                        <span>
                          Quantité : <strong className="text-ink">{r.quantite}</strong>
                        </span>
                        <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink">
                          {typeMarquage}
                        </span>
                      </div>
                    </div>
                    <ToggleExpedie
                      ligne={{
                        id: r.id,
                        expedie: false,
                        quantite: r.quantite,
                        etat_expedition: r.etat_expedition,
                        qte_livree: r.qte_livree,
                      }}
                    />
                  </Card>
                );
              })}
            </section>
          );
        })
      )}
    </div>
  );
}
