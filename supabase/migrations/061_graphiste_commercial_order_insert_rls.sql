-- =====================================================================
-- 061 – Corriger l'insertion de commande par Commercial & Graphiste :
--   1. Autoriser graphiste à insérer les tâches initiales (Picage / DTF /
--      Modéliste / Traceur) dans taches_jour et tache_details.
--   2. Autoriser graphiste à mettre à jour la fiche client (téléphone).
-- =====================================================================

drop policy if exists taches_jour_commercial_insert on public.taches_jour;
create policy taches_jour_commercial_insert on public.taches_jour
  for insert to authenticated
  with check (
    public.has_any_role(array['commercial', 'graphiste']::app_role[])
    and role_cible in (
      'modeliste'::app_role,
      'traceur'::app_role,
      'responsable_picage'::app_role,
      'responsable_impression'::app_role
    )
  );

drop policy if exists tache_details_commercial_insert on public.tache_details;
create policy tache_details_commercial_insert on public.tache_details
  for insert to authenticated
  with check (
    public.has_any_role(array['commercial', 'graphiste']::app_role[])
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.created_by = (select auth.uid())
    )
  );

drop policy if exists clients_maj on public.clients;
create policy clients_maj on public.clients
  for update to authenticated
  using (public.has_any_role(array['admin', 'responsable', 'ordo', 'commercial', 'graphiste']::app_role[]))
  with check (public.has_any_role(array['admin', 'responsable', 'ordo', 'commercial', 'graphiste']::app_role[]));
