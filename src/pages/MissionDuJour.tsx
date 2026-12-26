import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatDate } from '../lib/format';
import { PageTitle } from '../components/ui';
import { MissionDuJourPanel, useActiveMissionsJour } from '../components/MissionDuJourBanner';
import { ReportOrdoPanel } from '../components/ReportOrdoPanel';
import { useToast } from '../components/Toast';

interface RdExpressMissionRow {
  id: string;
  reference: string;
  date_livraison: string | null;
  chaine_production: string | null;
  rd_express_priorite_active: boolean;
  rd_express_ordre: number | null;
  rd_express_recu_at: string | null;
  rd_express_finition: boolean;
  clients?: { nom: string } | null;
}

function useRdExpressCommandes(enabled: boolean) {
  return useQuery({
    queryKey: ['commandes', 'rd_express_priorites_ordo'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_livraison, chaine_production, rd_express_priorite_active, rd_express_ordre, rd_express_recu_at, rd_express_finition, clients(nom)')
        .in('chaine_production', ['rd', 'chaine_express'])
        .eq('rd_express_finition', false)
        .order('rd_express_priorite_active', { ascending: false })
        .order('rd_express_ordre', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true })
        .limit(60);
      if (error) return [];
      return (data ?? []) as unknown as RdExpressMissionRow[];
    },
  });
}

