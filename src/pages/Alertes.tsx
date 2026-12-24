import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useNotifications } from '../lib/hooks';
import { todayDateStr, useTachesJour } from '../lib/planJour';
import { useReclamations } from '../lib/reclamations';
import { ROLE_LABELS, STATUT_JOUR_LABELS } from '../lib/constants';
import { Btn, Card, Empty, PageTitle, Seg, Spinner } from '../components/ui';
import { formatDateTime } from '../lib/format';
import type { MissionJourReponse, Notif } from '../lib/types';
import { useToast } from '../components/Toast';

const ICON: Record<string, string> = {
  etape: '➡️', assignation: '👤', stock: '📉', retard: '⏰',
  blocage: '🚨', auto_tache: '⚡', rapport: '📊', reclamation: '🔁',
  finition: '🏭', fournisseur: '📞', priorite: '🎯',
};

const CAT_PROBLEME_LABELS: Record<string, string> = {
  manque_tissu: 'Manque tissu',
  manque_stock: 'Manque stock / pièce',
  probleme_fichier: 'Problème fichier / logo',
  capacite_machine: 'Capacité / machine',
  autre: 'Autre problème',
};

type AlertTab = 'blocages' | 'stock' | 'production' | 'toutes';

function classifyNotif(type: string): Exclude<AlertTab, 'toutes'> {
  if (type === 'blocage' || type === 'priorite') return 'blocages';
  if (type === 'stock' || type === 'fournisseur') return 'stock';
  return 'production';
}

