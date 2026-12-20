-- =====================================================================
-- 032 – Ordo = compte opérationnel complet (incl. Équipe & Workflow)
--       Admin = vision, KPIs & pilotage uniquement (lecture seule +
--       messages internes via envoyer_message_interne / commande_notes)
-- =====================================================================

-- 1. is_manager() : Ordo + Responsable (Admin devient strictement lecture seule / pilotage)
create or replace function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select has_any_role(array['ordo','responsable']::app_role[])
$$;

-- 2. Autoriser Ordo (et Responsable) à gérer profiles, user_roles, regles_workflow, parametres_atelier
drop policy if exists profiles_admin on profiles;
create policy profiles_admin on profiles for all to authenticated
  using (has_any_role(array['ordo','responsable']::app_role[]))
  with check (has_any_role(array['ordo','responsable']::app_role[]));

drop policy if exists user_roles_admin on user_roles;
create policy user_roles_admin on user_roles for all to authenticated
  using (has_any_role(array['ordo','responsable']::app_role[]))
  with check (has_any_role(array['ordo','responsable']::app_role[]));

-- 3. Mettre à jour admin_create_user : autoriser Ordo et Responsable
create or replace function admin_create_user(
  p_email text,
  p_password text,
  p_full_name text,
  p_role app_role,
  p_phone text default null,
  p_actif boolean default true,
  p_extra_roles app_role[] default '{}'::app_role[],
  p_must_change_password boolean default false
) returns uuid
language plpgsql
security definer
set search_path = public, extensions, auth
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := trim(coalesce(p_full_name, ''));
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
  v_uid uuid := gen_random_uuid();
  v_r app_role;
begin
  if auth.uid() is null or not public.has_any_role(array['ordo','responsable']::app_role[]) then
    raise exception 'Accès réservé au service Ordo / Responsable';
  end if;
  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Adresse e-mail invalide';
  end if;
  if coalesce(length(p_password), 0) < 6 then
    raise exception 'Mot de passe trop court (6 caractères minimum)';
  end if;
  if v_name = '' then
    raise exception 'Indiquez le nom complet';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Un compte existe déjà avec cet e-mail';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    is_sso_user, is_anonymous,
    confirmation_token, recovery_token, email_change,
    email_change_token_new, email_change_token_current, reauthentication_token,
    created_at, updated_at
  ) values (
    '00000000-0000-0000-0000-000000000000',
    v_uid, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(), '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', v_name),
    false, false, '', '', '', '', '', '', now(), now()
  );

  insert into auth.identities (
    id, user_id, identity_data, provider, provider_id,
    last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), v_uid,
    jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
    'email', v_uid::text, now(), now(), now()
  );

  insert into public.profiles (id, full_name, role, phone, actif, must_change_password)
  values (v_uid, v_name, p_role, v_phone, coalesce(p_actif, true), coalesce(p_must_change_password, false))
  on conflict (id) do update set
    full_name = excluded.full_name,
    role = excluded.role,
    phone = excluded.phone,
    actif = excluded.actif,
    must_change_password = excluded.must_change_password;

  if p_extra_roles is not null then
    foreach v_r in array p_extra_roles loop
      if v_r <> p_role then
        insert into public.user_roles (user_id, role)
        values (v_uid, v_r)
        on conflict do nothing;
      end if;
    end loop;
  end if;

  return v_uid;
end $$;

-- 4. Autoriser Admin à lire taches_jour (lecture seule pour Bilan & KPIs)
drop policy if exists taches_jour_admin_select on taches_jour;
create policy taches_jour_admin_select on taches_jour for select to authenticated
  using (has_role('admin'));

drop policy if exists tache_details_admin_select on tache_details;
create policy tache_details_admin_select on tache_details for select to authenticated
  using (has_role('admin'));

-- 5. RPC envoyer_message_interne : messages internes depuis Admin / Ordo / Responsable
create or replace function envoyer_message_interne(
  p_target_role text,
  p_message text
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_sender_name text;
  v_sender_role text;
  v_msg text := trim(coalesce(p_message, ''));
  v_roles app_role[];
  v_uid uuid;
  v_count int := 0;
begin
  if auth.uid() is null or not has_any_role(array['admin','ordo','responsable']::app_role[]) then
    raise exception 'Permission refusée';
  end if;
  if v_msg = '' then
    raise exception 'Saisissez un message';
  end if;

  select full_name, role_label_fr(role) into v_sender_name, v_sender_role
  from profiles where id = auth.uid();

  if p_target_role = 'all' then
    for v_uid in select id from profiles where actif = true and id <> auth.uid() loop
      perform notifier(
        v_uid,
        'message',
        '💬 Message interne · ' || coalesce(v_sender_role, 'Direction') || ' (' || coalesce(v_sender_name, '') || ')',
        v_msg,
        '/alertes'
      );
      v_count := v_count + 1;
    end loop;
    return v_count;
  end if;

  v_roles := array[p_target_role::app_role];
  perform notifier_roles(
    v_roles,
    'message',
    '💬 Message interne · ' || coalesce(v_sender_role, 'Direction') || ' (' || coalesce(v_sender_name, '') || ')',
    v_msg,
    '/alertes'
  );
  return 1;
end $$;

revoke all on function envoyer_message_interne(text, text) from public, anon;
grant execute on function envoyer_message_interne(text, text) to authenticated;
