import { useMemo, useState } from 'react';
import { SERVICE_ACHAT_LABELS } from '../../lib/constants';
import { formatDateTime } from '../../lib/format';
import { formatTnd } from '../../lib/bonCommandeAchatPdf';
import type { DemandeAchat, FinanceAuditLog, ServiceAchat } from '../../lib/types';
import { Btn, Card, Empty, Input } from '../ui';

function effectiveAmount(d: DemandeAchat): number {
  if (d.montant_reel != null && Number(d.montant_reel) > 0) return Number(d.montant_reel);
  if (d.montant_estime != null && Number(d.montant_estime) > 0) return Number(d.montant_estime);
  if (d.prix_unitaire != null && Number(d.prix_unitaire) > 0) return Number(d.prix_unitaire) * (Number(d.quantite) || 0);
  return 0;
}

const ACTION_BADGE: Record<string, string> = {
  approve: 'bg-emerald-100 text-emerald-900',
  refuse: 'bg-red-100 text-brand',
  report: 'bg-purple-100 text-purple-900',
  emit_bc: 'bg-blue-100 text-blue-900',
  save_payment: 'bg-indigo-100 text-indigo-900',
  save: 'bg-gray-100 text-gray-800',
  budget: 'bg-amber-100 text-amber-900',
};

const ACTION_LABEL: Record<string, string> = {
  approve: 'Approbation',
  refuse: 'Refus',
  report: 'Report',
  emit_bc: 'Émission BC',
  save_payment: 'Paiement',
  save: 'Ajustement',
  budget: 'Budget',
};

