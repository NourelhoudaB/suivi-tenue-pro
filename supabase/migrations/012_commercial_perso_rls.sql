-- =====================================================================
-- 012 – Autoriser le rôle commercial à créer la fiche Traceur initiale
--       lors de l'enregistrement d'une commande personnalisée
-- =====================================================================

drop policy if exists taches_jour_commercial_insert on taches_jour;
create policy taches_jour_commercial_insert on taches_jour for insert to authenticated
  with check (has_role('commercial') and role_cible = 'traceur');

drop policy if exists taches_jour_commercial_select on taches_jour;
create policy taches_jour_commercial_select on taches_jour for select to authenticated
  using (has_role('commercial') and created_by = auth.uid());

drop policy if exists tache_details_commercial_insert on tache_details;
create policy tache_details_commercial_insert on tache_details for insert to authenticated
  with check (
    has_role('commercial') and exists (
      select 1 from taches_jour t where t.id = tache_details.tache_id and t.created_by = auth.uid()
    )
  );

drop policy if exists task_images_commercial_insert on task_images;
create policy task_images_commercial_insert on task_images for insert to authenticated
  with check (has_role('commercial'));
