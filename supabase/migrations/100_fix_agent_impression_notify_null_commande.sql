-- ============================================================================
-- Migration 100 : Corriger trg_agent_impression_notify() quand commande_id est NULL
-- Évite l'erreur Postgres 55000 : record "v_cmd" is not assigned yet
-- ============================================================================

create or replace function public.trg_agent_impression_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := coalesce(new.titre, 'Commande');
  v_client text := '';
  v_qte int;
  v_is_agent_action boolean;
begin
  if new.role_cible not in ('agent_impression'::app_role, 'responsable_impression'::app_role) then
    return new;
  end if;

  if new.commande_id is not null then
    select coalesce(c.reference, new.titre, 'Commande'), coalesce(cl.nom, '')
      into v_ref, v_client
    from public.commandes c
    left join public.clients cl on cl.id = c.client_id
    where c.id = new.commande_id;

    v_ref := coalesce(v_ref, new.titre, 'Commande');
    v_client := coalesce(v_client, '');
  end if;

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