export default function Alertes() {
  const qc = useQueryClient();
  const toast = useToast();
  const { session, hasAnyRole } = useAuth();
  const isOperationalManager = hasAnyRole(['ordo', 'responsable']);
  const canSeeSummary = hasAnyRole(['admin', 'ordo', 'responsable']);

  const [tab, setTab] = useState<AlertTab>('blocages');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const today = todayDateStr();
  const { data: todayTasks = [] } = useTachesJour(today);
  const { data: reclamations = [] } = useReclamations();
  const blockedToday = canSeeSummary ? todayTasks.filter((t) => t.statut === 'bloque' || t.statut === 'non_fait') : [];
  const openReclamations = isOperationalManager ? reclamations.filter((r) => r.statut === 'signalee') : [];

  // Refus / blocages NON signalés par les services sur les commandes prioritaires
  const { data: priorityBlocks = [] } = useQuery({
    queryKey: ['missions_jour_reponses', 'non_resolu'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('missions_jour_reponses')
        .select('*, missions_jour(id, date, commande_id, commande_ref, client_nom, priorite_rang, statut)')
        .eq('statut', 'non')
        .eq('resolu', false)
        .order('updated_at', { ascending: false })
        .limit(80);
      if (error) return [] as MissionJourReponse[];
      return ((data ?? []) as unknown as MissionJourReponse[]).sort(
        (a, b) => (a.missions_jour?.priorite_rang ?? 99) - (b.missions_jour?.priorite_rang ?? 99),
      );
    },
  });

  const resolvePriorityBlock = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('missions_jour_reponses')
        .update({
          resolu: true,
          resolu_by: session?.user.id ?? null,
          resolu_at: new Date().toISOString(),
        })
        .eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['missions_jour_reponses'] });
      toast('Blocage marqué comme résolu ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const { data, isLoading } = useNotifications();
  const read = useMutation({
    mutationFn: async (ids: string[]) => {
      if (!ids.length) return;
      await supabase.from('notifications').update({ lu: true }).in('id', ids);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  // Les messages internes (type === 'message') sont gérés dans la bulle Messagerie flottante
  const alertsOnly = useMemo(() => (data ?? []).filter((n) => n.type !== 'message'), [data]);

  const counts = useMemo(() => {
    const c = { blocages: 0, stock: 0, production: 0, toutes: 0 };
    for (const n of alertsOnly) {
      if (!n.lu) {
        c.toutes += 1;
        c[classifyNotif(n.type)] += 1;
      }
    }
    return c;
  }, [alertsOnly]);

  const visibleAlerts = useMemo(() => {
    return alertsOnly.filter((n) => {
      if (unreadOnly && n.lu) return false;
      if (tab === 'toutes') return true;
      return classifyNotif(n.type) === tab;
    });
  }, [alertsOnly, tab, unreadOnly]);

  const visibleUnreadIds = useMemo(
    () => visibleAlerts.filter((n) => !n.lu).map((n) => n.id),
    [visibleAlerts],
  );

  const Item = ({ n }: { n: Notif }) => {
    const inner = (
      <div
        className={`flex items-start gap-3 rounded-xl border p-3 transition-colors ${
          n.lu ? 'border-gray-200 bg-white' : 'border-brand/60 bg-red-50/70 shadow-sm'
        }`}
      >
        <span className="mt-0.5 text-xl" aria-hidden>{ICON[n.type] ?? '🔔'}</span>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-ink sm:text-sm">{n.titre}</div>
          <div className="mt-0.5 text-xs text-gray-700">{n.message}</div>
          <div className="mt-1 text-[11px] text-gray-400">{formatDateTime(n.created_at)}</div>
        </div>
        {!n.lu && <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-brand" aria-label="Non lu" />}
      </div>
    );
    return n.lien ? (
      <Link to={n.lien} onClick={() => !n.lu && read.mutate([n.id])}>{inner}</Link>
    ) : (
      <button type="button" className="w-full text-left" onClick={() => !n.lu && read.mutate([n.id])}>{inner}</button>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          visibleUnreadIds.length > 0 && (
            <Btn variant="ghost" onClick={() => read.mutate(visibleUnreadIds)} className="!min-h-[38px] text-xs">
              ✔ Tout lire ({visibleUnreadIds.length})
            </Btn>
          )
        }
      >
        Alertes &amp; Blocages
      </PageTitle>

      {/* 1. BLOC PRIORITAIRE CLAIR : Commandes prioritaires signalées NON par les services */}
      {priorityBlocks.length > 0 && (
        <Card className="flex flex-col gap-2.5 border-2 border-brand bg-red-50/60 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-sm text-white">🚨</span>
              <div>
                <h2 className="font-serif text-sm font-extrabold text-brand sm:text-base">
                  Commandes prioritaires bloquées ({priorityBlocks.length})
                </h2>
                <p className="text-[11px] text-red-900">
                  Un service a signalé que la commande ne peut pas passer tout de suite (manque ou problème).
                </p>
              </div>
            </div>
            <Link to="/suivi-commandes" className="text-xs font-bold text-brand underline">
              Voir les commandes →
            </Link>
          </div>

          <div className="flex flex-col gap-2">
            {priorityBlocks.map((b) => {
              const m = b.missions_jour;
              return (
                <div
                  key={b.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-red-200 bg-white p-3 text-xs shadow-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-extrabold text-white">
                        Priorité #{m?.priorite_rang ?? '?'}
                      </span>
                      <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        {m?.commande_ref || 'Commande'}
                      </span>
                      {m?.client_nom && <span className="font-bold text-ink">{m.client_nom}</span>}
                      <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-extrabold text-brand">
                        ✕ {ROLE_LABELS[b.service_role] ?? b.service_role}
                      </span>
                    </div>
                    <div className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
                      <strong>{CAT_PROBLEME_LABELS[b.categorie_probleme] || 'Problème'} :</strong>{' '}
                      {b.motif || 'Ne peut pas passer tout de suite'}
                    </div>
                    <div className="mt-1 text-[11px] text-gray-500">
                      👤 {b.auteur_nom || ROLE_LABELS[b.service_role]} · {formatDateTime(b.updated_at)}
                    </div>
                  </div>

                  {isOperationalManager && (
                    <Btn
                      type="button"
                      variant="green"
                      disabled={resolvePriorityBlock.isPending}
                      onClick={() => resolvePriorityBlock.mutate(b.id)}
                      className="!min-h-[36px] shrink-0 px-3 text-xs font-bold"
                    >
                      ✔ Marquer résolu
                    </Btn>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* 2. SYNTHÈSES OPÉRATIONNELLES (Réclamations & Tâches bloquées) */}
      {openReclamations.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-bold text-amber-950">🔁 Réclamations sous-traitant à valider ({openReclamations.length})</span>
            <Link to="/reclamations" className="text-xs font-bold text-brand underline">Ouvrir</Link>
          </div>
          <div className="flex flex-col gap-1">
            {openReclamations.map((r) => (
              <div key={r.id} className="rounded bg-white px-2.5 py-1.5 text-xs">
                <strong>#{r.numero}</strong> · {r.sous_traitants?.nom} {r.client ? `— ${r.client}` : ''}
              </div>
            ))}
          </div>
        </div>
      )}

      {blockedToday.length > 0 && (
        <div className="rounded-xl border border-red-300 bg-red-50/50 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-bold text-brand">⚠ Tâches bloquées / non faites aujourd&apos;hui ({blockedToday.length})</span>
            <Link to={`/bilan?date=${today}`} className="text-xs font-bold text-brand underline">Voir le bilan</Link>
          </div>
          <div className="flex flex-col gap-1.5">
            {blockedToday.map((t) => (
              <div key={t.id} className="rounded bg-white px-2.5 py-2 text-xs">
                <div className="font-semibold text-ink">
                  [{ROLE_LABELS[t.role_cible]}] {t.titre} — <span className="text-brand">{STATUT_JOUR_LABELS[t.statut]}</span>
                </div>
                {t.comptes_rendus?.[0] && (
                  <div className="text-gray-600">{t.comptes_rendus[0].probleme} {t.comptes_rendus[0].commentaire}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. ONGLETS ORGANISÉS PAR CATÉGORIE */}
      <div className="flex flex-col gap-2">
        <Seg
          value={tab}
          onChange={setTab}
          options={[
            { v: 'blocages', label: `🚨 Blocages${counts.blocages + priorityBlocks.length > 0 ? ` (${counts.blocages + priorityBlocks.length})` : ''}` },
            { v: 'stock', label: `📦 Stock${counts.stock > 0 ? ` (${counts.stock})` : ''}` },
            { v: 'production', label: `🏭 Production${counts.production > 0 ? ` (${counts.production})` : ''}` },
            { v: 'toutes', label: `🔔 Toutes${counts.toutes > 0 ? ` (${counts.toutes})` : ''}` },
          ]}
        />

        <div className="flex items-center justify-between px-1 text-xs">
          <span className="text-gray-500">
            {visibleAlerts.length} notification{visibleAlerts.length > 1 ? 's' : ''}
          </span>
          <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-gray-700">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
              className="h-4 w-4 accent-brand"
            />
            Non lues uniquement
          </label>
        </div>
      </div>

      {isLoading ? (
        <Spinner />
      ) : !visibleAlerts.length ? (
        <Empty text={unreadOnly ? 'Aucune alerte non lue dans cette catégorie ✔' : 'Aucune alerte dans cette catégorie.'} />
      ) : (
        <div className="flex flex-col gap-2">
          {visibleAlerts.map((n) => (
            <Item key={n.id} n={n} />
          ))}
        </div>
      )}
    </div>
  );
}
