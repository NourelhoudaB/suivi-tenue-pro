-- ============================================================================
-- Migration 101 : 4 correctifs ciblés uniquement
--   1. responsable_impression : affecter/réaffecter tâche DTF non démarrée -> presse_1/2/3
--   2. traceur : modifier modele, titre (et nature_production) sur ses tâches traceur
--   3. historique : ajouter FK historique_user_id_fkey -> profiles(id) (0 orphelin vérifié)
--   4. user_roles : retirer uniquement le rôle parasite 'commercial' sur
--      magasin@tenuepro.tn, rd@tenuepro.tn et agent-impression@tenuepro.tn
-- ============================================================================

-- 1 & 2. Adapter taches_jour_before()
create or replace function public.taches_jour_before()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allow_presse_assign boolean := false;
  v_allow_traceur_meta boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.statut = 'en_cours' and new.started_at is null then
      new.started_at := now();
    elsif new.statut = 'termine' then
      new.started_at := coalesce(new.started_at, now());
      new.finished_at := coalesce(new.finished_at, now());
    end if;
    return new;
  end if;

  if new.role_cible is distinct from old.role_cible and old.statut <> 'a_faire' then
    raise exception 'Impossible de changer le poste cible une fois la tâche démarrée (pas de saut d''étape)';
  end if;

  if auth.uid() is not null and not is_manager() then
    -- 1. Responsable Impression : affectation/réaffectation d'une tâche DTF non démarrée vers presse_1/2/3 uniquement
    v_allow_presse_assign :=
      has_role('responsable_impression'::app_role)
      and old.statut = 'a_faire'
      and old.role_cible in ('responsable_impression'::app_role, 'presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
      and new.role_cible in ('presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
      and new.presse_assignee = new.role_cible::text;

    -- 2. Traceur : modification de modele, titre (et nature_production) sur ses propres tâches traceur uniquement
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
$$;

-- 3. Clé étrangère historique.user_id -> profiles.id (sans supprimer aucune ligne)
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.historique'::regclass
      and conname = 'historique_user_id_fkey'
  ) then
    alter table public.historique
      add constraint historique_user_id_fkey
      foreign key (user_id) references public.profiles(id) on delete set null;
  end if;
end $$;

create index if not exists idx_historique_user_id on public.historique (user_id);

-- 4. Retirer uniquement le rôle 'commercial' sur magasin@, rd@ et agent-impression@
delete from public.user_roles ur
using auth.users u
where ur.user_id = u.id
  and ur.role = 'commercial'::app_role
  and u.email in (
    'magasin@tenuepro.tn',
    'rd@tenuepro.tn',
    'agent-impression@tenuepro.tn'
  );

-- Recharger le cache PostgREST pour la nouvelle relation historique -> profiles
notify pgrst, 'reload schema';
