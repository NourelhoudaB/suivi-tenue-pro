-- =====================================================================
-- 055 – Gestion Magasin : Sorties tissu vers Matelassage & Retours tissu
--       + Alerte automatique Traceur -> Magasin (tissu, couleur, laize, m)
--       + Droits RLS Magasin sur taches_jour / tache_details (traceur)
-- =====================================================================

-- 1. Table dédiée au suivi des sorties tissu vers Matelassage et retours tissu (par date)
create table if not exists public.sorties_tissu (
  id uuid primary key default gen_random_uuid(),
  tissu_ref text not null,
  tissu_couleur text not null default '',
  laize_cm numeric,
  besoin_m numeric,
  qte_sortie_m numeric not null check (qte_sortie_m > 0),
  date_sortie date not null default today_tn(),
  qte_retour_m numeric check (qte_retour_m is null or qte_retour_m >= 0),
  date_retour date,
  note text not null default '',
  tache_ids uuid[] not null default '{}',
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  retour_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sorties_tissu_date_sortie on public.sorties_tissu (date_sortie desc);
create index if not exists idx_sorties_tissu_date_retour on public.sorties_tissu (date_retour desc);

drop trigger if exists trg_sorties_tissu_updated on public.sorties_tissu;
create trigger trg_sorties_tissu_updated
  before update on public.sorties_tissu
  for each row execute function public.set_updated_at();

alter table public.sorties_tissu enable row level security;

drop policy if exists sorties_tissu_select on public.sorties_tissu;
create policy sorties_tissu_select on public.sorties_tissu for select to authenticated
  using (public.my_role() is not null);

drop policy if exists sorties_tissu_insert on public.sorties_tissu;
create policy sorties_tissu_insert on public.sorties_tissu for insert to authenticated
  with check (public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin']::app_role[]));

drop policy if exists sorties_tissu_update on public.sorties_tissu;
create policy sorties_tissu_update on public.sorties_tissu for update to authenticated
  using (public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin']::app_role[]))
  with check (public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin']::app_role[]));

drop policy if exists sorties_tissu_delete on public.sorties_tissu;
create policy sorties_tissu_delete on public.sorties_tissu for delete to authenticated
  using (public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin']::app_role[]));

grant select, insert, update, delete on public.sorties_tissu to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'sorties_tissu'
  ) then
    alter publication supabase_realtime add table public.sorties_tissu;
  end if;
end $$;

-- 2. Droits RLS Magasin sur taches_jour (traceur) et tache_details (traceur)
drop policy if exists taches_jour_magasin_select on public.taches_jour;
create policy taches_jour_magasin_select on public.taches_jour for select to authenticated
  using (public.has_role('magasin') and role_cible = 'traceur');

drop policy if exists tache_details_magasin_select on public.tache_details;
create policy tache_details_magasin_select on public.tache_details for select to authenticated
  using (
    public.has_role('magasin')
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = 'traceur'
    )
  );

drop policy if exists tache_details_magasin_update on public.tache_details;
create policy tache_details_magasin_update on public.tache_details for update to authenticated
  using (
    public.has_role('magasin')
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = 'traceur'
    )
  )
  with check (
    public.has_role('magasin')
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = 'traceur'
    )
  );

-- 3. Notification automatique Traceur -> Magasin dès qu'un besoin tissu est saisi / mis à jour
create or replace function public.trg_notify_magasin_besoin_tissu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role app_role;
  v_tissu text;
  v_couleur text;
  v_laize text;
  v_besoin text;
  v_old_besoin text;
  v_note text;
  v_titre text;
  v_corps text;
begin
  -- Ne pas notifier quand le Magasin vient de valider la sortie tissu
  if coalesce(new.extras->>'tissu_sorti_stock', '') = '1' then
    return new;
  end if;

  select role_cible into v_role
  from public.taches_jour
  where id = new.tache_id;

  if v_role is distinct from 'traceur'::app_role then
    return new;
  end if;

  v_tissu := trim(coalesce(new.tissu_ref, ''));
  v_couleur := trim(coalesce(new.tissu_couleur, ''));
  v_laize := case when new.laize_cm is not null then new.laize_cm::text || ' cm' else '' end;
  v_besoin := trim(coalesce(nullif(new.extras->>'besoin_tissu_m', ''), nullif(new.extras->>'conso_estimee', ''), ''));
  v_note := trim(coalesce(new.extras->>'besoin_tissu_note', ''));

  -- Ignorer si aucune information tissu/besoin n'est renseignée
  if v_tissu = '' and v_besoin = '' then
    return new;
  end if;

  -- En UPDATE, ne notifier que si tissu, couleur, laize ou besoin (m) a changé
  if tg_op = 'UPDATE' then
    v_old_besoin := trim(coalesce(nullif(old.extras->>'besoin_tissu_m', ''), nullif(old.extras->>'conso_estimee', ''), ''));
    if v_tissu = trim(coalesce(old.tissu_ref, ''))
       and v_couleur = trim(coalesce(old.tissu_couleur, ''))
       and new.laize_cm is not distinct from old.laize_cm
       and v_besoin = v_old_besoin then
      return new;
    end if;
  end if;

  v_titre := '🧵 Besoin tissu (Traceur) : '
    || coalesce(nullif(v_tissu, ''), 'Tissu')
    || case when v_couleur <> '' then ' · ' || v_couleur else '' end
    || case when v_besoin <> '' then ' — ' || v_besoin || ' m' else '' end;

  v_corps := concat_ws(' · ',
    case when v_tissu <> '' then 'Tissu : ' || v_tissu end,
    case when v_couleur <> '' then 'Couleur : ' || v_couleur end,
    case when v_laize <> '' then 'Laize : ' || v_laize end,
    case when v_besoin <> '' then 'Besoin : ' || v_besoin || ' m' end,
    case when v_note <> '' then 'Note : ' || v_note end
  );

  perform public.notifier_roles(
    array['magasin']::app_role[],
    'stock',
    v_titre,
    v_corps,
    '/besoin?tab=sorties'
  );

  return new;
end;
$$;

drop trigger if exists trg_notify_magasin_besoin_tissu_after on public.tache_details;
create trigger trg_notify_magasin_besoin_tissu_after
  after insert or update on public.tache_details
  for each row execute function public.trg_notify_magasin_besoin_tissu();
