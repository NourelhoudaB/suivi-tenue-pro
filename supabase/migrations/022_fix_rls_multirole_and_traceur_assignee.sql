-- =====================================================================
-- 022 – Support multi-rôles dans RLS (commande_lignes, stock_matieres)
--       et assignataire par défaut sur modeliste -> traceur
-- =====================================================================

drop policy if exists lignes_maj on commande_lignes;
create policy lignes_maj on commande_lignes for update to authenticated
  using (has_any_role(array['admin','responsable','commercial','magasin_expedition']::app_role[]))
  with check (has_any_role(array['admin','responsable','commercial','magasin_expedition']::app_role[]));

drop policy if exists stock_ecriture on stock_matieres;
create policy stock_ecriture on stock_matieres for all to authenticated
  using (has_any_role(array['admin','responsable','magasin_expedition']::app_role[]))
  with check (has_any_role(array['admin','responsable','magasin_expedition']::app_role[]));

update regles_workflow
   set default_assignee = 'a0000000-0000-0000-0000-000000000009'::uuid
 where from_role = 'modeliste'
   and to_role = 'traceur'
   and exists (select 1 from profiles where id = 'a0000000-0000-0000-0000-000000000009'::uuid and actif = true);
