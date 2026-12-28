import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { PRESSE_ROLES, ROLE_LABELS } from '../lib/constants';
import { formatDateTime } from '../lib/format';
import type { AppRole, CommandeAlerteChangement, PresseRole, TypeChangementAlerte } from '../lib/types';
import { Btn } from './ui';
import { downloadLogoFile, isPreviewableLogoFile } from './ImagePicker';
import { useToast } from './Toast';

export const TYPE_CHANGEMENT_LABELS: Record<TypeChangementAlerte, string> = {
  logo: 'Logo',
  conception: 'Conception',
  quantite: 'Quantité',
  couleur: 'Couleur',
  autre: 'Autres détails',
};

export function useAlertesChangementMap(commandeIds: string[]) {
  const uniqueIds = [...new Set(commandeIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: ['commande_alertes_changement', 'by_cmds', uniqueIds.join(',')],
    enabled: uniqueIds.length > 0,
    staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commande_alertes_changement')
        .select('*')
        .in('commande_id', uniqueIds)
        .order('created_at', { ascending: false });
      if (error) return {} as Record<string, CommandeAlerteChangement[]>;
      const map: Record<string, CommandeAlerteChangement[]> = {};
      for (const row of (data ?? []) as CommandeAlerteChangement[]) {
        map[row.commande_id] = [...(map[row.commande_id] ?? []), row];
      }
      return map;
    },
  });
}

export function useAlertesChangementCommande(commandeId: string | null | undefined) {
  return useQuery({
    queryKey: ['commande_alertes_changement', 'cmd', commandeId ?? ''],
    enabled: Boolean(commandeId),
    staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commande_alertes_changement')
        .select('*')
        .eq('commande_id', commandeId!)
        .order('created_at', { ascending: false });
      if (error) return [] as CommandeAlerteChangement[];
      return (data ?? []) as CommandeAlerteChangement[];
    },
  });
}

