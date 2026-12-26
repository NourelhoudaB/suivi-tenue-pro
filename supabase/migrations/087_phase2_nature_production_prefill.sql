-- =====================================================================
-- 087 – Phase 2 : Préremplissage automatique de nature_production
--   pour Traceur, Matelassage et Coupe (reassort_stock / personnalisee / mixte)
--   - Hérite de la tâche parente si présente (Traceur -> Matelassage -> Coupe)
--   - Sinon déduit depuis commande_lignes de la commande liée
--   - Backfill non destructif sur les tâches Traceur/Coupe existantes
-- =====================================================================

create or replace function public.infer_commande_nature_production(p_commande_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  with counts as (
    select
      count(*) filter (where type_ligne = 'standard') as std_cnt,
      count(*) filter (where coalesce(type_ligne, 'personnalise') <> 'standard') as perso_cnt
    from public.commande_lignes
    where commande_id = p_commande_id
  )
  select case
    when std_cnt > 0 and perso_cnt > 0 then 'mixte'
    when std_cnt > 0 and perso_cnt = 0 then 'reassort_stock'
    when perso_cnt > 0 then 'personnalisee'
    else null
  end
  from counts;
$$;

create or replace function public.trg_taches_jour_prefill_nature()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent_nature text;
begin
  if new.role_cible not in ('traceur', 'matelassage', 'coupe') then
    return new;
  end if;

  if new.nature_production is not null then
    return new;
  end if;

  if new.tache_parent_id is not null then
    select nature_production into v_parent_nature
    from public.taches_jour
    where id = new.tache_parent_id;
    if v_parent_nature is not null then
      new.nature_production := v_parent_nature;
      return new;
    end if;
  end if;

  if new.commande_id is not null then
    new.nature_production := public.infer_commande_nature_production(new.commande_id);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_taches_jour_prefill_nature on public.taches_jour;
create trigger trg_taches_jour_prefill_nature
  before insert on public.taches_jour
  for each row
  execute function public.trg_taches_jour_prefill_nature();

-- Backfill non destructif des tâches Traceur / Matelassage / Coupe existantes sans nature_production
update public.taches_jour t
set nature_production = coalesce(
  case when (select td.extras->>'reassort_stock' from public.tache_details td where td.tache_id = t.id) = '1'
       then 'reassort_stock' end,
  public.infer_commande_nature_production(t.commande_id)
)
where t.role_cible in ('traceur', 'matelassage', 'coupe')
  and t.nature_production is null
  and (
    t.commande_id is not null
    or exists (
      select 1 from public.tache_details td
      where td.tache_id = t.id and td.extras->>'reassort_stock' = '1'
    )
  );
