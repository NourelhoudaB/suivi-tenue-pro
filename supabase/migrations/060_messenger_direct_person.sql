-- =====================================================================
-- 060 – Messagerie interne : envoi direct à une personne spécifique
--       (avec copie envoyée pour l'expéditeur dans son fil Messenger).
-- =====================================================================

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

  -- Notification reçue par le destinataire (non lue)
  perform public.notifier(
    p_target_user_id,
    'message',
    '💬 ' || coalesce(v_sender_name, 'Collègue') || ' · ' || coalesce(v_sender_role, 'Équipe'),
    v_msg,
    '/alertes'
  );

  -- Copie envoyée pour l'expéditeur (déjà marquée lue) afin de garder l'historique dans Messenger
  insert into public.notifications(user_id, type, titre, message, lien, lu)
  values (
    auth.uid(),
    'message',
    '➤ À ' || coalesce(v_target_name, 'Collègue') || ' · ' || coalesce(v_target_role, 'Équipe'),
    v_msg,
    '/alertes',
    true
  );

  return 1;
end;
$$;

revoke all on function public.envoyer_message_interne_personne(uuid, text) from public, anon;
grant execute on function public.envoyer_message_interne_personne(uuid, text) to authenticated;
