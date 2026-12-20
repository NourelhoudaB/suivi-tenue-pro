-- =====================================================================
-- 036 – Création et gestion des comptes réservées uniquement à Admin
--       (retiré d'Ordo)
-- =====================================================================

drop policy if exists profiles_admin on profiles;
create policy profiles_admin on profiles for all to authenticated
  using (has_role('admin'))
  with check (has_role('admin'));

drop policy if exists user_roles_admin on user_roles;
create policy user_roles_admin on user_roles for all to authenticated
  using (has_role('admin'))
  with check (has_role('admin'));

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
  if auth.uid() is null or not public.has_role('admin') then
    raise exception 'Accès réservé aux administrateurs';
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

  if p_role <> 'commercial' then
    delete from public.user_roles where user_id = v_uid and role = 'commercial';
  end if;

  insert into public.user_roles (user_id, role)
  values (v_uid, p_role)
  on conflict do nothing;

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
