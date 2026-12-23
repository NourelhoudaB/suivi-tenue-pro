import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useNotifications } from '../lib/hooks';
import { useProfiles } from '../lib/queries';
import { ROLE_LABELS } from '../lib/constants';
import { formatDateTime } from '../lib/format';
import { Select } from './ui';
import { useToast } from './Toast';

export default function InternalMessengerBubble() {
  const { session, profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: notifs = [] } = useNotifications();
  const { data: profiles = [] } = useProfiles();

  const [open, setOpen] = useState(false);
  const [targetUserId, setTargetUserId] = useState('');
  const [msgText, setMsgText] = useState('');

  const uid = session?.user.id ?? '';
  const recipients = useMemo(
    () =>
      profiles
        .filter((p) => p.actif && p.id !== uid)
        .sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [profiles, uid],
  );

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

  const sendDirectMsg = useMutation({
    mutationFn: async () => {
      if (!targetUserId) throw new Error('Choisissez une personne destinataire');
      if (!msgText.trim()) throw new Error('Écrivez un message');
      const { error } = await supabase.rpc('envoyer_message_interne_personne', {
        p_target_user_id: targetUserId,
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
    <div className="no-print fixed bottom-20 right-3 z-50 flex flex-col items-end gap-2 sm:bottom-22 sm:right-6">
      {open && (
        <div
          role="dialog"
          aria-label="Messagerie interne"
          className="flex h-[460px] max-h-[72dvh] w-[calc(100vw-1.5rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900"
        >
          {/* En-tête Messenger */}
          <div className="flex items-center justify-between gap-2 bg-ink px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-sm">
                💬
              </span>
              <div>
                <div className="text-sm font-bold leading-tight">Messages directs</div>
                <div className="text-[10px] text-gray-300">
                  {unreadMessages.length > 0
                    ? `${unreadMessages.length} non lu${unreadMessages.length > 1 ? 's' : ''}`
                    : 'Envoyer à une personne'}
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

          {/* Liste des messages (bulles reçues à gauche, envoyées à droite) */}
          <div className="flex flex-1 flex-col gap-2 overflow-y-auto bg-[#F7F7F5] p-3 dark:bg-gray-950">
            {messages.length === 0 ? (
              <div className="my-auto text-center text-xs text-gray-500">
                Aucun message direct pour le moment.
              </div>
            ) : (
              messages.map((m) => {
                const isSent = m.titre.startsWith('➤');
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => !m.lu && markRead.mutate([m.id])}
                    className={`flex max-w-[90%] flex-col gap-0.5 rounded-2xl border px-3 py-2 text-left transition-colors ${
                      isSent
                        ? 'self-end rounded-tr-sm border-brand/30 bg-red-50 text-ink dark:border-red-900 dark:bg-red-950/60 dark:text-gray-100'
                        : m.lu
                          ? 'self-start rounded-tl-sm border-gray-200 bg-white text-ink dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100'
                          : 'self-start rounded-tl-sm border-blue-300 bg-blue-50 text-ink shadow-sm dark:border-blue-700 dark:bg-blue-950/70 dark:text-gray-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] font-bold text-brand">{m.titre}</span>
                      {!m.lu && !isSent && <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-label="Non lu" />}
                    </div>
                    <p className="whitespace-pre-wrap text-xs leading-snug text-gray-800 dark:text-gray-200">{m.message}</p>
                    <span className="mt-0.5 self-end text-[10px] text-gray-400">
                      {formatDateTime(m.created_at)}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Zone d'envoi à une personne précise */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (targetUserId && msgText.trim() && !sendDirectMsg.isPending) sendDirectMsg.mutate();
            }}
            className="flex flex-col gap-2 border-t border-gray-200 bg-white p-2.5 dark:border-gray-700 dark:bg-gray-900"
          >
            <Select
              value={targetUserId}
              onChange={(e) => setTargetUserId(e.target.value)}
              className="!min-h-[36px] bg-surface text-xs font-semibold"
              aria-label="Personne destinataire"
            >
              <option value="">— Choisir une personne —</option>
              {recipients.map((u) => (
                <option key={u.id} value={u.id}>
                  👤 {u.full_name} · {ROLE_LABELS[u.role]}
                </option>
              ))}
            </Select>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                placeholder="Écrire un message…"
                className="min-h-[38px] flex-1 rounded-full border border-gray-300 bg-surface/60 px-3.5 text-xs text-ink focus:border-brand focus:bg-white focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
              />
              <button
                type="submit"
                disabled={sendDirectMsg.isPending || !targetUserId || !msgText.trim()}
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
        title="Messages directs"
        className="relative flex h-13 w-13 items-center justify-center rounded-full bg-brand p-3 text-white shadow-lg ring-2 ring-white transition-transform hover:scale-105 hover:bg-brand-dark active:scale-95 sm:h-14 sm:w-14"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