export function CommandeAlertesChangementBlock({
  commandeId,
  alertes: preloadedAlertes,
  compact = false,
}: {
  commandeId: string | null | undefined;
  alertes?: CommandeAlerteChangement[];
  compact?: boolean;
}) {
  const { profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [zoomImg, setZoomImg] = useState<string | null>(null);

  const shouldFetch = Boolean(commandeId) && preloadedAlertes === undefined;
  const { data: fetched = [] } = useAlertesChangementCommande(shouldFetch ? commandeId : null);
  const items = preloadedAlertes ?? fetched;

  const isRespImpression = hasAnyRole(['responsable_impression']);
  const userPresse: PresseRole | null =
    profile?.role && PRESSE_ROLES.includes(profile.role as PresseRole) ? (profile.role as PresseRole) : null;

  const confirmVu = useMutation({
    mutationFn: async (alerteId: string) => {
      const { error } = await supabase.rpc('confirmer_vu_alerte_changement', {
        p_alerte_id: alerteId,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commande_alertes_changement'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast('Confirmation « Vu » enregistrée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (!commandeId || items.length === 0) return null;

  return (
    <div className={`flex flex-col gap-2 rounded-xl border-2 border-amber-400 bg-amber-50/80 ${compact ? 'p-2.5' : 'p-3'}`}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-xs font-extrabold text-amber-950">
          ⚠ Alerte{items.length > 1 ? 's' : ''} de changement ({items.length})
        </span>
        <span className="text-[10px] font-semibold text-amber-800">
          Ne modifie pas automatiquement la commande
        </span>
      </div>

      <div className="flex flex-col gap-2">
        {items.map((a) => {
          const respVu = Boolean(a.vu_responsable_at);
          const presseTarget = a.presse_cible ?? userPresse;
          const presseVu = Boolean(a.vu_presse_at && (!a.presse_cible || a.vu_presse_role === a.presse_cible));

          const canRespConfirm = isRespImpression && !respVu;
          const canPresseConfirm =
            Boolean(userPresse) &&
            (!a.presse_cible || a.presse_cible === userPresse) &&
            !(a.vu_presse_at && a.vu_presse_role === userPresse);

          const auteurRoleLabel = ROLE_LABELS[a.auteur_role as AppRole] ?? a.auteur_role;

          return (
            <div key={a.id} className="flex flex-col gap-1.5 rounded-lg border border-amber-200 bg-white p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {(a.types_changement ?? []).map((t) => (
                    <span
                      key={t}
                      className="rounded bg-brand/10 px-2 py-0.5 text-[10px] font-extrabold text-brand"
                    >
                      {TYPE_CHANGEMENT_LABELS[t] ?? t}
                    </span>
                  ))}
                </div>
                <span className="text-[10px] font-semibold text-gray-500">
                  👤 {a.auteur_nom || 'Équipe'} ({auteurRoleLabel}) · {formatDateTime(a.created_at)}
                </span>
              </div>

              <p className="whitespace-pre-wrap text-xs font-medium text-ink">{a.message}</p>

              {a.image_url && (() => {
                const fileName = decodeURIComponent(a.image_url.split('/').pop()?.split('?')[0] || 'fichier');
                const ext = (fileName.includes('.') ? fileName.split('.').pop() ?? '' : '').toUpperCase() || 'FILE';
                const canPreview = isPreviewableLogoFile(fileName);
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    {canPreview ? (
                      <button
                        type="button"
                        onClick={() => setZoomImg(a.image_url)}
                        className="group inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-surface p-1 hover:border-brand"
                      >
                        <img
                          src={a.image_url}
                          alt="Pièce jointe alerte changement"
                          className="h-14 w-14 rounded object-cover"
                        />
                        <span className="pr-2 text-[11px] font-semibold text-gray-600 group-hover:text-brand">
                          🔍 Voir l&apos;image
                        </span>
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-surface px-2.5 py-1.5">
                        <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                          .{ext}
                        </span>
                        <span className="max-w-[180px] truncate text-[11px] font-semibold text-ink">{fileName}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void downloadLogoFile(a.image_url!, fileName)}
                      className="inline-flex min-h-[32px] items-center rounded-md bg-ink px-2.5 py-1 text-[11px] font-bold text-white hover:bg-gray-800"
                    >
                      ⬇ Télécharger (.{ext})
                    </button>
                  </div>
                );
              })()}

              {/* Statuts "Vu" séparés : Responsable Impression + Presse en charge */}
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-1.5">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span
                    className={`rounded-full px-2 py-0.5 font-bold ${
                      respVu ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {respVu
                      ? `✔ Vu Resp. Impression (${a.vu_responsable_nom || 'OK'} · ${formatDateTime(a.vu_responsable_at!)})`
                      : '⏳ Resp. Impression : non vu'}
                  </span>

                  {presseTarget ? (
                    <span
                      className={`rounded-full px-2 py-0.5 font-bold ${
                        presseVu ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {presseVu
                        ? `✔ Vu ${ROLE_LABELS[presseTarget]} (${formatDateTime(a.vu_presse_at!)})`
                        : `⏳ ${ROLE_LABELS[presseTarget]} : non vu`}
                    </span>
                  ) : (
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 font-semibold text-gray-600">
                      🖨 Presse : en attente d&apos;affectation
                    </span>
                  )}
                </div>

                {(canRespConfirm || canPresseConfirm) && (
                  <Btn
                    type="button"
                    variant="green"
                    disabled={confirmVu.isPending}
                    onClick={() => confirmVu.mutate(a.id)}
                    className="!min-h-[32px] px-3 text-xs font-bold"
                  >
                    {confirmVu.isPending ? '…' : '✔ Confirmer « Vu »'}
                  </Btn>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {zoomImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setZoomImg(null)}
        >
          <div className="relative max-h-[90vh] max-w-3xl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setZoomImg(null)}
              className="absolute -right-2 -top-2 flex h-8 w-8 items-center justify-center rounded-full bg-white text-sm font-bold text-ink shadow"
            >
              ✕
            </button>
            <img src={zoomImg} alt="Image alerte changement" className="max-h-[85vh] rounded-xl bg-white object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
