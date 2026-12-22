-- =====================================================================
-- 057 – Routage des manques stock vers Ordo (au lieu du Traceur direct)
--       Ordo décide : Appel fournisseur (qté), Réassort -> Traceur,
--       Envoi à un Modéliste spécifique, ou Autre décision.
-- =====================================================================

create table if not exists public.demandes_manque_ordo (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid references public.commandes(id) on delete set null,
  commande_ligne_id uuid references public.commande_lignes(id) on delete set null,
  commande_ref text not null default '',
  client_nom text not null default '',
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  qte_commandee integer not null default 0 check (qte_commandee >= 0),
  qte_reservee integer not null default 0 check (qte_reservee >= 0),
  qte_manquante integer not null check (qte_manquante > 0),
  statut text not null default 'en_attente'
    check (statut in ('en_attente', 'fournisseur', 'reassort_traceur', 'envoye_modeliste', 'autre')),
  qte_decision integer check (qte_decision is null or qte_decision > 0),
  decision_note text not null default '',
  assigned_modeliste_id uuid references public.profiles(id) on delete set null,
  tache_creee_id uuid references public.taches_jour(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_demandes_manque_ordo_statut on public.demandes_manque_ordo (statut, created_at desc);
create index if not exists idx_demandes_manque_ordo_cmd on public.demandes_manque_ordo (commande_id) where commande_id is not null;

drop trigger if exists trg_demandes_manque_ordo_updated on public.demandes_manque_ordo;
create trigger trg_demandes_manque_ordo_updated
  before update on public.demandes_manque_ordo
  for each row execute function public.set_updated_at();

alter table public.demandes_manque_ordo enable row level security;

drop policy if exists demandes_manque_ordo_select on public.demandes_manque_ordo;
create policy demandes_manque_ordo_select on public.demandes_manque_ordo for select to authenticated
  using (public.my_role() is not null);

drop policy if exists demandes_manque_ordo_insert on public.demandes_manque_ordo;
create policy demandes_manque_ordo_insert on public.demandes_manque_ordo for insert to authenticated
  with check (public.has_any_role(array['responsable_stock', 'ordo', 'responsable']::app_role[]));

drop policy if exists demandes_manque_ordo_update on public.demandes_manque_ordo;
create policy demandes_manque_ordo_update on public.demandes_manque_ordo for update to authenticated
  using (public.has_any_role(array['ordo', 'responsable']::app_role[]))
  with check (public.has_any_role(array['ordo', 'responsable']::app_role[]));

grant select, insert, update on public.demandes_manque_ordo to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'demandes_manque_ordo'
  ) then
    alter publication supabase_realtime add table public.demandes_manque_ordo;
  end if;
end $$;

create or replace function public.trg_notify_ordo_manque()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_titre text;
  v_corps text;
begin
  if tg_op = 'INSERT' then
    v_titre := '⚠ Manque stock à arbitrer (Ordo) : ' || new.article || ' — ' || new.qte_manquante::text || ' pcs';
    v_corps := concat_ws(' · ',
      case when new.commande_ref <> '' then 'Cmd ' || new.commande_ref end,
      case when new.client_nom <> '' then new.client_nom end,
      new.article || case when new.couleur <> '' then ' ' || new.couleur else '' end || case when new.taille <> '' then ' T.' || new.taille else '' end,
      'Manque : ' || new.qte_manquante::text || ' pcs' || case when new.qte_reservee > 0 then ' (' || new.qte_reservee::text || '/' || new.qte_commandee::text || ' réservées)' else '' end
    );
    perform public.notifier_roles(
      array['ordo', 'responsable']::app_role[],
      'alerte',
      v_titre,
      v_corps,
      '/plan-du-jour'
    );
    if new.commande_id is not null then
      perform public.record_last_update(
        new.commande_id,
        null,
        'Stock : manque de ' || new.qte_manquante::text || ' pcs (' || new.article || ') envoyé au service Ordo pour décision'
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notify_ordo_manque_after on public.demandes_manque_ordo;
create trigger trg_notify_ordo_manque_after
  after insert on public.demandes_manque_ordo
  for each row execute function public.trg_notify_ordo_manque();
