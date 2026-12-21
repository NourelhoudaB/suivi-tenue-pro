import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useNotifications } from '../lib/hooks';
import { todayDateStr, useTachesJour } from '../lib/planJour';
import { useReclamations } from '../lib/reclamations';
import { ROLE_LABELS, STATUT_JOUR_LABELS } from '../lib/constants';
import { Btn, Card, Empty, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { formatDateTime } from '../lib/format';
import type { AppRole, Notif } from '../lib/types';

const ICON: Record<string, string> = {
  etape: '➡️', assignation: '👤', stock: '📉', retard: '⏰',
  blocage: '🚨', auto_tache: '⚡', rapport: '📊', reclamation: '🔁',
  finition: '🏭', message: '💬', fournisseur: '📞',
};

const MSG_TARGETS: { v: 'all' | AppRole; label: string }[] = [
  { v: 'all', label: 'Toute l\'équipe' },
  { v: 'ordo', label: 'Ordo (Service Ordo)' },
  { v: 'admin', label: 'Administrateur (Direction)' },
  { v: 'responsable', label: 'Responsable' },
  { v: 'commercial', label: 'Commercial' },
  { v: 'graphiste', label: 'Graphiste' },
  { v: 'rd', label: 'R&D (Nouvelle Collection)' },
  { v: 'magasin', label: 'Magasin' },
  { v: 'responsable_stock', label: 'Responsable Stock' },
  { v: 'modeliste', label: 'Modéliste' },
  { v: 'traceur', label: 'Traceur' },
  { v: 'matelassage', label: 'Matelassage' },
  { v: 'coupe', label: 'Coupe' },
  { v: 'etiquetage', label: 'Étiquetage' },
  { v: 'responsable_impression', label: 'Responsable Impression' },
  { v: 'responsable_picage', label: 'Responsable Picage' },
  { v: 'responsable_broderie', label: 'Responsable Machine Broderie' },
  { v: 'responsable_rd_express', label: 'Responsable R&D / Chaîne Express' },
  { v: 'chef_chaine_1', label: 'Chef Chaîne 1' },
  { v: 'chef_chaine_2', label: 'Chef Chaîne 2' },
];

export default function Alertes() {
  const qc = useQueryClient();
  const toast = useToast();
  const { profile, hasAnyRole } = useAuth();
  const isOperationalManager = hasAnyRole(['ordo', 'responsable']);
  const canSeeSummary = hasAnyRole(['admin', 'ordo', 'responsable']);
  const canSendInternalMsg = Boolean(profile);
  const [msgTarget, setMsgTarget] = useState<'all' | AppRole>(profile?.role === 'admin' ? 'ordo' : 'ordo');
  const [msgText, setMsgText] = useState('');

  const sendInternalMsg = useMutation({
    mutationFn: async () => {
      if (!msgText.trim()) throw new Error('Écrivez un message');
      const { error } = await supabase.rpc('envoyer_message_interne', {
        p_target_role: msgTarget,
        p_message: msgText.trim(),
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      setMsgText('');
      qc.invalidateQueries({ queryKey: ['notifications'] });
      toast('Message interne envoyé ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const today = todayDateStr();
  const { data: todayTasks = [] } = useTachesJour(today);
  const { data: reclamations = [] } = useReclamations();
  const blockedToday = canSeeSummary ? todayTasks.filter((t) => t.statut === 'bloque' || t.statut === 'non_fait') : [];
  const openReclamations = isOperationalManager ? reclamations.filter((r) => r.statut === 'signalee') : [];

  const { data, isLoading } = useNotifications();
  const read = useMutation({
    mutationFn: async (ids: string[]) => { await supabase.from('notifications').update({ lu: true }).in('id', ids); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = data?.filter((n) => !n.lu) ?? [];
  const Item = ({ n }: { n: Notif }) => {
    const inner = (
      <div className={`flex gap-3 rounded border p-3 ${n.lu ? 'border-gray-200 bg-white' : 'border-brand bg-red-50'}`}>
        <span className="text-2xl" aria-hidden>{ICON[n.type] ?? '🔔'}</span>
        <div className="flex-1">
          <div className="font-semibold">{n.titre}</div>
          <div className="text-sm text-gray-700">{n.message}</div>
          <div className="text-xs text-gray-500">{formatDateTime(n.created_at)}</div>
        </div>
        {!n.lu && <span className="mt-1 h-3 w-3 rounded-full bg-brand" aria-label="Non lu" />}
      </div>
    );
    return n.lien
      ? <Link to={n.lien} onClick={() => !n.lu && read.mutate([n.id])}>{inner}</Link>
      : <button className="w-full text-left" onClick={() => !n.lu && read.mutate([n.id])}>{inner}</button>;
  };
  return (
    <div className="flex flex-col gap-3">
      <PageTitle right={unread.length > 0 && <Btn variant="ghost" onClick={() => read.mutate(unread.map((n) => n.id))}>Tout lire</Btn>}>
        Alertes &amp; Messages internes
      </PageTitle>

      {canSendInternalMsg && (
        <Card className="flex flex-col gap-2.5 border-2 border-amber-300 bg-amber-50/40 p-3">
          <div className="text-xs font-bold text-amber-950">💬 Envoyer un message interne</div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Select
              value={msgTarget}
              onChange={(e) => setMsgTarget(e.target.value as 'all' | AppRole)}
              className="!min-h-[40px] text-xs font-semibold sm:w-56"
              aria-label="Destinataire"
            >
              {MSG_TARGETS.map((t) => (
                <option key={t.v} value={t.v}>{t.label}</option>
              ))}
            </Select>
            <input
              type="text"
              value={msgText}
              onChange={(e) => setMsgText(e.target.value)}
              placeholder="Écrire un message interne (consigne, suivi, question…)"
              className="min-h-[40px] flex-1 rounded border border-gray-300 bg-white px-3 text-xs text-ink focus:border-brand focus:outline-none"
            />
            <Btn
              type="button"
              disabled={sendInternalMsg.isPending || !msgText.trim()}
              onClick={() => sendInternalMsg.mutate()}
              className="!min-h-[40px] px-4 text-xs"
            >
              {sendInternalMsg.isPending ? 'Envoi…' : 'Envoyer'}
            </Btn>
          </div>
        </Card>
      )}

      {openReclamations.length > 0 && (
        <div className="rounded border-2 border-brand bg-red-50 p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-sm font-bold text-brand">🔁 Réclamations sous-traitant à valider ({openReclamations.length})</span>
            <Link to="/reclamations" className="text-xs font-semibold text-brand underline">Ouvrir</Link>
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
        <div className="rounded border-2 border-brand bg-red-50 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-bold text-brand">🚨 Tâches bloquées / non faites aujourd'hui ({blockedToday.length})</span>
            <Link to={`/bilan?date=${today}`} className="text-xs font-semibold text-brand underline">Voir le bilan</Link>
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

      {isLoading ? <Spinner /> : !data?.length ? <Empty text="Aucune notification" /> : data.map((n) => <Item key={n.id} n={n} />)}
    </div>
  );
}
