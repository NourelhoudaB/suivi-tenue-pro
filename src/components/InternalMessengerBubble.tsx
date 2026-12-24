import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useNotifications } from '../lib/hooks';
import { useProfiles } from '../lib/queries';
import { ROLE_LABELS } from '../lib/constants';
import { formatDateTime } from '../lib/format';
import type { MessageDirect } from '../lib/types';
import { Select } from './ui';
import { useToast } from './Toast';

interface UnifiedMsg {
  id: string;
  isSent: boolean;
  authorName: string;
  content: string;
  createdAt: string;
  lu: boolean;
  source: 'direct' | 'legacy';
}

interface ConversationThread {
  key: string; // peer user id or 'legacy:<label>'
  peerId: string | null;
  peerName: string;
  peerRole: string;
  messages: UnifiedMsg[];
  unreadCount: number;
  lastAt: string;
  lastContent: string;
}

function parseLegacyPeerName(titre: string): { isSent: boolean; peerName: string; peerRole: string } {
  const isSent = titre.startsWith('➤');
  const cleaned = titre.replace(/^➤\s*À\s*/i, '').replace(/^💬\s*/, '').trim();
  const [namePart, rolePart] = cleaned.split('·').map((s) => s.trim());
  return {
    isSent,
    peerName: namePart || 'Message interne',
    peerRole: rolePart || '',
  };
}