export default function MissionDuJour() {
  const { profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const isRdExpressAccount = profile?.role === 'responsable_rd_express' || profile?.role === 'rd';
  const canOrganizeExpress = hasAnyRole(['ordo', 'responsable']);
  const showExpressSection = isRdExpressAccount || canOrganizeExpress;

  const { data: expressRows = [] } = useRdExpressCommandes(showExpressSection);
  const { data: activeMissions = [] } = useActiveMissionsJour();
  const [showOtherExpress, setShowOtherExpress] = useState(false);

  const activePriorityList = useMemo(
    () =>
      expressRows
        .filter((c) => Boolean(c.rd_express_priorite_active))
        .sort((a, b) => (a.rd_express_ordre ?? 9999) - (b.rd_express_ordre ?? 9999)),
    [expressRows],
  );

  const nonPriorityList = useMemo(
    () => expressRows.filter((c) => !c.rd_express_priorite_active),
    [expressRows],
  );

  const toggleExpressPriority = useMutation({
    mutationFn: async (cmd: RdExpressMissionRow) => {
      const nextActive = !cmd.rd_express_priorite_active;
      const nextOrdre = nextActive ? activePriorityList.length + 1 : null;
      const { error } = await supabase
        .from('commandes')
        .update({
          rd_express_priorite_active: nextActive,
          rd_express_ordre: nextOrdre,
        })
        .eq('id', cmd.id);
      if (error) throw new Error(error.message);
      return nextActive;
    },
    onSuccess: (nextActive) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast(
        nextActive
          ? '🎯 Commande ajoutée aux priorités Chaîne Express ✔'
          : 'Commande retirée des priorités Chaîne Express',
        'ok',
      );
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const moveExpressPriority = useMutation({
    mutationFn: async ({ cmdId, dir }: { cmdId: string; dir: -1 | 1 }) => {
      const idx = activePriorityList.findIndex((c) => c.id === cmdId);
      const targetIdx = idx + dir;
      if (idx < 0 || targetIdx < 0 || targetIdx >= activePriorityList.length) return;
      const reordered = [...activePriorityList];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(targetIdx, 0, moved);
      for (let i = 0; i < reordered.length; i++) {
        const { error } = await supabase
          .from('commandes')
          .update({ rd_express_ordre: i + 1 })
          .eq('id', reordered[i].id);
        if (error) throw new Error(error.message);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      toast('Ordre des priorités Chaîne Express mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const shouldRenderExpress =
    canOrganizeExpress
      ? expressRows.length > 0
      : isRdExpressAccount && activePriorityList.length > 0;

  return (
    <div className="flex flex-col gap-5">
      <PageTitle
        right={
          <Link
            to="/"
            className="inline-flex min-h-[36px] items-center rounded-lg border border-gray-200 bg-white px-3 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
          >
            ← Accueil
          </Link>
        }
      >
        Mission du jour
      </PageTitle>

      <MissionDuJourPanel standalone />

      <ReportOrdoPanel
        entite="mission_jour"
        title="Reporter les missions du jour non terminées"
        items={activeMissions.map((m) => ({
          id: m.id,
          label: `${m.commande_ref || 'Mission'} · ${m.client_nom || ''}`.trim(),
          sub: m.objectif || undefined,
          date: m.date,
          statut: m.statut,
        }))}
        invalidateKeys={[['missions_jour']]}
      />

      {shouldRenderExpress && (
        <section className="rounded-xl border-2 border-purple-200 bg-purple-50/60 p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-sm font-extrabold text-ink">
                ⚡ Priorités Chaîne Express &amp; R&amp;D ({activePriorityList.length})
              </h2>
              {canOrganizeExpress && (
                <p className="text-[11px] text-purple-900">
                  Organisez et réorganisez l&apos;ordre (1, 2, 3…) des tâches prioritaires de la Chaîne Express.
                </p>
              )}
            </div>
            <Link to="/etape/rd-express" className="text-xs font-bold text-brand hover:underline">
              Ouvrir le poste →
            </Link>
          </div>

          {activePriorityList.length === 0 ? (
            <p className="rounded-lg border border-dashed border-purple-300 bg-white/80 px-3 py-2 text-xs text-gray-600">
              Aucune priorité active en Chaîne Express. Cliquez sur <strong>+ Priorité</strong> ci-dessous pour en ajouter.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {activePriorityList.map((c, idx) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-purple-200 bg-white px-2.5 py-2 text-xs"
                >
                  <Link to="/etape/rd-express" className="flex min-w-0 flex-1 items-center gap-2 hover:text-brand">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-black text-white ${
                        idx === 0 ? 'bg-brand' : idx === 1 ? 'bg-amber-500' : 'bg-ink'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="truncate font-bold text-ink">{c.clients?.nom || 'Client'}</span>
                    <span className="font-mono text-[11px] text-gray-500">{c.reference}</span>
                    {c.date_livraison && (
                      <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-gray-600">
                        Liv. {formatDate(c.date_livraison)}
                      </span>
                    )}
                  </Link>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="mr-1 text-[11px] font-semibold">
                      {c.rd_express_recu_at ? (
                        <span className="text-green-700">✔ Reçue</span>
                      ) : (
                        <span className="text-amber-800">À recevoir</span>
                      )}
                    </span>
                    {canOrganizeExpress && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0 || moveExpressPriority.isPending}
                          onClick={() => moveExpressPriority.mutate({ cmdId: c.id, dir: -1 })}
                          className="flex h-7 w-7 items-center justify-center rounded border border-gray-300 bg-white text-[11px] font-bold text-ink hover:border-ink disabled:opacity-30"
                          title="Monter la priorité"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          disabled={idx === activePriorityList.length - 1 || moveExpressPriority.isPending}
                          onClick={() => moveExpressPriority.mutate({ cmdId: c.id, dir: 1 })}
                          className="flex h-7 w-7 items-center justify-center rounded border border-gray-300 bg-white text-[11px] font-bold text-ink hover:border-ink disabled:opacity-30"
                          title="Descendre la priorité"
                        >
                          ▼
                        </button>
                        <button
                          type="button"
                          disabled={toggleExpressPriority.isPending}
                          onClick={() => toggleExpressPriority.mutate(c)}
                          className="min-h-[28px] rounded border border-red-200 bg-red-50 px-2 text-[11px] font-bold text-brand hover:bg-brand hover:text-white"
                          title="Retirer des priorités Chaîne Express"
                        >
                          ✕ Retirer
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {canOrganizeExpress && nonPriorityList.length > 0 && (
            <div className="mt-3 border-t border-purple-200 pt-2.5">
              <button
                type="button"
                onClick={() => setShowOtherExpress((v) => !v)}
                className="text-xs font-bold text-purple-900 hover:underline"
              >
                {showOtherExpress
                  ? `▴ Masquer les autres commandes Chaîne Express (${nonPriorityList.length})`
                  : `▾ Ajouter une commande Chaîne Express aux priorités (${nonPriorityList.length})`}
              </button>
              {showOtherExpress && (
                <div className="mt-2 flex flex-col gap-1.5">
                  {nonPriorityList.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-xs"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="truncate font-bold text-ink">{c.clients?.nom || 'Client'}</span>
                        <span className="font-mono text-[11px] text-gray-500">{c.reference}</span>
                        {c.date_livraison && (
                          <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-gray-600">
                            Liv. {formatDate(c.date_livraison)}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={toggleExpressPriority.isPending}
                        onClick={() => toggleExpressPriority.mutate(c)}
                        className="min-h-[28px] rounded border border-purple-400 bg-purple-600 px-2.5 text-[11px] font-bold text-white hover:bg-purple-700 disabled:opacity-40"
                      >
                        + Priorité
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
