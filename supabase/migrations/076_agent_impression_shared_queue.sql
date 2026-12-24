-- =====================================================================
-- 076 – Agent Impression : accès direct à la file Impression (DTF)
--       (taches_jour role_cible in ('agent_impression', 'responsable_impression'))
--       + alerte automatique Responsable Stock quand Agent Impression clique Fin
-- =====================================================================

drop policy if exists taches_jour_agent_impression_select on public.taches_jour;
create policy taches_jour_agent_impression_select on public.taches_jour
  for select to authenticated
  using (
    public.has_role('agent_impression'::app_role)
    and role_cible = any (array['agent_impression'::app_role, 'responsable_impression'::app_role])
  );

drop policy if exists taches_jour_agent_impression_update on public.taches_jour;
create policy taches_jour_agent_impression_update on public.taches_jour
  for update to authenticated
  using (
    public.has_role('agent_impression'::app_role)
    and role_cible = any (array['agent_impression'::app_role, 'responsable_impression'::app_role])
  )
  with check (
    public.has_role('agent_impression'::app_role)
    and role_cible = any (array['agent_impression'::app_role, 'responsable_impression'::app_role])
  );

drop policy if exists tache_details_agent_impression_select on public.tache_details;
create policy tache_details_agent_impression_select on public.tache_details
  for select to authenticated
  using (
    public.has_role('agent_impression'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = any (array['agent_impression'::app_role, 'responsable_impression'::app_role])
    )
  );

drop policy if exists tache_details_agent_impression_update on public.tache_details;
create policy tache_details_agent_impression_update on public.tache_details
  for update to authenticated
  using (
    public.has_role('agent_impression'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = any (array['agent_impression'::app_role, 'responsable_impression'::app_role])
    )
  )
  with check (
    public.has_role('agent_impression'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = any (array['agent_impression'::app_role, 'responsable_impression'::app_role])
    )
  );

-- Mettre à jour le trigger pour alerter Responsable Stock lorsque Agent Impression termine
-- une tâche (qu'elle soit ciblée agent_impression ou responsable_impression)
create or replace function public.trg_agent_impression_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cmd record;
  v_ref text;
  v_client text;
  v_qte int;
  v_is_agent_action boolean;
begin
  if new.role_cible not in ('agent_impression'::app_role, 'responsable_impression'::app_role) then
    return new;
  end if;

  if new.commande_id is not null then
    select c.reference, cl.nom as client_nom
      into v_cmd
    from public.commandes c
    left join public.clients cl on cl.id = c.client_id
    where c.id = new.commande_id;
  end if;

  v_ref := coalesce(v_cmd.reference, new.titre, 'Commande');
  v_client := coalesce(v_cmd.client_nom, '');
  v_is_agent_action := (new.role_cible = 'agent_impression'::app_role) or public.has_role('agent_impression'::app_role);

  if tg_op = 'INSERT' and new.role_cible = 'agent_impression'::app_role then
    perform public.notifier_roles(
      array['agent_impression']::app_role[],
      'impression',
      '🖨 Nouvelle commande à imprimer · ' || v_ref,
      coalesce(nullif(v_client, '') || ' — ', '') || coalesce(new.titre, new.modele, 'Impression'),
      '/etape/agent-impression'
    );
  elsif tg_op = 'UPDATE' and old.statut <> 'termine' and new.statut = 'termine' and v_is_agent_action then
    select coalesce(quantite_prevue, 0) into v_qte
    from public.tache_details
    where tache_id = new.id;

    perform public.notifier_roles(
      array['responsable_stock', 'ordo', 'responsable']::app_role[],
      'impression_terminee',
      '🖨 Impression terminée — À préparer : ' || v_ref,
      coalesce(nullif(v_client, '') || ' · ', '')
        || coalesce(new.titre, new.modele, 'Article')
        || case when coalesce(v_qte, 0) > 0 then ' (' || v_qte || ' pcs)' else '' end
        || ' — Impression finie par Agent Impression, prête à préparer au stock.',
      '/suivi-commandes'
    );

    perform public.record_last_update(
      new.commande_id,
      new.id,
      'Agent Impression : impression terminée → Responsable Stock alerté pour préparation'
    );
  end if;

  return new;
end;
$$;

revoke all on function public.trg_agent_impression_notify() from public, anon, authenticated;