export default function InternalMessengerBubble() {
  const { session, profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: notifs = [] } = useNotifications();
  const [open, setOpen] = useState(false);
  const [activeConvKey, setActiveConvKey] = useState<string | null>(null);
  const [showNewConv, setShowNewConv] = useState(false);
  const [newRecipientId, setNewRecipientId] = useState('');
  const [msgText, setMsgText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const uid = session?.user.id ?? '';
  const { data: profiles = [] } = useProfiles(Boolean(uid));

  const { data: directMessages = [] } = useQuery({
    queryKey: ['messages_directs', uid],
    enabled: Boolean(uid),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('messages_directs')
        .select('*')
        .or(`sender_id.eq.${uid},recipient_id.eq.${uid}`)
        .order('created_at', { ascending: true })
        .limit(400);
      if (error) return [] as MessageDirect[];
      return (data ?? []) as MessageDirect[];
    },
  });

  // Temps réel sur messages_directs
  useEffect(() => {
    if (!uid) return;
    const ch = supabase
      .channel(`messages-directs-${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages_directs' }, () => {
        qc.invalidateQueries({ queryKey: ['messages_directs', uid] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [uid, qc]);

  const recipients = useMemo(
    () =>
      profiles
        .filter((p) => p.actif && p.id !== uid)
        .sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [profiles, uid],
  );

  // Construire la liste des conversations (messages_directs + anciens messages de notifications conservés)
  const conversations = useMemo<ConversationThread[]>(() => {
    const map = new Map<string, ConversationThread>();
    const profileById = new Map(profiles.map((p) => [p.id, p]));
    const profileByName = new Map(profiles.map((p) => [p.full_name.trim().toLowerCase(), p]));

    // Signatures des messages déjà présents dans messages_directs pour éviter d'afficher un doublon venant de notifications
    const directSignatures = new Set<string>();

    for (const dm of directMessages) {
      const isSent = dm.sender_id === uid;
      const peerId = isSent ? dm.recipient_id : dm.sender_id;
      const peerProfile = profileById.get(peerId);
      const peerName = (isSent ? dm.recipient_nom : dm.sender_nom) || peerProfile?.full_name || 'Collègue';
      const peerRole = (isSent ? dm.recipient_role : dm.sender_role) || (peerProfile ? ROLE_LABELS[peerProfile.role] : '');
      const authorName = isSent ? (profile?.full_name || dm.sender_nom || 'Moi') : (dm.sender_nom || peerName);

      // Signature approximative (minute + contenu) pour dédupliquer la notif miroir
      directSignatures.add(`${dm.created_at.slice(0, 16)}|${dm.contenu.trim()}`);

      const msg: UnifiedMsg = {
        id: dm.id,
        isSent,
        authorName,
        content: dm.contenu,
        createdAt: dm.created_at,
        lu: isSent ? true : dm.lu,
        source: 'direct',
      };

      const existing = map.get(peerId);
      if (existing) {
        existing.messages.push(msg);
        if (!msg.lu && !msg.isSent) existing.unreadCount += 1;
        if (dm.created_at >= existing.lastAt) {
          existing.lastAt = dm.created_at;
          existing.lastContent = dm.contenu;
        }
      } else {
        map.set(peerId, {
          key: peerId,
          peerId,
          peerName,
          peerRole,
          messages: [msg],
          unreadCount: !msg.lu && !msg.isSent ? 1 : 0,
          lastAt: dm.created_at,
          lastContent: dm.contenu,
        });
      }
    }

    // Anciens messages conservés dans notifications (type = 'message')
    const legacyNotifs = notifs
      .filter((n) => n.type === 'message')
      .slice()
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    for (const n of legacyNotifs) {
      const sig = `${n.created_at.slice(0, 16)}|${n.message.trim()}`;
      if (directSignatures.has(sig)) continue;

      const parsed = parseLegacyPeerName(n.titre);
      const matchedProfile = profileByName.get(parsed.peerName.toLowerCase());
      const key = matchedProfile && matchedProfile.id !== uid ? matchedProfile.id : `legacy:${parsed.peerName.toLowerCase()}`;
      const peerId = matchedProfile && matchedProfile.id !== uid ? matchedProfile.id : null;
      const authorName = parsed.isSent ? (profile?.full_name || 'Moi') : parsed.peerName;

      const msg: UnifiedMsg = {
        id: n.id,
        isSent: parsed.isSent,
        authorName,
        content: n.message,
        createdAt: n.created_at,
        lu: parsed.isSent ? true : n.lu,
        source: 'legacy',
      };

      const existing = map.get(key);
      if (existing) {
        existing.messages.push(msg);
        if (!msg.lu && !msg.isSent) existing.unreadCount += 1;
        if (n.created_at >= existing.lastAt) {
          existing.lastAt = n.created_at;
          existing.lastContent = n.message;
        }
      } else {
        map.set(key, {
          key,
          peerId,
          peerName: matchedProfile?.full_name ?? parsed.peerName,
          peerRole: matchedProfile ? ROLE_LABELS[matchedProfile.role] : parsed.peerRole,
          messages: [msg],
          unreadCount: !msg.lu && !msg.isSent ? 1 : 0,
          lastAt: n.created_at,
          lastContent: n.message,
        });
      }
    }

    // Trier les messages du plus ancien au plus récent dans chaque conversation,
    // et trier les conversations de la plus récente en haut à la plus ancienne en bas
    const list = [...map.values()].map((c) => ({
      ...c,
      messages: [...c.messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    }));
    return list.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  }, [directMessages, notifs, profiles, uid, profile?.full_name]);

  const totalUnread = useMemo(
    () => conversations.reduce((s, c) => s + c.unreadCount, 0),
    [conversations],
  );

  // Conversation actuellement ouverte (existante ou nouvelle conversation vide avec un destinataire choisi)
  const activeConversation = useMemo<ConversationThread | null>(() => {
    if (!activeConvKey) return null;
    const found = conversations.find((c) => c.key === activeConvKey);
    if (found) return found;
    const peer = profiles.find((p) => p.id === activeConvKey);
    if (!peer) return null;
    return {
      key: peer.id,
      peerId: peer.id,
      peerName: peer.full_name,
      peerRole: ROLE_LABELS[peer.role],
      messages: [],
      unreadCount: 0,
      lastAt: '',
      lastContent: '',
    };
  }, [activeConvKey, conversations, profiles]);

  const markConvRead = useMutation({
    mutationFn: async (conv: ConversationThread) => {
      const directIds = conv.messages.filter((m) => m.source === 'direct' && !m.isSent && !m.lu).map((m) => m.id);
      const legacyIds = conv.messages.filter((m) => m.source === 'legacy' && !m.isSent && !m.lu).map((m) => m.id);
      if (directIds.length > 0) {
        await supabase
          .from('messages_directs')
          .update({ lu: true, lu_at: new Date().toISOString() })
          .in('id', directIds);
      }
      if (legacyIds.length > 0) {
        await supabase.from('notifications').update({ lu: true }).in('id', legacyIds);
      }
      // Marquer aussi les notifs miroir de cet expéditeur comme lues
      const mirrorIds = notifs
        .filter((n) => n.type === 'message' && !n.lu && n.titre.toLowerCase().includes(conv.peerName.toLowerCase()))
        .map((n) => n.id);
      if (mirrorIds.length > 0) {
        await supabase.from('notifications').update({ lu: true }).in('id', mirrorIds);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['messages_directs', uid] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  // Ouvrir directement sur le dernier message en bas + marquer comme lu
  useEffect(() => {
    if (!open || !activeConversation) return;
    const timer = setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }, 30);
    if (activeConversation.unreadCount > 0 && !markConvRead.isPending) {
      markConvRead.mutate(activeConversation);
    }
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeConversation?.key, activeConversation?.messages.length]);

  const sendDirectMsg = useMutation({
    mutationFn: async ({ targetId, text }: { targetId: string; text: string }) => {
      if (!targetId) throw new Error('Choisissez un destinataire');
      if (!text.trim()) throw new Error('Écrivez un message');
      const { error } = await supabase.rpc('envoyer_message_interne_personne', {
        p_target_user_id: targetId,
        p_message: text.trim(),
      });
      if (error) throw new Error(error.message);
      return targetId;
    },
    onSuccess: (targetId) => {
      setMsgText('');
      setActiveConvKey(targetId);
      setShowNewConv(false);
      qc.invalidateQueries({ queryKey: ['messages_directs', uid] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (!profile) return null;

  return (
    <div className="no-print fixed bottom-20 right-3 z-50 flex flex-col items-end gap-2 sm:bottom-24 sm:right-6">
      {open && (
        <div
          role="dialog"
          aria-label="Messagerie interne"
          className="flex h-[500px] max-h-[76dvh] w-[calc(100vw-1.5rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900"
        >
          {/* En-tête Messenger */}
          <div className="flex items-center justify-between gap-2 bg-ink px-3.5 py-3 text-white">
            <div className="flex min-w-0 items-center gap-2">
              {activeConversation ? (
                <button
                  type="button"
                  onClick={() => setActiveConvKey(null)}
                  aria-label="Retour aux conversations"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-sm font-bold text-white hover:bg-white/25"
                >
                  ←
                </button>
              ) : (
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-sm">
                  💬
                </span>
              )}
              <div className="min-w-0">
                <div className="truncate text-sm font-bold leading-tight">
                  {activeConversation ? activeConversation.peerName : 'Messages directs'}
                </div>
                <div className="truncate text-[10px] text-gray-300">
                  {activeConversation
                    ? activeConversation.peerRole || 'Conversation'
                    : totalUnread > 0
                      ? `${totalUnread} non lu${totalUnread > 1 ? 's' : ''}`
                      : `${conversations.length} conversation${conversations.length > 1 ? 's' : ''}`}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {!activeConversation && (
                <button
                  type="button"
                  onClick={() => setShowNewConv((v) => !v)}
                  className="rounded-lg bg-brand px-2.5 py-1 text-[11px] font-bold text-white hover:bg-brand-dark"
                >
                  {showNewConv ? 'Annuler' : '+ Nouveau'}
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

          {/* VUE 1 : Liste des conversations */}
          {!activeConversation ? (
            <div className="flex flex-1 flex-col overflow-hidden bg-[#F7F7F5] dark:bg-gray-950">
              {showNewConv && (
                <div className="flex flex-col gap-2 border-b border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
                  <label className="text-[11px] font-bold text-gray-600">Démarrer une conversation avec :</label>
                  <Select
                    value={newRecipientId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewRecipientId(val);
                      if (val) {
                        setActiveConvKey(val);
                        setShowNewConv(false);
                        setNewRecipientId('');
                      }
                    }}
                    className="!min-h-[40px] bg-surface text-xs font-semibold"
                    aria-label="Personne destinataire"
                  >
                    <option value="">— Choisir une personne —</option>
                    {recipients.map((u) => (
                      <option key={u.id} value={u.id}>
                        👤 {u.full_name} · {ROLE_LABELS[u.role]}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div className="flex flex-1 flex-col divide-y divide-gray-100 overflow-y-auto bg-white dark:divide-gray-800 dark:bg-gray-900">
                {conversations.length === 0 ? (
                  <div className="my-auto px-6 text-center text-xs text-gray-500">
                    Aucune conversation pour le moment. Cliquez sur <strong>+ Nouveau</strong> pour écrire à un collègue.
                  </div>
                ) : (
                  conversations.map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => setActiveConvKey(c.key)}
                      className={`flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-surface/80 dark:hover:bg-gray-800 ${
                        c.unreadCount > 0 ? 'bg-blue-50/50 dark:bg-blue-950/30' : ''
                      }`}
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink/10 text-sm font-extrabold text-ink dark:bg-white/10 dark:text-white">
                        {c.peerName.slice(0, 2).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`truncate text-xs ${c.unreadCount > 0 ? 'font-extrabold text-ink' : 'font-bold text-ink'} dark:text-gray-100`}>
                            {c.peerName}
                          </span>
                          <span className="shrink-0 text-[10px] text-gray-400">
                            {c.lastAt ? formatDateTime(c.lastAt) : ''}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p className={`truncate text-[11px] ${c.unreadCount > 0 ? 'font-semibold text-ink' : 'text-gray-500'} dark:text-gray-300`}>
                            {c.lastContent}
                          </p>
                          {c.unreadCount > 0 && (
                            <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-[10px] font-extrabold text-white">
                              {c.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : (
            /* VUE 2 : Fil Messenger de la conversation (dernier message en bas) */
            <>
              <div className="flex flex-1 flex-col gap-2 overflow-y-auto bg-[#F4F5F7] p-3 dark:bg-gray-950">
                {activeConversation.messages.length === 0 ? (
                  <div className="my-auto text-center text-xs text-gray-500">
                    Démarrez la discussion avec <strong>{activeConversation.peerName}</strong>.
                  </div>
                ) : (
                  activeConversation.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex max-w-[85%] flex-col gap-0.5 ${m.isSent ? 'self-end items-end' : 'self-start items-start'}`}
                    >
                      <span className="px-1 text-[10px] font-bold text-gray-500">
                        {m.authorName}
                      </span>
                      <div
                        className={`rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-sm ${
                          m.isSent
                            ? 'rounded-br-sm bg-brand text-white'
                            : 'rounded-bl-sm border border-gray-200 bg-white text-ink dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.content}</p>
                      </div>
                      <span className="px-1 text-[10px] text-gray-400">
                        {formatDateTime(m.createdAt)}
                      </span>
                    </div>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>

              {activeConversation.peerId ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (activeConversation.peerId && msgText.trim() && !sendDirectMsg.isPending) {
                      sendDirectMsg.mutate({ targetId: activeConversation.peerId, text: msgText });
                    }
                  }}
                  className="flex items-center gap-1.5 border-t border-gray-200 bg-white p-2.5 dark:border-gray-700 dark:bg-gray-900"
                >
                  <input
                    type="text"
                    value={msgText}
                    onChange={(e) => setMsgText(e.target.value)}
                    placeholder={`Écrire à ${activeConversation.peerName}…`}
                    className="min-h-[42px] flex-1 rounded-full border border-gray-300 bg-surface/60 px-3.5 text-xs text-ink focus:border-brand focus:bg-white focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
                  />
                  <button
                    type="submit"
                    disabled={sendDirectMsg.isPending || !msgText.trim()}
                    aria-label="Envoyer le message"
                    className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-white shadow-sm transition hover:bg-brand-dark disabled:opacity-45"
                  >
                    ➤
                  </button>
                </form>
              ) : (
                <div className="border-t border-gray-200 bg-surface px-3 py-2 text-center text-[11px] text-gray-500">
                  Archive d&apos;anciens messages (lecture seule).
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Bulle flottante Messenger */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Ouvrir les messages internes"
        title="Messages directs"
        className="relative flex h-14 w-14 items-center justify-center rounded-full bg-brand p-3 text-white shadow-lg ring-2 ring-white transition-transform hover:scale-105 hover:bg-brand-dark active:scale-95"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
        {totalUnread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-6 min-w-[24px] items-center justify-center rounded-full bg-ink px-1.5 text-[11px] font-extrabold text-white ring-2 ring-white">
            {totalUnread}
          </span>
        )}
      </button>
    </div>
  );
}
