import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useNotifications } from '../lib/hooks';
import { formatDateTime } from '../lib/format';
import type { AppRole } from '../lib/types';
import { Select } from './ui';
import { useToast } from './Toast';

const MSG_TARGETS: { v: 'all' | AppRole; label: string }[] = [
  { v: 'all', label: "Toute l'équipe" },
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

export default function InternalMessengerBubble() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: notifs = [] } = useNotifications();

  const [open, setOpen] = useState(false);
  const [msgTarget, setMsgTarget] = useState<'all' | AppRole>('ordo');
  const [msgText, setMsgText] = useState('');

  const messages = useMemo(
    () => notifs.filter((n) => n.type === 'message'),
    [notifs],
  );
  const unreadMessages = useMemo(
    () => messages.filter((n) => !n.lu),
    [messages],
  );

  const markRead = useMutation({
    mutationFn: async (ids: string[]) => {
      if (!ids.length) return;
      await supabase.from('notifications').update({ lu: true }).in('id', ids);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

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
      toast('Message envoyé ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (!profile) return null;

  return (
    <div className="no-print fixed bottom-20 right-4 z-50 flex flex-col items-end gap-2 sm:bottom-22 sm:right-6">
      {open && (
        <div
          role="dialog"
          aria-label="Messagerie interne"
          className="flex h-[460px] max-h-[72vh] w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl"
        >
          {/* En-tête Messenger */}
          <div className="flex items-center justify-between gap-2 bg-ink px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-sm">
                💬
              </span>
              <div>
                <div className="text-sm font-bold leading-tight">Messages internes</div>
                <div className="text-[10px] text-gray-300">
                  {unreadMessages.length > 0
                    ? `${unreadMessages.length} non lu${unreadMessages.length > 1 ? 's' : ''}`
                    : 'Équipe Tenue Pro'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {unreadMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => markRead.mutate(unreadMessages.map((m) => m.id))}
                  className="rounded-md bg-white/15 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/25"
                >
                  Tout lire
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Fermer la messagerie"
                className="flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold text-white/80 hover:bg-white/15 hover:text-white"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Liste des messages (bulles) */}
          <div className="flex flex-1 flex-col gap-2 overflow-y-auto bg-[#F7F7F5] p-3">
            {messages.length === 0 ? (
              <div className="my-auto text-center text-xs text-gray-500">
                Aucun message interne pour le moment.
              </div>
            ) : (
              messages.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => !m.lu && markRead.mutate([m.id])}
                  className={`flex flex-col gap-0.5 rounded-2xl rounded-tl-sm border px-3 py-2 text-left transition-colors ${
                    m.lu
                      ? 'border-gray-200 bg-white text-ink'
                      : 'border-blue-300 bg-blue-50 text-ink shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-bold text-brand">{m.titre}</span>
                    {!m.lu && <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-label="Non lu" />}
                  </div>
                  <p className="whitespace-pre-wrap text-xs leading-snug text-gray-800">{m.message}</p>
                  <span className="mt-0.5 self-end text-[10px] text-gray-400">
                    {formatDateTime(m.created_at)}
                  </span>
                </button>
              ))
            )}
          </div>

          {/* Zone d'envoi */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (msgText.trim() && !sendInternalMsg.isPending) sendInternalMsg.mutate();
            }}
            className="flex flex-col gap-2 border-t border-gray-200 bg-white p-2.5"
          >
            <Select
              value={msgTarget}
              onChange={(e) => setMsgTarget(e.target.value as 'all' | AppRole)}
              className="!min-h-[34px] bg-surface text-xs font-semibold"
              aria-label="Destinataire du message"
            >
              {MSG_TARGETS.map((t) => (
                <option key={t.v} value={t.v}>
                  À : {t.label}
                </option>
              ))}
            </Select>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                placeholder="Écrire un message…"
                className="min-h-[38px] flex-1 rounded-full border border-gray-300 bg-surface/60 px-3.5 text-xs text-ink focus:border-brand focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendInternalMsg.isPending || !msgText.trim()}
                aria-label="Envoyer le message"
                className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-white shadow-sm transition hover:bg-brand-dark disabled:opacity-45"
              >
                ➤
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bulle flottante Messenger */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Ouvrir les messages internes"
        title="Messages internes"
        className="relative flex h-14 w-14 items-center justify-center rounded-full bg-brand text-white shadow-lg ring-2 ring-white transition-transform hover:scale-105 hover:bg-brand-dark active:scale-95"
      >
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
        {unreadMessages.length > 0 && (
          <span className="absolute -right-1 -top-1 flex h-6 min-w-[24px] items-center justify-center rounded-full bg-ink px-1.5 text-[11px] font-extrabold text-white ring-2 ring-white">
            {unreadMessages.length}
          </span>
        )}
      </button>
    </div>
  );
}
