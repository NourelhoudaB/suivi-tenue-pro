-- =====================================================================
-- 104 – Responsable Machine DTF, Circuit Stock réceptions/écarts,
--       Détails logos (tailles/qtés) et Palette de couleurs par client
-- =====================================================================

-- 1. Créer le compte Responsable Machine DTF (idempotent)
--    Email : dtf@tenuepro.tn / Mot de passe initial : Tenue2026!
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
  'a0000000-0000-0000-0000-000000000031'::uuid,
  'authenticated',
  'authenticated',
  'dtf@tenuepro.tn',
  extensions.crypt('Tenue2026!', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', 'Responsable Machine DTF'),
  false,
  false,
  '', '', '', '', '', '',
  now(),
  now()
where not exists (
  select 1 from auth.users
  where id = 'a0000000-0000-0000-0000-000000000031'::uuid
     or lower(email) = 'dtf@tenuepro.tn'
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
where lower(u.email) = 'dtf@tenuepro.tn'
  and not exists (select 1 from auth.identities i where i.user_id = u.id);

insert into public.profiles (id, full_name, role, actif, must_change_password)
select u.id, 'Responsable Machine DTF', 'responsable_machine_dtf'::public.app_role, true, false
from auth.users u
where lower(u.email) = 'dtf@tenuepro.tn'
on conflict (id) do update set
  full_name = excluded.full_name,
  role = 'responsable_machine_dtf'::public.app_role,
  actif = true,
  must_change_password = false;

insert into public.user_roles (user_id, role)
select u.id, 'responsable_machine_dtf'::public.app_role
from auth.users u
where lower(u.email) = 'dtf@tenuepro.tn'
on conflict do nothing;

-- 2. Mettre à jour role_label_fr pour inclure responsable_machine_dtf
create or replace function public.role_label_fr(r public.app_role)
returns text
language sql
immutable
set search_path = public
as $$
  select case r::text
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
    when 'responsable_machine_dtf' then 'Responsable Machine DTF'
    when 'agent_impression' then 'Agent Impression (Historique)'
    when 'presse_1' then 'Presse 1'
    when 'presse_2' then 'Presse 2'
    when 'presse_3' then 'Presse 3'
    when 'responsable_picage' then 'Responsable Picage'
    when 'responsable_broderie' then 'Responsable Machine Broderie'
    when 'responsable_rd_express' then 'Responsable R&D / Chaîne Express'
    when 'chef_chaine_1' then 'Chef Chaîne 1'
    when 'chef_chaine_2' then 'Chef Chaîne 2'
    when 'finition' then 'Contrôle'
    when 'finance' then 'Finance'
    else r::text
  end;
$$;

-- 3. Circuit Stock : distinguer réception Responsable Impression vs réception Presse
alter table public.taches_receptions_pieces
  add column if not exists etape_reception text not null default 'presse'
    check (etape_reception in ('impression', 'presse')),
  add column if not exists expediteur_role text;

create index if not exists idx_taches_receptions_tache_etape
  on public.taches_receptions_pieces (tache_id, etape_reception);

-- 4. Détails des logos : quantités par taille (10 cm, 15 cm, 25 cm ou autre) sur conceptions_logo
alter table public.conceptions_logo
  add column if not exists tailles_logo jsonb not null default '[]'::jsonb;

drop policy if exists conceptions_logo_write on public.conceptions_logo;
create policy conceptions_logo_write on public.conceptions_logo
  for insert to authenticated
  with check (
    public.has_any_role(array['graphiste', 'commercial', 'responsable_impression', 'ordo', 'responsable']::public.app_role[])
  );

drop policy if exists conceptions_logo_update on public.conceptions_logo;
create policy conceptions_logo_update on public.conceptions_logo
  for update to authenticated
  using (
    public.has_any_role(array['graphiste', 'commercial', 'responsable_impression', 'ordo', 'responsable']::public.app_role[])
  )
  with check (
    public.has_any_role(array['graphiste', 'commercial', 'responsable_impression', 'ordo', 'responsable']::public.app_role[])
  );

-- 5. RLS Responsable Machine DTF + mise à jour tache_details pour Responsable Impression sur Presses
drop policy if exists taches_jour_machine_dtf_select on public.taches_jour;
create policy taches_jour_machine_dtf_select on public.taches_jour
  for select to authenticated
  using (
    public.has_role('responsable_machine_dtf'::public.app_role)
    and (
      role_cible = any (array['responsable_impression', 'responsable_machine_dtf', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
      or presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
    )
  );

drop policy if exists taches_jour_machine_dtf_update on public.taches_jour;
create policy taches_jour_machine_dtf_update on public.taches_jour
  for update to authenticated
  using (
    public.has_role('responsable_machine_dtf'::public.app_role)
    and (
      role_cible = any (array['responsable_impression', 'responsable_machine_dtf', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
      or presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
    )
  )
  with check (
    public.has_role('responsable_machine_dtf'::public.app_role)
    and (
      role_cible = any (array['responsable_impression', 'responsable_machine_dtf', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
      or presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
    )
  );

drop policy if exists tache_details_machine_dtf_select on public.tache_details;
create policy tache_details_machine_dtf_select on public.tache_details
  for select to authenticated
  using (
    public.has_role('responsable_machine_dtf'::public.app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.role_cible = any (array['responsable_impression', 'responsable_machine_dtf', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
          or t.presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
        )
    )
  );

drop policy if exists tache_details_machine_dtf_insert on public.tache_details;
create policy tache_details_machine_dtf_insert on public.tache_details
  for insert to authenticated
  with check (
    public.has_role('responsable_machine_dtf'::public.app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.role_cible = any (array['responsable_impression', 'responsable_machine_dtf', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
          or t.presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
        )
    )
  );

drop policy if exists tache_details_machine_dtf_update on public.tache_details;
create policy tache_details_machine_dtf_update on public.tache_details
  for update to authenticated
  using (
    public.has_role('responsable_machine_dtf'::public.app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.role_cible = any (array['responsable_impression', 'responsable_machine_dtf', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
          or t.presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
        )
    )
  )
  with check (
    public.has_role('responsable_machine_dtf'::public.app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.role_cible = any (array['responsable_impression', 'responsable_machine_dtf', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
          or t.presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
        )
    )
  );

drop policy if exists tache_details_resp_impression_presses_update on public.tache_details;
create policy tache_details_resp_impression_presses_update on public.tache_details
  for update to authenticated
  using (
    public.has_role('responsable_impression'::public.app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.role_cible = any (array['responsable_impression', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
          or t.presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
        )
    )
  )
  with check (
    public.has_role('responsable_impression'::public.app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.role_cible = any (array['responsable_impression', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
          or t.presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
        )
    )
  );

-- 6. Palette de couleurs par client + Historique automatique
create table if not exists public.client_palettes_couleurs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  nom text not null,
  reference text not null default '',
  code_hex text not null default '#1F2937',
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_client_palettes_client
  on public.client_palettes_couleurs (client_id);

create table if not exists public.client_palettes_historique (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  palette_id uuid,
  action text not null check (action in ('ajout', 'modification', 'suppression')),
  avant jsonb,
  apres jsonb,
  auteur_id uuid references public.profiles(id) on delete set null default auth.uid(),
  auteur_nom text not null default '',
  auteur_role text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_client_palettes_hist_client
  on public.client_palettes_historique (client_id, created_at desc);

create or replace function public.trg_client_palettes_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_nom text := '';
  v_role text := '';
begin
  if v_uid is not null then
    select coalesce(full_name, ''), coalesce(public.role_label_fr(role), role::text)
      into v_nom, v_role
    from public.profiles
    where id = v_uid;
  end if;

  if tg_op = 'INSERT' then
    insert into public.client_palettes_historique (
      client_id, palette_id, action, avant, apres, auteur_id, auteur_nom, auteur_role
    ) values (
      new.client_id, new.id, 'ajout', null,
      jsonb_build_object('nom', new.nom, 'reference', new.reference, 'code_hex', new.code_hex),
      v_uid, coalesce(v_nom, ''), coalesce(v_role, '')
    );
    return new;
  elsif tg_op = 'UPDATE' then
    if new.nom is distinct from old.nom
       or new.reference is distinct from old.reference
       or new.code_hex is distinct from old.code_hex then
      insert into public.client_palettes_historique (
        client_id, palette_id, action, avant, apres, auteur_id, auteur_nom, auteur_role
      ) values (
        new.client_id, new.id, 'modification',
        jsonb_build_object('nom', old.nom, 'reference', old.reference, 'code_hex', old.code_hex),
        jsonb_build_object('nom', new.nom, 'reference', new.reference, 'code_hex', new.code_hex),
        v_uid, coalesce(v_nom, ''), coalesce(v_role, '')
      );
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if exists (select 1 from public.clients where id = old.client_id) then
      insert into public.client_palettes_historique (
        client_id, palette_id, action, avant, apres, auteur_id, auteur_nom, auteur_role
      ) values (
        old.client_id, old.id, 'suppression',
        jsonb_build_object('nom', old.nom, 'reference', old.reference, 'code_hex', old.code_hex),
        null,
        v_uid, coalesce(v_nom, ''), coalesce(v_role, '')
      );
    end if;
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_client_palettes_audit_after on public.client_palettes_couleurs;
create trigger trg_client_palettes_audit_after
  after insert or update or delete on public.client_palettes_couleurs
  for each row execute function public.trg_client_palettes_audit();

alter table public.client_palettes_couleurs enable row level security;
alter table public.client_palettes_historique enable row level security;

drop policy if exists client_palettes_select on public.client_palettes_couleurs;
create policy client_palettes_select on public.client_palettes_couleurs
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists client_palettes_insert on public.client_palettes_couleurs;
create policy client_palettes_insert on public.client_palettes_couleurs
  for insert to authenticated
  with check (
    public.has_any_role(array['graphiste', 'commercial', 'ordo', 'responsable']::public.app_role[])
  );

drop policy if exists client_palettes_update on public.client_palettes_couleurs;
create policy client_palettes_update on public.client_palettes_couleurs
  for update to authenticated
  using (
    public.has_any_role(array['graphiste', 'commercial', 'ordo', 'responsable']::public.app_role[])
  )
  with check (
    public.has_any_role(array['graphiste', 'commercial', 'ordo', 'responsable']::public.app_role[])
  );

drop policy if exists client_palettes_delete on public.client_palettes_couleurs;
create policy client_palettes_delete on public.client_palettes_couleurs
  for delete to authenticated
  using (
    public.has_any_role(array['graphiste', 'commercial', 'ordo', 'responsable']::public.app_role[])
  );

drop policy if exists client_palettes_hist_select on public.client_palettes_historique;
create policy client_palettes_hist_select on public.client_palettes_historique
  for select to authenticated
  using (public.my_role() is not null);

grant select, insert, update, delete on public.client_palettes_couleurs to authenticated;
grant select on public.client_palettes_historique to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'client_palettes_couleurs'
    ) then
      alter publication supabase_realtime add table public.client_palettes_couleurs;
    end if;
  end if;
end $$;
