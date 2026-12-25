-- =====================================================================
-- 077 – Mission du jour :
--   1. Case à cocher "Ajouter aussi au compte R&D & Chaîne Express"
--      (colonne inclure_rd_express sur missions_jour)
--   2. Lien de notification vers la page dédiée /mission-du-jour
--      + filtrage des notifications R&D / Chaîne Express selon la case
-- =====================================================================

alter table public.missions_jour
  add column if not exists inclure_rd_express boolean not null default false;

create index if not exists idx_missions_jour_rd_express
  on public.missions_jour (date desc, priorite_rang asc)
  where inclure_rd_express = true;

create or replace function public.trg_notify_mission_jour()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text;
  v_titre text;
  v_msg text;
  v_date_fr text;
  v_is_new boolean := (tg_op = 'INSERT');
  r record;
begin
  -- Ne notifier que lorsque la priorité est active ('en_cours')
  if new.statut <> 'en_cours' then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.statut = 'en_cours'
       and new.priorite_rang is not distinct from old.priorite_rang
       and new.objectif is not distinct from old.objectif
       and new.date is not distinct from old.date
       and new.commande_ref is not distinct from old.commande_ref
       and new.client_nom is not distinct from old.client_nom
       and new.inclure_rd_express is not distinct from old.inclure_rd_express then
      return new;
    end if;
  end if;

  v_ref := coalesce(nullif(trim(new.commande_ref), ''), 'Commande prioritaire');
  v_date_fr := to_char(new.date, 'DD/MM/YYYY');

  v_titre := (case when v_is_new then '🎯 Priorité #' else '🎯 Priorité MAJ #' end)
    || new.priorite_rang::text || ' — ' || v_ref
    || case when coalesce(trim(new.client_nom), '') <> '' then ' · ' || trim(new.client_nom) else '' end;

  v_msg := 'Date : ' || v_date_fr
    || case when coalesce(trim(new.objectif), '') <> '' then ' · ' || left(trim(new.objectif), 200) else '' end
    || case when coalesce(trim(new.created_by_nom), '') <> '' then ' (par ' || trim(new.created_by_nom) || ')' else '' end;

  for r in
    select id, role
    from public.profiles
    where actif = true
      and (
        role not in ('rd', 'responsable_rd_express')
        or new.inclure_rd_express = true
      )
  loop
    perform public.notifier(r.id, 'priorite', v_titre, v_msg, '/mission-du-jour');
  end loop;

  return new;
end;
$$;

revoke execute on function public.trg_notify_mission_jour() from public, anon, authenticated;

drop trigger if exists trg_notify_mission_jour_after on public.missions_jour;
create trigger trg_notify_mission_jour_after
  after insert or update on public.missions_jour
  for each row execute function public.trg_notify_mission_jour();
