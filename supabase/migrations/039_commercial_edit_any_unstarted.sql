-- 039: Autoriser tout compte Commercial à modifier une commande tant qu'elle n'est ni dispatchée ni démarrée
create or replace function public.commande_editable_by_commercial(p_commande_id uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_statut text;
  v_chaine text;
begin
  if p_commande_id is null then
    return false;
  end if;
  if not public.has_role('commercial') then
    return false;
  end if;

  select statut::text, chaine_production
    into v_statut, v_chaine
  from public.commandes
  where id = p_commande_id;

  if not found then
    return false;
  end if;

  -- Non dispatchée (aucune chaîne choisie, aucune tâche assignée)
  if v_chaine is not null and btrim(v_chaine) <> '' then
    return false;
  end if;
  if exists (
    select 1 from public.taches_jour t
    where t.commande_id = p_commande_id
      and t.assigne_a is not null
  ) then
    return false;
  end if;

  -- Aucun état en cours / aucune étape démarrée
  if coalesce(v_statut, 'a_faire') <> 'a_faire' then
    return false;
  end if;
  if exists (
    select 1 from public.taches_jour t
    where t.commande_id = p_commande_id
      and (t.statut <> 'a_faire' or t.started_at is not null)
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.commande_lignes l
    where l.commande_id = p_commande_id
      and (l.expedie = true or l.statut_ligne in ('reserve', 'disponible', 'livre'))
  ) then
    return false;
  end if;

  return true;
end;
$$;
