-- =====================================================================
-- 071 – Chaîne Express :
--   1. Suivi réception d'après Coupe (rd_express_qte_recue) sur commande_lignes
--   2. Mise en pause d'un article pour donner la priorité à un autre :
--      - état actif sur commande_lignes (rd_express_en_pause, pause_at, motif, pour_ref)
--      - historique structuré rd_express_pauses avec calcul automatique
--        qte_reste_coupe = greatest(0, qte_recue - qte_finie)
--      - notification Ordo / Responsable & mise à jour last_update
--   3. RLS lecture seule des tâches Coupe (taches_jour + tache_details)
--      pour responsable_rd_express afin de voir les articles reçus d'après Coupe
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Colonnes Chaîne Express sur commande_lignes
-- ---------------------------------------------------------------------
alter table public.commande_lignes
  add column if not exists rd_express_qte_recue int not null default 0 check (rd_express_qte_recue >= 0),
  add column if not exists rd_express_en_pause boolean not null default false,
  add column if not exists rd_express_pause_at timestamptz,
  add column if not exists rd_express_pause_motif text not null default '',
  add column if not exists rd_express_pause_pour_ref text not null default '';

create index if not exists idx_commande_lignes_rd_express_pause
  on public.commande_lignes (commande_id)
  where rd_express_en_pause = true;

-- ---------------------------------------------------------------------
-- 2. Table historique des pauses / reprises Chaîne Express
-- ---------------------------------------------------------------------
create table if not exists public.rd_express_pauses (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references public.commandes(id) on delete cascade,
  commande_ligne_id uuid not null references public.commande_lignes(id) on delete cascade,
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  qte_commandee int not null default 0 check (qte_commandee >= 0),
  qte_recue int not null default 0 check (qte_recue >= 0),
  qte_finie int not null default 0 check (qte_finie >= 0),
  qte_reste_coupe int generated always as (greatest(0, qte_recue - qte_finie)) stored,
  priorite_pour_ref text not null default '',
  motif text not null default '',
  statut text not null default 'en_pause' check (statut in ('en_pause', 'reprise')),
  paused_by uuid references public.profiles(id) on delete set null default auth.uid(),
  paused_by_nom text not null default '',
  paused_at timestamptz not null default now(),
  resumed_by uuid references public.profiles(id) on delete set null,
  resumed_at timestamptz
);

create index if not exists idx_rd_express_pauses_commande
  on public.rd_express_pauses (commande_id, paused_at desc);

create index if not exists idx_rd_express_pauses_ligne_active
  on public.rd_express_pauses (commande_ligne_id)
  where statut = 'en_pause';

alter table public.rd_express_pauses enable row level security;

drop policy if exists rd_express_pauses_select on public.rd_express_pauses;
create policy rd_express_pauses_select on public.rd_express_pauses
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists rd_express_pauses_insert on public.rd_express_pauses;
create policy rd_express_pauses_insert on public.rd_express_pauses
  for insert to authenticated
  with check (
    public.has_any_role(array['responsable_rd_express', 'ordo', 'responsable']::app_role[])
  );

drop policy if exists rd_express_pauses_update on public.rd_express_pauses;
create policy rd_express_pauses_update on public.rd_express_pauses
  for update to authenticated
  using (
    public.has_any_role(array['responsable_rd_express', 'ordo', 'responsable']::app_role[])
  )
  with check (
    public.has_any_role(array['responsable_rd_express', 'ordo', 'responsable']::app_role[])
  );

grant select, insert, update on public.rd_express_pauses to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rd_express_pauses'
    ) then
      alter publication supabase_realtime add table public.rd_express_pauses;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Trigger notifications & last_update sur pause / reprise Chaîne Express
-- ---------------------------------------------------------------------
create or replace function public.trg_rd_express_pauses_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cmd record;
  v_prio text;
  v_summary text;
begin
  select c.id, c.reference, cl.nom as client_nom
    into v_cmd
  from public.commandes c
  left join public.clients cl on cl.id = c.client_id
  where c.id = new.commande_id;

  if tg_op = 'INSERT' and new.statut = 'en_pause' then
    v_prio := case
      when coalesce(trim(new.priorite_pour_ref), '') <> '' then ' · priorité : ' || trim(new.priorite_pour_ref)
      else ''
    end;
    v_summary := '⏸ Pause Chaîne Express (' || new.article || ') : '
      || new.qte_recue || ' reçues, '
      || new.qte_finie || ' finies, '
      || new.qte_reste_coupe || ' encore simplement coupées'
      || v_prio;

    perform public.record_last_update(new.commande_id, null, v_summary);

    perform public.notifier_roles(
      array['ordo', 'responsable']::app_role[],
      'pause_express',
      '⏸ Pause Chaîne Express · ' || coalesce(v_cmd.reference, 'Commande'),
      new.article || coalesce(' (' || nullif(new.taille, '') || ')', '')
        || ' — Reçu: ' || new.qte_recue
        || ' · Fini: ' || new.qte_finie
        || ' · Reste coupé: ' || new.qte_reste_coupe || ' pcs'
        || v_prio,
      '/etape/rd-express'
    );
  elsif tg_op = 'UPDATE' and old.statut = 'en_pause' and new.statut = 'reprise' then
    perform public.record_last_update(
      new.commande_id,
      null,
      '▶ Reprise Chaîne Express (' || new.article || ')'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_rd_express_pauses_after on public.rd_express_pauses;
create trigger trg_rd_express_pauses_after
  after insert or update on public.rd_express_pauses
  for each row execute function public.trg_rd_express_pauses_notify();

revoke all on function public.trg_rd_express_pauses_notify() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. RLS lecture seule des tâches Coupe pour responsable_rd_express
-- ---------------------------------------------------------------------
drop policy if exists taches_jour_rd_express_select on public.taches_jour;
create policy taches_jour_rd_express_select on public.taches_jour
  for select to authenticated
  using (
    public.has_role('responsable_rd_express'::app_role)
    and role_cible = any (array['etiquetage'::app_role, 'responsable_rd_express'::app_role, 'coupe'::app_role])
  );

drop policy if exists tache_details_rd_express_select on public.tache_details;
create policy tache_details_rd_express_select on public.tache_details
  for select to authenticated
  using (
    public.has_role('responsable_rd_express'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = any (array['etiquetage'::app_role, 'responsable_rd_express'::app_role, 'coupe'::app_role])
    )
  );
