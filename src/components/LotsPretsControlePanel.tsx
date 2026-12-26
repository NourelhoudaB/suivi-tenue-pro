import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { FinitionSuivi } from '../lib/types';
import { Btn, Card, Empty, Input, Spinner } from './ui';
import { useToast } from './Toast';

interface LotPretRow extends FinitionSuivi {
  commandes?: { reference: string; clients?: { nom: string } | null } | null;
}

export function useLotsPretsControleCount() {
  return useQuery({
    queryKey: ['finition_suivi', 'lots_prets_stock_count'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('finition_suivi')
        .select('id, qte_pret_non_stocke, qte_fini_stocke')
        .or('qte_pret_non_stocke.gt.0,qte_fini_stocke.gt.0');
      if (error || !data) return { totalLots: 0, aPrendrePcs: 0, enStockPcs: 0 };
      let aPrendrePcs = 0;
      let enStockPcs = 0;
      for (const r of data as { qte_pret_non_stocke: number; qte_fini_stocke: number }[]) {
        aPrendrePcs += Number(r.qte_pret_non_stocke) || 0;
        enStockPcs += Number(r.qte_fini_stocke) || 0;
      }
      return { totalLots: data.length, aPrendrePcs, enStockPcs };
    },
  });
}

/** Vue dédiée au Responsable Stock : uniquement les pièces contrôlées & emballées à prendre en Stock puis expédier. */
export function LotsPretsControlePanel({ search = '' }: { search?: string }) {
  const { session, profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const canTakeStock = hasAnyRole(['responsable_stock', 'ordo', 'responsable', 'admin']);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, { prendre?: string; expedier?: string }>>({});

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['finition_suivi', 'lots_prets_stock'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('finition_suivi')
        .select('*, commandes(reference, clients(nom))')
        .or('qte_pret_non_stocke.gt.0,qte_fini_stocke.gt.0')
        .order('updated_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as LotPretRow[];
    },
  });

  const stockAction = useMutation({
    mutationFn: async ({ row, mode }: { row: LotPretRow; mode: 'prendre' | 'expedier' }) => {
      const dr = qtyDrafts[row.id] ?? {};
      const defaultVal = mode === 'prendre' ? row.qte_pret_non_stocke : row.qte_fini_stocke;
      const raw = mode === 'prendre' ? dr.prendre : dr.expedier;
      const qte = Math.max(0, parseInt(raw ?? String(defaultVal || 0), 10) || 0);
      if (qte <= 0) throw new Error('Indiquez la quantité (> 0)');

      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = {
        updated_by: session?.user.id ?? null,
        updated_at: nowIso,
      };
      if (mode === 'prendre') {
        const move = Math.min(qte, Math.max(0, row.qte_pret_non_stocke || 0)) || qte;
        patch.qte_pret_non_stocke = Math.max(0, (row.qte_pret_non_stocke || 0) - move);
        patch.qte_fini_stocke = (row.qte_fini_stocke || 0) + qte;
      } else {
        const move = Math.min(qte, Math.max(0, row.qte_fini_stocke || 0)) || qte;
        patch.qte_fini_stocke = Math.max(0, (row.qte_fini_stocke || 0) - move);
        patch.qte_livree = (row.qte_livree || 0) + qte;
      }

      const { error: uErr } = await supabase.from('finition_suivi').update(patch).eq('id', row.id);
      if (uErr) throw uErr;

      const { error: mErr } = await supabase.from('finition_mouvements').insert({
        finition_suivi_id: row.id,
        commande_id: row.commande_id,
        type_action: mode === 'prendre' ? 'reception_stock' : 'livraison',
        quantite: qte,
        note: mode === 'prendre' ? 'Pris en Stock (contrôlé & emballé)' : 'Sorti en expédition par Stock',
        auteur_id: session?.user.id ?? null,
        auteur_nom: profile?.full_name || 'Responsable Stock',
      });
      if (mErr) throw mErr;
      return { mode, qte };
    },
    onSuccess: ({ mode, qte }, vars) => {
      qc.invalidateQueries({ queryKey: ['finition_suivi'] });
      qc.invalidateQueries({ queryKey: ['finition_mouvements', vars.row.id] });
      setQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[vars.row.id];
        return next;
      });
      toast(
        mode === 'prendre'
          ? `📦 ${qte} pcs prises en Stock (Fini stocké) ✔`
          : `🚚 ${qte} pcs sorties en expédition ✔`,
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const q = search.trim().toLowerCase();
  const filtered = rows.filter((r) => {
    if (!q) return true;
    return `${r.commandes?.reference ?? ''} ${r.commandes?.clients?.nom ?? ''} ${r.article} ${r.couleur} ${r.taille}`
      .toLowerCase()
      .includes(q);
  });

  if (isLoading) return <Spinner />;
  if (filtered.length === 0) {
    return <Empty text="Aucune pièce contrôlée et emballée en attente de prise en charge Stock." />;
  }

  return (
    <div className="flex flex-col gap-2.5">
      {filtered.map((row) => {
        const dr = qtyDrafts[row.id] ?? {};
        const prendreVal = dr.prendre ?? (row.qte_pret_non_stocke > 0 ? String(row.qte_pret_non_stocke) : '');
        const expedierVal = dr.expedier ?? (row.qte_fini_stocke > 0 ? String(row.qte_fini_stocke) : '');

        return (
          <Card key={row.id} className="flex flex-col gap-2.5 p-3.5 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {row.commandes?.reference && (
                    <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                      {row.commandes.reference}
                    </span>
                  )}
                  {row.commandes?.clients?.nom && (
                    <span className="font-bold text-ink">{row.commandes.clients.nom}</span>
                  )}
                  {row.qte_pret_non_stocke > 0 && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold text-amber-950">
                      📦 {row.qte_pret_non_stocke} prêtes à prendre
                    </span>
                  )}
                  {row.qte_fini_stocke > 0 && (
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-extrabold text-blue-950">
                      🏢 {row.qte_fini_stocke} en Stock (à expédier)
                    </span>
                  )}
                  {row.qte_livree > 0 && (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                      🚚 {row.qte_livree} expédiées
                    </span>
                  )}
                </div>
                <div className="mt-1 font-serif text-sm font-bold text-ink">
                  {row.article}
                  {row.couleur ? ` · ${row.couleur}` : ''}
                  {row.taille ? ` · T.${row.taille}` : ''}{' '}
                  <span className="text-gray-500">({row.qte_emballee} emballées / {row.qte_commandee} cmd)</span>
                </div>
              </div>
            </div>

            {canTakeStock && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-2">
                {row.qte_pret_non_stocke > 0 && (
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={1}
                      max={row.qte_pret_non_stocke}
                      value={prendreVal}
                      onChange={(e) =>
                        setQtyDrafts((p) => ({ ...p, [row.id]: { ...(p[row.id] ?? {}), prendre: e.target.value } }))
                      }
                      className="!min-h-[34px] w-20 bg-white text-xs font-bold"
                    />
                    <Btn
                      type="button"
                      variant="green"
                      disabled={stockAction.isPending}
                      onClick={() => stockAction.mutate({ row, mode: 'prendre' })}
                      className="!min-h-[34px] text-xs font-bold"
                    >
                      📦 Prendre → Stock
                    </Btn>
                  </div>
                )}

                {row.qte_fini_stocke > 0 && (
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={1}
                      max={row.qte_fini_stocke}
                      value={expedierVal}
                      onChange={(e) =>
                        setQtyDrafts((p) => ({ ...p, [row.id]: { ...(p[row.id] ?? {}), expedier: e.target.value } }))
                      }
                      className="!min-h-[34px] w-20 bg-white text-xs font-bold"
                    />
                    <Btn
                      type="button"
                      variant="orange"
                      disabled={stockAction.isPending}
                      onClick={() => stockAction.mutate({ row, mode: 'expedier' })}
                      className="!min-h-[34px] text-xs font-bold"
                    >
                      🚚 Sortir en expédition
                    </Btn>
                  </div>
                )}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
