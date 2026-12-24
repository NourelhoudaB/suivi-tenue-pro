-- =====================================================================
-- 069 – Priorités de commande (1, 2, 3, 4…) :
--       Réponses OK / NON par service + alerte claire au Manager / Ordo
-- =====================================================================

create table if not exists public.missions_jour_reponses (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid not null references public.missions_jour(id) on delete cascade,
  service_role public.app_role not null,
  statut text not null check (statut in ('ok', 'non')),
  categorie_probleme text not null default '',
  motif text not null default '',
  resolu boolean not null default false,
  resolu_by uuid references public.profiles(id) on delete set null,
  resolu_at timestamptz,
  auteur_id uuid references public.profiles(id) on delete set null default auth.uid(),
  auteur_nom text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_missions_jour_reponses_mission_role
  on public.missions_jour_reponses (mission_id, service_role);

create index if not exists idx_missions_jour_reponses_non_resolu
  on public.missions_jour_reponses (statut, resolu)
  where statut = 'non' and resolu = false;

alter table public.missions_jour_reponses enable row level security;

drop policy if exists missions_reponses_select on public.missions_jour_reponses;
create policy missions_reponses_select on public.missions_jour_reponses
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists missions_reponses_insert on public.missions_jour_reponses;
create policy missions_reponses_insert on public.missions_jour_reponses
  for insert to authenticated
  with check (
    public.my_role() is not null
    and (public.has_role(service_role) or public.has_any_role(array['ordo', 'responsable']::app_role[]))
  );

drop policy if exists missions_reponses_update on public.missions_jour_reponses;
create policy missions_reponses_update on public.missions_jour_reponses
  for update to authenticated
  using (
    public.has_role(service_role) or public.has_any_role(array['ordo', 'responsable']::app_role[])
  )
  with check (
    public.has_role(service_role) or public.has_any_role(array['ordo', 'responsable']::app_role[])
  );

grant select, insert, update on public.missions_jour_reponses to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'missions_jour_reponses'
    ) then
      alter publication supabase_realtime add table public.missions_jour_reponses;
    end if;
  end if;
end $$;

-- Notification claire vers Manager (responsable), Ordo et Admin lorsqu'un service clique NON
create or replace function public.trg_notify_mission_reponse_non()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission record;
  v_role_label text;
  v_target uuid;
  v_cat_label text;
begin
  if new.statut = 'non' and new.resolu = false and (tg_op = 'INSERT' or old.statut <> 'non' or old.motif is distinct from new.motif) then
    select * into v_mission from public.missions_jour where id = new.mission_id;
    v_role_label := public.role_label_fr(new.service_role);
    v_cat_label := case new.categorie_probleme
      when 'manque_tissu' then 'Manque tissu'
      when 'manque_stock' then 'Manque stock / pièce'
      when 'probleme_fichier' then 'Problème fichier / logo'
      when 'capacite_machine' then 'Capacité / machine'
      else 'Problème signalé'
    end;

    for v_target in
      select distinct p.id
      from public.profiles p
      left join public.user_roles ur on ur.user_id = p.id
      where p.actif = true
        and (
          p.role in ('responsable', 'ordo', 'admin')
          or ur.role in ('responsable', 'ordo', 'admin')
        )
        and p.id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
    loop
      perform public.notifier(
        v_target,
        'blocage',
        '🚨 Priorité #' || coalesce(v_mission.priorite_rang::text, '?') || ' bloquée (' || v_role_label || ') · ' || coalesce(nullif(v_mission.commande_ref, ''), v_mission.client_nom, 'Commande'),
        v_cat_label || ' : ' || coalesce(nullif(trim(new.motif), ''), 'Ne peut pas passer tout de suite') || ' — par ' || coalesce(nullif(new.auteur_nom, ''), v_role_label),
        '/alertes'
      );
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_missions_jour_reponses_notify on public.missions_jour_reponses;
create trigger trg_missions_jour_reponses_notify
  after insert or update on public.missions_jour_reponses
  for each row execute function public.trg_notify_mission_reponse_non();
