-- =====================================================================
-- 059 – Espace communication Ordo/Manager <-> Commercial & Graphiste
--       par commande + Mission du jour (priorités de commandes à livrer
--       en premier, visible par tous les comptes).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Table commande_echanges (Ordo/Manager <-> Commercial & Graphiste)
-- ---------------------------------------------------------------------
create table if not exists public.commande_echanges (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references public.commandes(id) on delete cascade,
  commande_ref text not null default '',
  client_nom text not null default '',
  destinataire_id uuid references public.profiles(id) on delete set null,
  destinataire_nom text not null default '',
  destinataire_role text not null default '',
  message text not null,
  is_note boolean not null default false,
  lu boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  auteur_nom text not null default '',
  auteur_role text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_commande_echanges_cmd
  on public.commande_echanges (commande_id, created_at desc);

create index if not exists idx_commande_echanges_dest
  on public.commande_echanges (destinataire_id, lu, created_at desc)
  where destinataire_id is not null;

alter table public.commande_echanges enable row level security;

drop policy if exists commande_echanges_select on public.commande_echanges;
create policy commande_echanges_select on public.commande_echanges
  for select to authenticated
  using (
    public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[])
    or destinataire_id = (select auth.uid())
    or created_by = (select auth.uid())
    or (
      destinataire_id is null
      and destinataire_role <> ''
      and public.my_role()::text = destinataire_role
    )
  );

drop policy if exists commande_echanges_insert on public.commande_echanges;
create policy commande_echanges_insert on public.commande_echanges
  for insert to authenticated
  with check (
    public.has_any_role(array['ordo', 'responsable', 'commercial', 'graphiste']::app_role[])
  );

drop policy if exists commande_echanges_update on public.commande_echanges;
create policy commande_echanges_update on public.commande_echanges
  for update to authenticated
  using (
    public.has_any_role(array['ordo', 'responsable']::app_role[])
    or destinataire_id = (select auth.uid())
    or (
      destinataire_id is null
      and destinataire_role <> ''
      and public.my_role()::text = destinataire_role
    )
  )
  with check (
    public.has_any_role(array['ordo', 'responsable']::app_role[])
    or destinataire_id = (select auth.uid())
    or (
      destinataire_id is null
      and destinataire_role <> ''
      and public.my_role()::text = destinataire_role
    )
  );

drop policy if exists commande_echanges_delete on public.commande_echanges;
create policy commande_echanges_delete on public.commande_echanges
  for delete to authenticated
  using (
    public.has_any_role(array['ordo', 'responsable']::app_role[])
    or created_by = (select auth.uid())
  );

grant select, insert, update, delete on public.commande_echanges to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'commande_echanges'
  ) then
    alter publication supabase_realtime add table public.commande_echanges;
  end if;
end $$;

create or replace function public.trg_notify_commande_echange()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_titre text;
  v_corps text;
  v_link text;
begin
  v_link := '/echanges-commandes?commande=' || new.commande_id::text;
  v_titre := (case when new.is_note then '📝 Note commande ' else '💬 Message commande ' end)
    || coalesce(nullif(new.commande_ref, ''), 'Commande')
    || case when new.auteur_nom <> '' then ' (' || new.auteur_nom || ')' else '' end;
  v_corps := left(new.message, 220);

  if new.destinataire_id is not null and new.destinataire_id <> coalesce(new.created_by, '00000000-0000-0000-0000-000000000000'::uuid) then
    perform public.notifier(new.destinataire_id, 'alerte', v_titre, v_corps, v_link);
  elsif new.destinataire_role in ('commercial', 'graphiste', 'ordo', 'responsable') then
    perform public.notifier_roles(array[new.destinataire_role::app_role], 'alerte', v_titre, v_corps, v_link);
  else
    perform public.notifier_roles(array['ordo', 'responsable']::app_role[], 'alerte', v_titre, v_corps, v_link);
  end if;

  perform public.record_last_update(
    new.commande_id,
    null,
    (case when new.is_note then 'Note' else 'Échange' end)
      || case when new.destinataire_nom <> '' then ' → ' || new.destinataire_nom else '' end
      || ' : ' || left(new.message, 80)
  );

  return new;
end;
$$;

drop trigger if exists trg_notify_commande_echange_after on public.commande_echanges;
create trigger trg_notify_commande_echange_after
  after insert on public.commande_echanges
  for each row execute function public.trg_notify_commande_echange();

-- ---------------------------------------------------------------------
-- 2. Table missions_jour (Mission du jour : commandes prioritaires)
-- ---------------------------------------------------------------------
create table if not exists public.missions_jour (
  id uuid primary key default gen_random_uuid(),
  date date not null default public.today_tn(),
  commande_id uuid references public.commandes(id) on delete set null,
  commande_ref text not null default '',
  client_nom text not null default '',
  priorite_rang integer not null default 1 check (priorite_rang >= 1),
  objectif text not null default '',
  statut text not null default 'en_cours' check (statut in ('en_cours', 'livree')),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_by_nom text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_missions_jour_date_rang
  on public.missions_jour (date desc, priorite_rang asc, created_at asc);

drop trigger if exists trg_missions_jour_updated on public.missions_jour;
create trigger trg_missions_jour_updated
  before update on public.missions_jour
  for each row execute function public.set_updated_at();

alter table public.missions_jour enable row level security;

drop policy if exists missions_jour_select on public.missions_jour;
create policy missions_jour_select on public.missions_jour
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists missions_jour_insert on public.missions_jour;
create policy missions_jour_insert on public.missions_jour
  for insert to authenticated
  with check (public.has_any_role(array['ordo', 'responsable']::app_role[]));

drop policy if exists missions_jour_update on public.missions_jour;
create policy missions_jour_update on public.missions_jour
  for update to authenticated
  using (public.has_any_role(array['ordo', 'responsable']::app_role[]))
  with check (public.has_any_role(array['ordo', 'responsable']::app_role[]));

drop policy if exists missions_jour_delete on public.missions_jour;
create policy missions_jour_delete on public.missions_jour
  for delete to authenticated
  using (public.has_any_role(array['ordo', 'responsable']::app_role[]));

grant select, insert, update, delete on public.missions_jour to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'missions_jour'
  ) then
    alter publication supabase_realtime add table public.missions_jour;
  end if;
end $$;
