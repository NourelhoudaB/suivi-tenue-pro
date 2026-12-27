-- =====================================================================
-- 106 – Centre de Formation Tenue Pro
--   - formation_progression : suivi individuel par compte & poste
--     (modules lus, checklist quotidienne, score quiz de validation)
--   - formation_tutoriels : vidéos / liens tutoriels gérés par Direction
-- =====================================================================

create table if not exists public.formation_progression (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role_code text not null,
  modules_lus jsonb not null default '[]'::jsonb,
  checklist_date date,
  checklist_faits jsonb not null default '[]'::jsonb,
  quiz_score int check (quiz_score is null or (quiz_score >= 0 and quiz_score <= 100)),
  quiz_reussi boolean not null default false,
  quiz_tentatives int not null default 0,
  quiz_valide_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, role_code)
);

create index if not exists idx_formation_progression_user
  on public.formation_progression (user_id);

create index if not exists idx_formation_progression_role
  on public.formation_progression (role_code);

create table if not exists public.formation_tutoriels (
  id uuid primary key default gen_random_uuid(),
  role_code text not null,
  titre text not null,
  url text not null,
  description text not null default '',
  duree text not null default '',
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists idx_formation_tutoriels_role
  on public.formation_tutoriels (role_code, created_at desc);

alter table public.formation_progression enable row level security;
alter table public.formation_tutoriels enable row level security;

drop policy if exists formation_progression_select on public.formation_progression;
create policy formation_progression_select on public.formation_progression
  for select to authenticated
  using (
    (select auth.uid()) = user_id
    or public.has_any_role(array['admin', 'responsable', 'ordo']::public.app_role[])
  );

drop policy if exists formation_progression_insert on public.formation_progression;
create policy formation_progression_insert on public.formation_progression
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists formation_progression_update on public.formation_progression;
create policy formation_progression_update on public.formation_progression
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists formation_tutoriels_select on public.formation_tutoriels;
create policy formation_tutoriels_select on public.formation_tutoriels
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists formation_tutoriels_write on public.formation_tutoriels;
create policy formation_tutoriels_write on public.formation_tutoriels
  for all to authenticated
  using (
    public.has_any_role(array['admin', 'responsable', 'ordo']::public.app_role[])
  )
  with check (
    public.has_any_role(array['admin', 'responsable', 'ordo']::public.app_role[])
  );

grant select, insert, update on public.formation_progression to authenticated;
grant select, insert, update, delete on public.formation_tutoriels to authenticated;
