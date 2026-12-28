-- =====================================================================
-- 108 – Dispatch strict vers les Presses (Presse 1 / 2 / 3)
--   1. Aucune création de tâche ne peut contourner Responsable Impression
--      pour atterrir directement dans un compte Presse (sauf dispatch
--      volontaire par Responsable Impression).
--   2. Autoriser Responsable Impression à retirer / annuler un dispatch
--      (retour de presse_1/2/3 vers responsable_impression, presse_assignee = null)
--      tant que la tâche n'est pas terminée.
--   3. Restreindre le compte historique agent_impression aux seules tâches
--      explicitement ciblées agent_impression (ne plus exposer les tâches
--      non dispatchées de responsable_impression).
-- =====================================================================

create or replace function public.taches_jour_before()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_allow_presse_assign boolean := false;
  v_allow_traceur_meta boolean := false;
  v_is_presse_transfer boolean := false;
  v_is_presse_recall boolean := false;
begin
  if tg_op = 'INSERT' then
    -- Garde-fou : aucune tâche créée par un autre poste ne peut atterrir directement
    -- chez Presse 1/2/3 sans dispatch volontaire du Responsable Impression
    if new.role_cible in ('presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
       or new.presse_assignee is not null then
      if auth.uid() is null or not public.has_role('responsable_impression'::app_role) then
        new.role_cible := 'responsable_impression'::app_role;
        new.presse_assignee := null;
      end if;
    end if;

    if new.statut = 'en_cours' and new.started_at is null then
      new.started_at := now();
    elsif new.statut = 'termine' then
      new.started_at := coalesce(new.started_at, now());
      new.finished_at := coalesce(new.finished_at, now());
    end if;
    return new;
  end if;

  v_is_presse_transfer :=
    old.statut <> 'termine'
    and old.role_cible in ('responsable_impression'::app_role, 'presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
    and new.role_cible in ('presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
    and new.presse_assignee = new.role_cible::text;

  v_is_presse_recall :=
    old.statut <> 'termine'
    and (
      old.role_cible in ('presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
      or old.presse_assignee in ('presse_1', 'presse_2', 'presse_3')
    )
    and new.role_cible = 'responsable_impression'::app_role
    and new.presse_assignee is null;

  if new.role_cible is distinct from old.role_cible
     and old.statut <> 'a_faire'
     and not v_is_presse_transfer
     and not v_is_presse_recall then
    raise exception 'Impossible de changer le poste cible une fois la tâche démarrée (pas de saut d''étape)';
  end if;

  if auth.uid() is not null and not is_manager() then
    v_allow_presse_assign :=
      has_role('responsable_impression'::app_role)
      and (v_is_presse_transfer or v_is_presse_recall);

    v_allow_traceur_meta :=
      has_role('traceur'::app_role)
      and old.role_cible = 'traceur'::app_role
      and (old.assigne_a is null or old.assigne_a = auth.uid());

    if (new.date, new.ordre_id, new.commande_id, new.instructions, new.priorite,
        new.ordre_affichage, new.origine, new.tache_parent_id, new.reporte_depuis, new.echeance)
       is distinct from
       (old.date, old.ordre_id, old.commande_id, old.instructions, old.priorite,
        old.ordre_affichage, old.origine, old.tache_parent_id, old.reporte_depuis, old.echeance) then
      raise exception 'Vous pouvez seulement mettre à jour le statut de votre tâche';
    end if;

    if new.role_cible is distinct from old.role_cible and not v_allow_presse_assign then
      raise exception 'Vous pouvez seulement mettre à jour le statut de votre tâche';
    end if;

    if new.presse_assignee is distinct from old.presse_assignee and not v_allow_presse_assign then
      raise exception 'Vous pouvez seulement mettre à jour le statut de votre tâche';
    end if;

    if (new.modele, new.titre) is distinct from (old.modele, old.titre) and not v_allow_traceur_meta then
      raise exception 'Vous pouvez seulement mettre à jour le statut de votre tâche';
    end if;

    if new.assigne_a is distinct from old.assigne_a then
      if not (old.assigne_a is null and new.assigne_a = auth.uid() and has_role(old.role_cible)) then
        raise exception 'Vous ne pouvez pas réassigner cette tâche';
      end if;
    end if;
  end if;

  if new.statut is distinct from old.statut then
    if new.statut = 'en_cours' and new.started_at is null then
      new.started_at := now();
    elsif new.statut = 'termine' then
      new.started_at := coalesce(new.started_at, now());
      new.finished_at := now();
    elsif new.statut in ('a_faire', 'bloque', 'non_fait') then
      new.finished_at := null;
    end if;
  end if;

  return new;
end;
$function$;

-- Restreindre le compte historique agent_impression aux tâches explicitement ciblées agent_impression
drop policy if exists taches_jour_agent_impression_select on public.taches_jour;
create policy taches_jour_agent_impression_select on public.taches_jour
  for select to authenticated
  using (
    public.has_role('agent_impression'::public.app_role)
    and role_cible = 'agent_impression'::public.app_role
  );

drop policy if exists taches_jour_agent_impression_update on public.taches_jour;
create policy taches_jour_agent_impression_update on public.taches_jour
  for update to authenticated
  using (
    public.has_role('agent_impression'::public.app_role)
    and role_cible = 'agent_impression'::public.app_role
  )
  with check (
    public.has_role('agent_impression'::public.app_role)
    and role_cible = 'agent_impression'::public.app_role
  );
