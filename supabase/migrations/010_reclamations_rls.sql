-- =====================================================================
-- 010 – RLS, Grants et Realtime pour Patch 2 (Réclamations + user_roles)
-- =====================================================================

do $$
declare t text;
begin
  foreach t in array array['user_roles','sous_traitants','restes_stock','reclamations','reclamation_lignes']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- user_roles : lecture pour utilisateurs actifs, écriture admin uniquement
create policy user_roles_select on user_roles for select to authenticated using (my_role() is not null);
create policy user_roles_admin on user_roles for all to authenticated using (has_role('admin')) with check (has_role('admin'));

-- sous_traitants : lecture pour tous actifs ; écriture admin/responsable
create policy sous_traitants_select on sous_traitants for select to authenticated using (my_role() is not null);
create policy sous_traitants_manager on sous_traitants for all to authenticated using (is_manager()) with check (is_manager());

-- restes_stock : lecture tous actifs ; gestion admin/responsable/magasin/etiquetage
create policy restes_select on restes_stock for select to authenticated using (my_role() is not null);
create policy restes_write on restes_stock for all to authenticated
  using (has_any_role(array['admin','responsable','magasin_expedition','etiquetage']::app_role[]))
  with check (has_any_role(array['admin','responsable','magasin_expedition','etiquetage']::app_role[]));

-- reclamations :
--   * lecture : tous les utilisateurs actifs
--   * création : etiquetage, responsable, admin, commercial, magasin_expedition
--   * édition : etiquetage, responsable, admin
--   * suppression : admin, responsable
create policy reclamations_select on reclamations for select to authenticated using (my_role() is not null);
create policy reclamations_insert on reclamations for insert to authenticated
  with check (has_any_role(array['admin','responsable','etiquetage','commercial','magasin_expedition']::app_role[]));
create policy reclamations_update on reclamations for update to authenticated
  using (has_any_role(array['admin','responsable','etiquetage']::app_role[]))
  with check (has_any_role(array['admin','responsable','etiquetage']::app_role[]));
create policy reclamations_delete on reclamations for delete to authenticated using (is_manager());

-- reclamation_lignes : mêmes droits que reclamations
create policy reclamation_lignes_select on reclamation_lignes for select to authenticated using (my_role() is not null);
create policy reclamation_lignes_insert on reclamation_lignes for insert to authenticated
  with check (has_any_role(array['admin','responsable','etiquetage','commercial','magasin_expedition']::app_role[]));
create policy reclamation_lignes_update on reclamation_lignes for update to authenticated
  using (has_any_role(array['admin','responsable','etiquetage']::app_role[]))
  with check (has_any_role(array['admin','responsable','etiquetage']::app_role[]));
create policy reclamation_lignes_delete on reclamation_lignes for delete to authenticated
  using (has_any_role(array['admin','responsable','etiquetage']::app_role[]));

-- Grants
grant select, insert, update, delete on
  user_roles, sous_traitants, restes_stock, reclamations, reclamation_lignes
to authenticated;
grant usage, select on sequence reclamation_seq to authenticated;

-- Realtime
do $$
declare t text;
begin
  foreach t in array array['reclamations','reclamation_lignes','sous_traitants','restes_stock','user_roles']
  loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
