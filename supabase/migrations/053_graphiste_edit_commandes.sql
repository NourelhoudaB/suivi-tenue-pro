-- =====================================================================
-- 053 – Autoriser aussi le Graphiste à modifier une commande non livrée
-- =====================================================================

create or replace function public.commande_editable_by_commercial(p_commande_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_statut text;
  v_total_lignes int;
  v_expediees int;
begin
  if p_commande_id is null then
    return false;
  end if;
  if not public.has_any_role(array['commercial', 'graphiste']::app_role[]) then
    return false;
  end if;

  select statut::text
    into v_statut
  from public.commandes
  where id = p_commande_id;

  if not found then
    return false;
  end if;

  if coalesce(v_statut, 'a_faire') = 'termine' then
    return false;
  end if;

  select count(*), count(*) filter (where expedie = true)
    into v_total_lignes, v_expediees
  from public.commande_lignes
  where commande_id = p_commande_id;

  if v_total_lignes > 0 and v_expediees >= v_total_lignes then
    return false;
  end if;

  return true;
end;
$$;
