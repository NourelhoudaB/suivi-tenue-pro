-- ============================================================
-- 093 : RPC SECURITY DEFINER pour marquer le retour Étiquetage
-- ("Prêt à coudre (imprimé)" / "Prêt à coudre (brodé)") depuis
-- Presse 1, 2, 3, Impression ou Broderie sans blocage RLS.
-- + Autoriser Responsable Impression à envoyer vers Presse 1/2/3.
-- ============================================================

create or replace function public.marquer_retour_etiquetage_perso(
  p_tache_id uuid,
  p_retour_etat text
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent_id uuid;
  v_commande_id uuid;
  v_updated int := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise';
  end if;

  if not public.has_any_role(array[
    'admin'::app_role,
    'responsable'::app_role,
    'ordo'::app_role,
    'presse_1'::app_role,
    'presse_2'::app_role,
    'presse_3'::app_role,
    'responsable_impression'::app_role,
    'agent_impression'::app_role,
    'responsable_broderie'::app_role,
    'responsable_picage'::app_role
  ]) then
    raise exception 'Rôle non autorisé pour mettre à jour le retour étiquetage';
  end if;

  select tache_parent_id, commande_id
    into v_parent_id, v_commande_id
  from public.taches_jour
  where id = p_tache_id;

  if v_parent_id is not null then
    update public.taches_jour
       set etiquetage_retour_etat = p_retour_etat
     where id = v_parent_id
       and role_cible = 'etiquetage';
    get diagnostics v_updated = row_count;
  end if;

  if v_updated = 0 and v_commande_id is not null then
    update public.taches_jour
       set etiquetage_retour_etat = p_retour_etat
     where commande_id = v_commande_id
       and role_cible = 'etiquetage';
    get diagnostics v_updated = row_count;
  end if;

  return v_updated;
end;
$$;

grant execute on function public.marquer_retour_etiquetage_perso(uuid, text) to authenticated;

-- Permettre aussi à Responsable Impression d'envoyer une tâche vers Presse 1, 2 ou 3
drop policy if exists taches_jour_resp_impression_to_agent_insert on public.taches_jour;
create policy taches_jour_resp_impression_to_agent_insert on public.taches_jour
  for insert to authenticated
  with check (
    public.has_role('responsable_impression'::app_role)
    and role_cible in ('agent_impression'::app_role, 'presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
  );

drop policy if exists tache_details_resp_impression_to_agent_insert on public.tache_details;
create policy tache_details_resp_impression_to_agent_insert on public.tache_details
  for insert to authenticated
  with check (
    public.has_role('responsable_impression'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible in ('agent_impression'::app_role, 'presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
    )
  );
