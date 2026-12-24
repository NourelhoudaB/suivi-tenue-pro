import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useProfiles } from '../lib/queries';
import { ROLE_LABELS } from '../lib/constants';
import { formatDateTime } from '../lib/format';
import type { CommandeEchange, UserRoleRow } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

export default function EchangesCommandes() {
  const { session, profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const uid = session?.user.id ?? '';
  const isOrdoOrManager = hasAnyRole(['ordo', 'responsable']);
  const isReadOnlyAdmin = profile?.role === 'admin' && !isOrdoOrManager;

  const [selectedCmdId, setSelectedCmdId] = useState<string>(() => searchParams.get('commande') ?? '');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'commercial' | 'graphiste' | 'notes'>('all');
  const [showNew, setShowNew] = useState(false);

  // Formulaire nouveau message / note
  const [newCmdId, setNewCmdId] = useState('');
  const [newRecipientId, setNewRecipientId] = useState('');
  const [newText, setNewText] = useState('');
  const [newIsNote, setNewIsNote] = useState(false);

  // Réponse rapide dans le fil actif
  const [replyText, setReplyText] = useState('');
  const [replyRecipientId, setReplyRecipientId] = useState('');
  const [replyIsNote, setReplyIsNote] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const { data: profiles = [] } = useProfiles();
  const { data: allUserRoles = [] } = useQuery({
    queryKey: ['user_roles', 'all'],
    queryFn: async () => {
      const { data, error } = await supabase.from('user_roles').select('user_id, role');
      if (error) return [] as UserRoleRow[];
      return (data ?? []) as UserRoleRow[];
    },
  });

  const { data: commandes = [] } = useQuery({
    queryKey: ['commandes', 'echanges_picker'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, commercial_nom, clients(nom)')
        .order('created_at', { ascending: false })
        .limit(150);
      if (error) return [] as { id: string; reference: string; commercial_nom?: string | null; clients?: { nom: string } | null }[];
      return (data ?? []) as unknown as {
        id: string;
        reference: string;
        commercial_nom?: string | null;
        clients?: { nom: string } | null;
      }[];
    },
  });

  const { data: echanges = [], isLoading } = useQuery({
    queryKey: ['commande_echanges'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commande_echanges')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data ?? []) as CommandeEchange[];
    },
  });

  const activeUsers = useMemo(() => profiles.filter((p) => p.actif), [profiles]);

  const userHasRole = (userId: string, primaryRole: string, target: string) =>
    primaryRole === target || allUserRoles.some((ur) => ur.user_id === userId && ur.role === target);

  const commercialUsers = useMemo(
    () => activeUsers.filter((u) => userHasRole(u.id, u.role, 'commercial')),
    [activeUsers, allUserRoles],
  );
  const graphisteUsers = useMemo(
    () => activeUsers.filter((u) => userHasRole(u.id, u.role, 'graphiste')),
    [activeUsers, allUserRoles],
  );
  const managerOrdoUsers = useMemo(
    () => activeUsers.filter((u) => userHasRole(u.id, u.role, 'ordo') || userHasRole(u.id, u.role, 'responsable')),
    [activeUsers, allUserRoles],
  );

  // Synchroniser ?commande=... dans l'URL
  useEffect(() => {
    const param = searchParams.get('commande');
    if (param && param !== selectedCmdId) setSelectedCmdId(param);
  }, [searchParams, selectedCmdId]);

  // Regrouper les échanges par commande
  const threads = useMemo(() => {
    const map = new Map<string, {
      commandeId: string;
      commandeRef: string;
      clientNom: string;
      items: CommandeEchange[];
      unread: number;
      lastAt: string;
      lastMsg: string;
      hasNotes: boolean;
      rolesInvolved: Set<string>;
    }>();

    for (const e of echanges) {
      const cur = map.get(e.commande_id);
      const isUnreadForMe = !e.lu && e.created_by !== uid && (e.destinataire_id === uid || isOrdoOrManager);
      if (cur) {
        cur.items.push(e);
        if (isUnreadForMe) cur.unread += 1;
        if (e.is_note) cur.hasNotes = true;
        if (e.destinataire_role) cur.rolesInvolved.add(e.destinataire_role);
        if (e.auteur_role) cur.rolesInvolved.add(e.auteur_role);
      } else {
        const roles = new Set<string>();
        if (e.destinataire_role) roles.add(e.destinataire_role);
        if (e.auteur_role) roles.add(e.auteur_role);
        map.set(e.commande_id, {
          commandeId: e.commande_id,
          commandeRef: e.commande_ref || 'Commande',
          clientNom: e.client_nom || '',
          items: [e],
          unread: isUnreadForMe ? 1 : 0,
          lastAt: e.created_at,
          lastMsg: e.message,
          hasNotes: e.is_note,
          rolesInvolved: roles,
        });
      }
    }

    const q = search.trim().toLowerCase();
    return [...map.values()]
      .filter((th) => {
        if (roleFilter === 'notes' && !th.hasNotes) return false;
        if (roleFilter === 'commercial' && !th.rolesInvolved.has('commercial')) return false;
        if (roleFilter === 'graphiste' && !th.rolesInvolved.has('graphiste')) return false;
        if (!q) return true;
        const hay = `${th.commandeRef} ${th.clientNom} ${th.items.map((x) => `${x.message} ${x.auteur_nom} ${x.destinataire_nom}`).join(' ')}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  }, [echanges, uid, isOrdoOrManager, search, roleFilter]);

  const activeThread = useMemo(
    () => threads.find((t) => t.commandeId === selectedCmdId) ?? null,
    [threads, selectedCmdId],
  );

  const markRead = useMutation({
    mutationFn: async (ids: string[]) => {
      if (!ids.length) return;
      await supabase.from('commande_echanges').update({ lu: true }).in('id', ids);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commande_echanges'] }),
  });

  // Ouvrir directement en bas sur le dernier message
  useEffect(() => {
    if (!activeThread) return;
    const timer = setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }, 30);
    return () => clearTimeout(timer);
  }, [activeThread?.commandeId, activeThread?.items.length]);

  // Marquer automatiquement comme lu à l'ouverture d'un fil + pré-sélectionner l'interlocuteur pour la réponse
  useEffect(() => {
    if (!activeThread || isReadOnlyAdmin) return;
    const toMark = activeThread.items
      .filter((m) => !m.lu && m.created_by !== uid && (m.destinataire_id === uid || isOrdoOrManager))
      .map((m) => m.id);
    if (toMark.length > 0) {
      markRead.mutate(toMark);
    }
    if (isOrdoOrManager) {
      const other = activeThread.items.find(
        (m) => (m.created_by && m.created_by !== uid) || (m.destinataire_id && m.destinataire_id !== uid),
      );
      const suggested = other
        ? (other.created_by && other.created_by !== uid ? other.created_by : other.destinataire_id ?? '')
        : '';
      if (suggested) setReplyRecipientId(suggested);
    } else {
      setReplyRecipientId('role:ordo');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThread?.commandeId, activeThread?.items.length]);

  const sendMessage = useMutation({
    mutationFn: async ({
      cmdId,
      recipientVal,
      text,
      asNote,
    }: {
      cmdId: string;
      recipientVal: string;
      text: string;
      asNote: boolean;
    }) => {
      const clean = text.trim();
      if (!cmdId) throw new Error('Sélectionnez une commande');
      if (!clean) throw new Error('Écrivez un message ou une note');

      const cmd = commandes.find((c) => c.id === cmdId);
      const existingThread = threads.find((t) => t.commandeId === cmdId);
      const cmdRef = cmd?.reference || existingThread?.commandeRef || '';
      const clientNom = cmd?.clients?.nom || existingThread?.clientNom || '';

      let destId: string | null = null;
      let destNom = '';
      let destRole = '';

      if (recipientVal === 'role:commercial') {
        destRole = 'commercial';
        destNom = 'Tous les Commerciaux';
      } else if (recipientVal === 'role:graphiste') {
        destRole = 'graphiste';
        destNom = 'Tous les Graphistes';
      } else if (recipientVal === 'role:ordo') {
        destRole = 'ordo';
        destNom = 'Ordo / Manager';
      } else if (recipientVal) {
        const u = activeUsers.find((p) => p.id === recipientVal);
        if (u) {
          destId = u.id;
          destNom = u.full_name;
          destRole = u.role;
        }
      } else if (!isOrdoOrManager) {
        destRole = 'ordo';
        destNom = 'Ordo / Manager';
      } else {
        throw new Error('Sélectionnez un Commercial ou un Graphiste destinataire');
      }

      const { error } = await supabase.from('commande_echanges').insert({
        commande_id: cmdId,
        commande_ref: cmdRef,
        client_nom: clientNom,
        destinataire_id: destId,
        destinataire_nom: destNom,
        destinataire_role: destRole,
        message: clean,
        is_note: asNote,
        auteur_nom: profile?.full_name ?? '',
        auteur_role: profile?.role ?? '',
      });
      if (error) throw new Error(error.message);

      // Si coché comme Note officielle, l'enregistrer aussi dans commande_notes pour visibilité sur toute la commande
      if (asNote) {
        await supabase.from('commande_notes').insert({
          commande_id: cmdId,
          tache_id: null,
          contenu: `[Pour ${destNom}] ${clean}`,
          auteur_nom: profile?.full_name ?? '',
          auteur_role: profile ? ROLE_LABELS[profile.role] : '',
        });
      }
      return cmdId;
    },
    onSuccess: (cmdId) => {
      qc.invalidateQueries({ queryKey: ['commande_echanges'] });
      qc.invalidateQueries({ queryKey: ['commande_notes'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setNewText('');
      setReplyText('');
      setNewIsNote(false);
      setReplyIsNote(false);
      setShowNew(false);
      setSelectedCmdId(cmdId);
      setSearchParams({ commande: cmdId }, { replace: true });
      toast('Message envoyé ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteMsg = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('commande_echanges').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commande_echanges'] });
      toast('Message supprimé', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const renderRecipientOptions = () => {
    if (isOrdoOrManager) {
      return (
        <>
          <option value="">— Choisir un Commercial ou Graphiste —</option>
          {commercialUsers.length > 0 && (
            <optgroup label="Commerciaux">
              {commercialUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  👤 {u.full_name} (Commercial)
                </option>
              ))}
              <option value="role:commercial">👥 Tous les Commerciaux</option>
            </optgroup>
          )}
          {graphisteUsers.length > 0 && (
            <optgroup label="Graphistes">
              {graphisteUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  🎨 {u.full_name} (Graphiste)
                </option>
              ))}
              <option value="role:graphiste">👥 Tous les Graphistes</option>
            </optgroup>
          )}
        </>
      );
    }
    return (
      <>
        <option value="role:ordo">👥 Ordo &amp; Manager</option>
        {managerOrdoUsers.map((u) => (
          <option key={u.id} value={u.id}>
            👤 {u.full_name} ({ROLE_LABELS[u.role]})
          </option>
        ))}
      </>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          !isReadOnlyAdmin ? (
            <Btn
              type="button"
              variant={showNew ? 'ghost' : 'primary'}
              onClick={() => {
                setNewCmdId(selectedCmdId || '');
                setShowNew((v) => !v);
              }}
              className="!min-h-[38px] text-xs"
            >
              {showNew ? 'Fermer' : '+ Nouveau message / note'}
            </Btn>
          ) : undefined
        }
      >
        Échanges Commandes (Commercial &amp; Graphiste)
      </PageTitle>

      {/* Formulaire Nouveau message / note sur une commande */}
      {showNew && !isReadOnlyAdmin && (
        <Card className="flex flex-col gap-3 border-2 border-brand p-4 text-xs">
          <div className="font-serif text-sm font-bold text-ink">
            💬 Envoyer un message ou une note sur une commande
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-gray-700">Commande *</label>
              <Select
                value={newCmdId}
                onChange={(e) => setNewCmdId(e.target.value)}
                className="!min-h-[40px] w-full text-xs"
              >
                <option value="">— Choisir une commande —</option>
                {commandes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.reference}
                    {c.clients?.nom ? ` · ${c.clients.nom}` : ''}
                    {c.commercial_nom ? ` (${c.commercial_nom})` : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-gray-700">
                Destinataire {isOrdoOrManager ? '(Commercial / Graphiste) *' : '(Ordo / Manager)'}
              </label>
              <Select
                value={newRecipientId}
                onChange={(e) => setNewRecipientId(e.target.value)}
                className="!min-h-[40px] w-full text-xs"
              >
                {renderRecipientOptions()}
              </Select>
            </div>
          </div>

          <textarea
            rows={3}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            placeholder="Écrire votre message ou note concernant cette commande (précision client, logo, fichier manquant, délai…)"
            className="w-full rounded-lg border border-gray-300 p-2.5 text-sm text-ink focus:border-brand focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-amber-950">
              <input
                type="checkbox"
                className="h-4 w-4 accent-amber-600"
                checked={newIsNote}
                onChange={(e) => setNewIsNote(e.target.checked)}
              />
              📝 Envoyer comme Note officielle sur la commande
            </label>
            <div className="flex gap-2">
              <Btn type="button" variant="ghost" onClick={() => setShowNew(false)} className="!min-h-[36px] text-xs">
                Annuler
              </Btn>
              <Btn
                type="button"
                disabled={sendMessage.isPending}
                onClick={() =>
                  sendMessage.mutate({
                    cmdId: newCmdId,
                    recipientVal: newRecipientId,
                    text: newText,
                    asNote: newIsNote,
                  })
                }
                className="!min-h-[36px] px-4 text-xs font-bold"
              >
                {sendMessage.isPending ? 'Envoi…' : '➤ Envoyer'}
              </Btn>
            </div>
          </div>
        </Card>
      )}

      {/* Filtres & recherche */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          type="search"
          placeholder="Rechercher par N° commande, client, personne, message…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!min-h-[40px] flex-1 text-xs"
        />
        <div className="flex flex-wrap gap-1.5">
          {([
            ['all', 'Tous'],
            ['commercial', 'Commercial'],
            ['graphiste', 'Graphiste'],
            ['notes', '📝 Notes'],
          ] as const).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              onClick={() => setRoleFilter(v)}
              className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold ${
                roleFilter === v ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Spinner />
      ) : threads.length === 0 ? (
        <Empty text="Aucun échange sur une commande pour le moment. Cliquez sur « + Nouveau message / note » pour démarrer." />
      ) : (
        <div className="grid gap-4 md:grid-cols-12">
          {/* Liste des commandes */}
          <div className="flex flex-col gap-2 md:col-span-5">
            {threads.map((th) => {
              const selected = th.commandeId === selectedCmdId;
              return (
                <button
                  key={th.commandeId}
                  type="button"
                  onClick={() => {
                    setSelectedCmdId(th.commandeId);
                    setSearchParams({ commande: th.commandeId }, { replace: true });
                  }}
                  className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? 'border-2 border-brand bg-red-50/40 shadow-sm'
                      : 'border-gray-200 bg-white hover:border-gray-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                        {th.commandeRef}
                      </span>
                      {th.hasNotes && <span title="Contient des notes">📝</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {th.unread > 0 && (
                        <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-extrabold text-white">
                          {th.unread} nouveau{th.unread > 1 ? 'x' : ''}
                        </span>
                      )}
                      <span className="text-[10px] text-gray-400">{th.items.length}</span>
                    </div>
                  </div>
                  {th.clientNom && <div className="truncate text-xs font-bold text-ink">{th.clientNom}</div>}
                  <p className="line-clamp-2 text-xs text-gray-600">{th.lastMsg}</p>
                  <span className="text-[10px] text-gray-400">{formatDateTime(th.lastAt)}</span>
                </button>
              );
            })}
          </div>

          {/* Fil de discussion de la commande sélectionnée */}
          <div className="md:col-span-7">
            {!activeThread ? (
              <Card className="flex min-h-[260px] items-center justify-center p-6 text-center text-xs text-gray-500">
                Sélectionnez une commande à gauche pour afficher les échanges et notes.
              </Card>
            ) : (
              <Card className="flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-ink px-2 py-0.5 font-mono text-xs font-bold text-white">
                        {activeThread.commandeRef}
                      </span>
                      <span className="font-serif text-base font-bold text-ink">
                        {activeThread.clientNom || 'Commande'}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-gray-500">
                      {activeThread.items.length} message(s) / note(s)
                    </div>
                  </div>
                </div>

                <div className="flex max-h-[440px] flex-col gap-2.5 overflow-y-auto rounded-xl bg-[#F4F5F7] p-3">
                  {[...activeThread.items]
                    .sort((a, b) => a.created_at.localeCompare(b.created_at))
                    .map((m) => {
                      const isMine = m.created_by === uid;
                      return (
                        <div
                          key={m.id}
                          className={`flex max-w-[86%] flex-col gap-0.5 ${isMine ? 'self-end items-end' : 'self-start items-start'}`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5 px-1 text-[10px] text-gray-500">
                            {m.is_note && (
                              <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[9px] font-extrabold text-white">
                                📝 NOTE
                              </span>
                            )}
                            <span className="font-bold text-ink">{m.auteur_nom || 'Utilisateur'}</span>
                            {m.auteur_role && (
                              <span>· {ROLE_LABELS[m.auteur_role as keyof typeof ROLE_LABELS] ?? m.auteur_role}</span>
                            )}
                            {m.destinataire_nom && (
                              <span className="font-semibold text-brand">→ {m.destinataire_nom}</span>
                            )}
                          </div>
                          <div
                            className={`rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-sm ${
                              m.is_note
                                ? 'border border-amber-300 bg-amber-50 text-amber-950'
                                : isMine
                                  ? 'rounded-br-sm bg-brand text-white'
                                  : 'rounded-bl-sm border border-gray-200 bg-white text-ink'
                            }`}
                          >
                            <p className="whitespace-pre-wrap break-words">{m.message}</p>
                          </div>
                          <div className="flex items-center gap-1.5 px-1 text-[10px] text-gray-400">
                            <span>{formatDateTime(m.created_at)}</span>
                            {(isOrdoOrManager || isMine) && !isReadOnlyAdmin && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (confirm('Supprimer ce message ?')) deleteMsg.mutate(m.id);
                                }}
                                className="text-[10px] text-gray-400 hover:text-brand"
                                title="Supprimer"
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  <div ref={messagesEndRef} />
                </div>

                {/* Zone de réponse */}
                {!isReadOnlyAdmin && (
                  <div className="flex flex-col gap-2 border-t border-gray-100 pt-3">
                    <Select
                      value={replyRecipientId}
                      onChange={(e) => setReplyRecipientId(e.target.value)}
                      className="!min-h-[36px] text-xs"
                      aria-label="Destinataire de la réponse"
                    >
                      {renderRecipientOptions()}
                    </Select>
                    <textarea
                      rows={2}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Répondre ou ajouter une note sur cette commande…"
                      className="w-full rounded-lg border border-gray-300 p-2 text-xs text-ink focus:border-brand focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-amber-950">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 accent-amber-600"
                          checked={replyIsNote}
                          onChange={(e) => setReplyIsNote(e.target.checked)}
                        />
                        📝 Marquer comme Note officielle
                      </label>
                      <Btn
                        type="button"
                        disabled={sendMessage.isPending || !replyText.trim()}
                        onClick={() =>
                          sendMessage.mutate({
                            cmdId: activeThread.commandeId,
                            recipientVal: replyRecipientId,
                            text: replyText,
                            asNote: replyIsNote,
                          })
                        }
                        className="!min-h-[34px] px-4 text-xs font-bold"
                      >
                        {sendMessage.isPending ? 'Envoi…' : '➤ Envoyer'}
                      </Btn>
                    </div>
                  </div>
                )}
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
