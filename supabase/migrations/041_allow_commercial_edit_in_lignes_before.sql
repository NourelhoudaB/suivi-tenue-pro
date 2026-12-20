-- 041: Autoriser le Commercial à modifier taille/couleur/quantite dans lignes_before()
--      tant que commande_editable_by_commercial(commande_id) est vrai (non dispatchée et non démarrée)
create or replace function public.lignes_before()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and not public.is_manager()
     and not public.commande_editable_by_commercial(new.commande_id) then
    if (new.commande_id, new.modele_id, new.taille, new.couleur, new.quantite)
       is distinct from (old.commande_id, old.modele_id, old.taille, old.couleur, old.quantite) then
      raise exception 'Seul l''état expédié peut être modifié';
    end if;
  end if;
  if new.expedie is distinct from old.expedie then
    new.expedie_at := case when new.expedie then now() end;
    new.expedie_by := case when new.expedie then auth.uid() end;
  end if;
  return new;
end;
$$;
