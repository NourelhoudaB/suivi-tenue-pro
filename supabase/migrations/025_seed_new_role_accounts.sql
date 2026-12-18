-- =====================================================================
-- 025 – Comptes pour les nouveaux rôles (Responsable Stock, Impression,
--       Picage, Machine Broderie) et nettoyage du rôle secondaire traceur
--       Mot de passe : Tenue2026!
-- =====================================================================

-- 1. Retirer le rôle secondaire 'commercial' du compte traceur
delete from public.user_roles
where user_id = 'a0000000-0000-0000-0000-000000000009'::uuid
  and role = 'commercial';

-- 2. Renommer magasin@tenuepro.tn -> stock@tenuepro.tn (Responsable Stock)
update auth.users
   set email = 'stock@tenuepro.tn',
       encrypted_password = extensions.crypt('Tenue2026!', extensions.gen_salt('bf')),
       raw_user_meta_data = jsonb_build_object('full_name', 'Responsable Stock'),
       updated_at = now()
 where id = 'a0000000-0000-0000-0000-000000000008'::uuid
   and not exists (select 1 from auth.users where lower(email) = 'stock@tenuepro.tn' and id <> 'a0000000-0000-0000-0000-000000000008'::uuid);

update auth.identities
   set identity_data = jsonb_build_object('sub', user_id::text, 'email', 'stock@tenuepro.tn', 'email_verified', true),
       updated_at = now()
 where user_id = 'a0000000-0000-0000-0000-000000000008'::uuid;

update public.profiles
   set full_name = 'Responsable Stock',
       role = 'responsable_stock',
       actif = true
 where id = 'a0000000-0000-0000-0000-000000000008'::uuid;

-- 3. Créer les 3 nouveaux comptes (Impression, Picage, Machine Broderie)
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  is_sso_user, is_anonymous,
  confirmation_token, recovery_token, email_change,
  email_change_token_new, email_change_token_current, reauthentication_token,
  created_at, updated_at
)
select
  '00000000-0000-0000-0000-000000000000',
  u.id,
  'authenticated',
  'authenticated',
  u.email,
  extensions.crypt('Tenue2026!', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', u.nom),
  false,
  false,
  '', '', '', '', '', '',
  now(),
  now()
from (values
  ('a0000000-0000-0000-0000-000000000010'::uuid, 'impression@tenuepro.tn', 'Responsable Impression'),
  ('a0000000-0000-0000-0000-000000000011'::uuid, 'picage@tenuepro.tn',     'Responsable Picage'),
  ('a0000000-0000-0000-0000-000000000012'::uuid, 'broderie@tenuepro.tn',   'Responsable Machine Broderie')
) as u(id, email, nom)
where not exists (select 1 from auth.users e where e.id = u.id or lower(e.email) = u.email);

insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(),
  u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  'email',
  u.id::text,
  now(), now(), now()
from auth.users u
where u.id in (
  'a0000000-0000-0000-0000-000000000010'::uuid,
  'a0000000-0000-0000-0000-000000000011'::uuid,
  'a0000000-0000-0000-0000-000000000012'::uuid
)
and not exists (select 1 from auth.identities i where i.user_id = u.id);

insert into public.profiles (id, full_name, role, actif)
values
  ('a0000000-0000-0000-0000-000000000010'::uuid, 'Responsable Impression',       'responsable_impression', true),
  ('a0000000-0000-0000-0000-000000000011'::uuid, 'Responsable Picage',           'responsable_picage',     true),
  ('a0000000-0000-0000-0000-000000000012'::uuid, 'Responsable Machine Broderie', 'responsable_broderie',   true)
on conflict (id) do update set
  full_name = excluded.full_name,
  role = excluded.role,
  actif = true;

insert into public.user_roles (user_id, role)
values
  ('a0000000-0000-0000-0000-000000000010'::uuid, 'responsable_impression'),
  ('a0000000-0000-0000-0000-000000000011'::uuid, 'responsable_picage'),
  ('a0000000-0000-0000-0000-000000000012'::uuid, 'responsable_broderie')
on conflict do nothing;

-- Assignataire par défaut Picage -> Machine Broderie
update public.regles_workflow
   set default_assignee = 'a0000000-0000-0000-0000-000000000012'::uuid
 where from_role = 'responsable_picage'
   and to_role = 'responsable_broderie';