export function FinanceAuditAndReportingTab({
  demandes,
  auditLogs,
  mois,
  onExportCsv,
}: {
  demandes: DemandeAchat[];
  auditLogs: FinanceAuditLog[];
  mois: string;
  onExportCsv: (scope: 'month' | 'all') => void;
}) {
  const [auditSearch, setAuditSearch] = useState('');

  // 1. Évolution mensuelle (6 derniers mois présents ou autour du mois sélectionné)
  const monthlySeries = useMemo(() => {
    const map = new Map<string, number>();
    const [yStr, mStr] = mois.split('-');
    const baseY = parseInt(yStr, 10) || new Date().getFullYear();
    const baseM = (parseInt(mStr, 10) || new Date().getMonth() + 1) - 1;
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(baseY, baseM - i, 1);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      map.set(key, 0);
    }
    for (const d of demandes) {
      if (d.statut !== 'acceptee' && d.statut !== 'commandee' && d.statut !== 'recue') continue;
      const m = (d.created_at || '').slice(0, 7);
      if (map.has(m)) {
        map.set(m, (map.get(m) ?? 0) + effectiveAmount(d));
      }
    }
    const items = [...map.entries()].map(([month, total]) => ({ month, total }));
    const max = Math.max(1, ...items.map((x) => x.total));
    const qTotal = items.slice(-3).reduce((s, x) => s + x.total, 0);
    return { items, max, qTotal };
  }, [demandes, mois]);

  // 2. Dépenses par service sur le trimestre (3 derniers mois)
  const byService = useMemo(() => {
    const recentMonths = new Set(monthlySeries.items.slice(-3).map((x) => x.month));
    const map = new Map<ServiceAchat, number>();
    for (const d of demandes) {
      if (d.statut !== 'acceptee' && d.statut !== 'commandee' && d.statut !== 'recue') continue;
      if (!recentMonths.has((d.created_at || '').slice(0, 7))) continue;
      map.set(d.service, (map.get(d.service) ?? 0) + effectiveAmount(d));
    }
    const list = [...map.entries()]
      .map(([service, total]) => ({ service, total }))
      .sort((a, b) => b.total - a.total);
    const max = Math.max(1, ...list.map((x) => x.total));
    return { list, max };
  }, [demandes, monthlySeries.items]);

  // 3. Top fournisseurs
  const topFournisseurs = useMemo(() => {
    const map = new Map<string, { nom: string; total: number; nb: number }>();
    for (const d of demandes) {
      if (d.statut !== 'commandee' && d.statut !== 'recue') continue;
      const nom = (d.fournisseur || 'Non renseigné').trim();
      const cur = map.get(nom) ?? { nom, total: 0, nb: 0 };
      cur.nb += 1;
      cur.total += effectiveAmount(d);
      map.set(nom, cur);
    }
    return [...map.values()].sort((a, b) => b.total - a.total).slice(0, 8);
  }, [demandes]);

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter((l) =>
      `${l.action} ${l.bon_commande_ref} ${l.details} ${l.ancienne_valeur} ${l.nouvelle_valeur} ${l.auteur_nom}`
        .toLowerCase()
        .includes(q),
    );
  }, [auditLogs, auditSearch]);

  return (
    <div className="flex flex-col gap-4">
      {/* Exports comptables */}
      <Card className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs">
        <div>
          <h2 className="font-serif text-sm font-bold text-ink">📊 Reporting Direction &amp; Exports Comptables</h2>
          <p className="text-[11px] text-gray-500">
            Total engagé sur le trimestre (3 derniers mois) :{' '}
            <strong className="font-mono text-ink">{formatTnd(monthlySeries.qTotal)}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn type="button" variant="orange" onClick={() => onExportCsv('month')} className="!min-h-[34px] text-xs font-bold">
            📥 Export CSV ({mois})
          </Btn>
          <Btn type="button" variant="ghost" onClick={() => onExportCsv('all')} className="!min-h-[34px] text-xs font-bold">
            📥 Export CSV Complet
          </Btn>
        </div>
      </Card>

      {/* Graphiques simples Mensuel + Services */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card className="flex flex-col gap-2.5 p-3.5 text-xs">
          <h3 className="font-serif text-sm font-bold text-ink">📅 Évolution mensuelle (6 derniers mois)</h3>
          <div className="flex items-end gap-2 pt-3" style={{ minHeight: 150 }}>
            {monthlySeries.items.map((item) => {
              const hPct = Math.max(6, Math.round((item.total / monthlySeries.max) * 100));
              const isSelected = item.month === mois;
              return (
                <div key={item.month} className="flex flex-1 flex-col items-center gap-1">
                  <span className="font-mono text-[10px] font-bold text-gray-600">
                    {item.total > 0 ? Math.round(item.total) : '0'}
                  </span>
                  <div className="flex h-28 w-full items-end rounded-t bg-gray-100/80 p-0.5">
                    <div
                      className={`w-full rounded-t transition-all ${isSelected ? 'bg-brand' : 'bg-indigo-600/80'}`}
                      style={{ height: `${item.total > 0 ? hPct : 4}%` }}
                    />
                  </div>
                  <span className={`text-[10px] font-semibold ${isSelected ? 'text-brand' : 'text-gray-500'}`}>
                    {item.month.slice(2)}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="flex flex-col gap-2.5 p-3.5 text-xs">
          <h3 className="font-serif text-sm font-bold text-ink">🏭 Dépenses par service (trimestre)</h3>
          {byService.list.length === 0 ? (
            <p className="text-xs text-gray-500">Aucune dépense engagée sur les 3 derniers mois.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {byService.list.map((s) => (
                <div key={s.service} className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-ink">{SERVICE_ACHAT_LABELS[s.service] ?? s.service}</span>
                    <span className="font-mono font-bold text-ink">{formatTnd(s.total)}</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                    <div
                      className="h-full rounded-full bg-blue-600"
                      style={{ width: `${Math.max(4, Math.round((s.total / byService.max) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Top fournisseurs */}
      {topFournisseurs.length > 0 && (
        <Card className="p-3.5 text-xs">
          <h3 className="mb-2 font-serif text-sm font-bold text-ink">🏆 Top fournisseurs</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {topFournisseurs.map((f, idx) => (
              <div key={f.nom} className="flex items-center justify-between rounded-lg border border-gray-200 bg-surface/50 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate font-bold text-ink">
                    {idx + 1}. {f.nom}
                  </div>
                  <div className="text-[10px] text-gray-500">{f.nb} achat(s)</div>
                </div>
                <span className="font-mono font-extrabold text-ink">{formatTnd(f.total)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Journal d'audit financier */}
      <Card className="flex flex-col gap-2.5 p-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-serif text-sm font-bold text-ink">🔒 Journal d&apos;audit financier</h3>
            <p className="text-[11px] text-gray-500">
              Traçabilité horodatée des approbations, refus, reports, modifications de quantités, BC et paiements.
            </p>
          </div>
          <Input
            type="search"
            value={auditSearch}
            onChange={(e) => setAuditSearch(e.target.value)}
            placeholder="Filtrer l'audit…"
            className="!min-h-[34px] w-56 text-xs"
          />
        </div>

        {filteredLogs.length === 0 ? (
          <Empty text="Aucune entrée d'audit financier enregistrée pour le moment." />
        ) : (
          <div className="max-h-96 overflow-y-auto divide-y divide-gray-100">
            {filteredLogs.map((l) => (
              <div key={l.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${ACTION_BADGE[l.action] ?? 'bg-gray-100 text-gray-800'}`}>
                      {ACTION_LABEL[l.action] ?? l.action}
                    </span>
                    {l.bon_commande_ref && (
                      <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                        {l.bon_commande_ref}
                      </span>
                    )}
                    <span className="font-semibold text-ink">{l.details}</span>
                  </div>
                  {(l.ancienne_valeur || l.nouvelle_valeur) && (
                    <div className="mt-0.5 text-[11px] text-gray-600">
                      {l.ancienne_valeur && <span className="line-through opacity-75">{l.ancienne_valeur}</span>}
                      {l.ancienne_valeur && l.nouvelle_valeur && ' → '}
                      {l.nouvelle_valeur && <strong className="text-ink">{l.nouvelle_valeur}</strong>}
                    </div>
                  )}
                </div>
                <div className="shrink-0 text-right text-[10px] text-gray-400">
                  <div className="font-semibold text-gray-600">{l.auteur_nom || 'Finance'}</div>
                  <div>{formatDateTime(l.created_at)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
