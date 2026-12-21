-- 042 : Permettre au Traceur de lire les tâches Matelassage (et leur nb_plis)
-- Symétrique à la politique existante qui autorise Matelassage à lire Traceur.

drop policy if exists taches_jour_traceur_matelassage_select on taches_jour;
create policy taches_jour_traceur_matelassage_select on taches_jour
  for select to authenticated
  using (has_role('traceur') and role_cible = 'matelassage');

drop policy if exists tache_details_traceur_matelassage_select on tache_details;
create policy tache_details_traceur_matelassage_select on tache_details
  for select to authenticated
  using (
    has_role('traceur') and exists (
      select 1 from taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = 'matelassage'
    )
  );
