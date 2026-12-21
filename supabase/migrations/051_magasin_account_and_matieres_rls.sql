-- =====================================================================
-- 051 – Compte Magasin (magasin@tenuepro.tn) + droits RLS sur
--       stock_matieres, besoins_matiere, besoin_overrides & mouvements_stock
-- =====================================================================

-- 1. Mettre à jour role_label_fr pour inclure 'magasin'
create or replace function role_label_fr(r app_role) returns text
language sql immutable as $$
  select case r
    when 'admin' then 'Administrateur'
    when 'responsable' then 'Responsable'
    when 'ordo' then 'Ordo'
    when 'commercial' then 'Commercial'
    when 'graphiste' then 'Graphiste'
    when 'rd' then 'R&D (Nouvelle Collection)'
    when 'modeliste' then 'Modéliste'
    when 'traceur' then 'Traceur'
    when 'matelassage' then 'Matelassage'
    when 'coupe' then 'Coupe'
    when 'etiquetage' then 'Étiquetage'
    when 'semi_fini' then 'Semi-fini'
    when 'magasin' then 'Magasin'
    when 'responsable_stock' then 'Responsable Stock'
    when 'responsable_impression' then 'Responsable Impression'
    when 'responsable_picage' then 'Responsable Picage'
    when 'responsable_broderie' then 'Responsable Machine Broderie'
    when 'responsable_rd_express' then 'Responsable R&D / Chaîne Express'
    when 'chef_chaine_1' then 'Chef Chaîne 1'
    when 'chef_chaine_2' then 'Chef Chaîne 2'
    else r::text
  end
$$;

-- 2. Créer le compte Magasin par défaut (mot de passe : Tenue2026!)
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
  'a0000000-0000-0000-0000-000000000018'::uuid,
  'authenticated',
  'authenticated',
  'magasin@tenuepro.tn',
  extensions.crypt('Tenue2026!', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', 'Magasin'),
  false, false, '', '', '', '', '', '', now(), now()
where not exists (
  select 1 from auth.users
  where id = 'a0000000-0000-0000-0000-000000000018'::uuid
     or lower(email) = 'magasin@tenuepro.tn'
);

insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(),
  u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  'email',
  u.id::text,
  now(), now(), now()
from auth.users u
where u.id = 'a0000000-0000-0000-0000-000000000018'::uuid
  and not exists (select 1 from auth.identities i where i.user_id = u.id);

insert into public.profiles (id, full_name, role, actif)
values ('a0000000-0000-0000-0000-000000000018'::uuid, 'Magasin', 'magasin', true)
on conflict (id) do update set
  full_name = excluded.full_name,
  role = excluded.role,
  actif = true;

insert into public.user_roles (user_id, role)
values ('a0000000-0000-0000-0000-000000000018'::uuid, 'magasin')
on conflict do nothing;

-- 3. RLS : transférer la gestion Matières & Besoins vers Magasin (et Ordo/Responsable/Admin)
drop policy if exists stock_ecriture on stock_matieres;
create policy stock_ecriture on stock_matieres for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','magasin']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','magasin']::app_role[]));

drop policy if exists besoins_ecriture on besoins_matiere;
create policy besoins_ecriture on besoins_matiere for all to authenticated
  using (is_manager() or has_role('magasin'))
  with check (is_manager() or has_role('magasin'));

drop policy if exists overrides_ecriture on besoin_overrides;
create policy overrides_ecriture on besoin_overrides for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','magasin','traceur']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','magasin','traceur']::app_role[]));

drop policy if exists mouvements_stock_insert on mouvements_stock;
create policy mouvements_stock_insert on mouvements_stock for insert to authenticated
  with check (has_any_role(array['admin','responsable','ordo','responsable_stock','magasin']::app_role[]));
