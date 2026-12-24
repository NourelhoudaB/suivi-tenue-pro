-- =====================================================================
-- 063 – Messagerie interne style Messenger (messages_directs)
--       Conserve 100 % des anciennes notifications/messages visibles.
-- =====================================================================

create table if not exists public.messages_directs (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  sender_nom text not null default '',
  sender_role text not null default '',
  recipient_nom text not null default '',
  recipient_role text not null default '',
  contenu text not null,
  lu boolean not null default false,
  lu_at timestamptz,
  created_at timestamptz not null default now(),
  constraint messages_directs_not_self check (sender_id <> recipient_id)
);

create index if not exists idx_messages_directs_sender on public.messages_directs (sender_id, created_at desc);
create index if not exists idx_messages_directs_recipient on public.messages_directs (recipient_id, created_at desc);
create index if not exists idx_messages_directs_unread on public.messages_directs (recipient_id) where lu = false;

alter table public.messages_directs enable row level security;

drop policy if exists messages_directs_select on public.messages_directs;
create policy messages_directs_select on public.messages_directs
  for select to authenticated
  using ((select auth.uid()) = sender_id or (select auth.uid()) = recipient_id);

drop policy if exists messages_directs_insert on public.messages_directs;
create policy messages_directs_insert on public.messages_directs
  for insert to authenticated
  with check ((select auth.uid()) = sender_id and sender_id <> recipient_id);

drop policy if exists messages_directs_update_lu on public.messages_directs;
create policy messages_directs_update_lu on public.messages_directs
  for update to authenticated
  using ((select auth.uid()) = recipient_id)
  with check ((select auth.uid()) = recipient_id);

grant select, insert, update on public.messages_directs to authenticated;

-- Ajouter à la publication Realtime si disponible
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages_directs'
    ) then
      alter publication supabase_realtime add table public.messages_directs;
    end if;
  end if;
end $$;

-- Mettre à jour envoyer_message_interne_personne pour écrire dans messages_directs
-- ET conserver la notification destinataire (sans dupliquer dans le fil Messenger)
create or replace function public.envoyer_message_interne_personne(
  p_target_user_id uuid,
  p_message text
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender_name text;
  v_sender_role text;
  v_target_name text;
  v_target_role text;
  v_msg text := trim(coalesce(p_message, ''));
begin
  if auth.uid() is null then
    raise exception 'Authentification requise';
  end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and actif = true) then
    raise exception 'Compte inactif';
  end if;
  if p_target_user_id is null then
    raise exception 'Choisissez une personne destinataire';
  end if;
  if p_target_user_id = auth.uid() then
    raise exception 'Vous ne pouvez pas vous envoyer un message à vous-même';
  end if;
  if v_msg = '' then
    raise exception 'Saisissez un message';
  end if;

  select full_name, public.role_label_fr(role)
    into v_sender_name, v_sender_role
    from public.profiles
   where id = auth.uid();

  select full_name, public.role_label_fr(role)
    into v_target_name, v_target_role
    from public.profiles
   where id = p_target_user_id and actif = true;

  if v_target_name is null then
    raise exception 'Destinataire introuvable ou inactif';
  end if;

  -- 1. Enregistrer dans la table structurée messages_directs
  insert into public.messages_directs (
    sender_id, recipient_id, sender_nom, sender_role, recipient_nom, recipient_role, contenu
  ) values (
    auth.uid(),
    p_target_user_id,
    coalesce(v_sender_name, 'Collègue'),
    coalesce(v_sender_role, 'Équipe'),
    coalesce(v_target_name, 'Collègue'),
    coalesce(v_target_role, 'Équipe'),
    v_msg
  );

  -- 2. Conserver la notification destinataire pour la page Alertes
  perform public.notifier(
    p_target_user_id,
    'message',
    '💬 ' || coalesce(v_sender_name, 'Collègue') || ' · ' || coalesce(v_sender_role, 'Équipe'),
    v_msg,
    '/alertes'
  );

  return 1;
end;
$$;

revoke all on function public.envoyer_message_interne_personne(uuid, text) from public, anon;
grant execute on function public.envoyer_message_interne_personne(uuid, text) to authenticated;
