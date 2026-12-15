-- =====================================================================
-- 007 – RLS, Storage (task-images), Grants et Realtime pour « Plan du jour »
-- =====================================================================

-- 1. Activer RLS sur toutes les nouvelles tables
do $$
declare t text;
begin
  foreach t in array array[
    'taches_jour','tache_details','task_images','comptes_rendus',
    'tache_modeles','regles_workflow','parametres_atelier',
    'catalogue_produits','rapports_journaliers'
  ]
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- 2. taches_jour : managers accès complet ; ouvriers lecture/maj uniquement leurs tâches (ou pool de leur rôle)
create policy taches_jour_manager on taches_jour for all to authenticated
  using (is_manager()) with check (is_manager());

create policy taches_jour_worker_select on taches_jour for select to authenticated
  using (
    my_role() is not null and (
      assigne_a = auth.uid()
      or (assigne_a is null and role_cible = my_role())
    )
  );

create policy taches_jour_worker_update on taches_jour for update to authenticated
  using (
    my_role() is not null and (
      assigne_a = auth.uid()
      or (assigne_a is null and role_cible = my_role())
    )
  )
  with check (
    my_role() is not null and (
      assigne_a = auth.uid()
      or (assigne_a is null and role_cible = my_role())
    )
  );

-- 3. tache_details : managers accès complet ; ouvriers lecture sur leurs tâches + maj nb_plis/lot
create policy tache_details_manager on tache_details for all to authenticated
  using (is_manager()) with check (is_manager());

create policy tache_details_worker_select on tache_details for select to authenticated
  using (exists (
    select 1 from taches_jour t
    where t.id = tache_details.tache_id
      and (t.assigne_a = auth.uid() or (t.assigne_a is null and t.role_cible = my_role()))
  ));

create policy tache_details_worker_update on tache_details for update to authenticated
  using (exists (
    select 1 from taches_jour t
    where t.id = tache_details.tache_id
      and (t.assigne_a = auth.uid() or (t.assigne_a is null and t.role_cible = my_role()))
  ))
  with check (exists (
    select 1 from taches_jour t
    where t.id = tache_details.tache_id
      and (t.assigne_a = auth.uid() or (t.assigne_a is null and t.role_cible = my_role()))
  ));

-- 4. task_images : lecture pour tout utilisateur actif ; insertion par managers ou ouvriers ; suppression managers
create policy task_images_select on task_images for select to authenticated
  using (my_role() is not null);

create policy task_images_manager on task_images for all to authenticated
  using (is_manager()) with check (is_manager());

create policy task_images_worker_insert on task_images for insert to authenticated
  with check (
    my_role() is not null
    and tache_id is not null
    and exists (
      select 1 from taches_jour t
      where t.id = task_images.tache_id
        and (t.assigne_a = auth.uid() or (t.assigne_a is null and t.role_cible = my_role()))
    )
  );

-- 5. comptes_rendus : managers accès complet ; ouvriers lecture/création/maj sur leurs tâches
create policy comptes_rendus_manager on comptes_rendus for all to authenticated
  using (is_manager()) with check (is_manager());

create policy comptes_rendus_worker_select on comptes_rendus for select to authenticated
  using (exists (
    select 1 from taches_jour t
    where t.id = comptes_rendus.tache_id
      and (t.assigne_a = auth.uid() or (t.assigne_a is null and t.role_cible = my_role()))
  ));

create policy comptes_rendus_worker_insert on comptes_rendus for insert to authenticated
  with check (
    created_by = auth.uid()
    and exists (
      select 1 from taches_jour t
      where t.id = comptes_rendus.tache_id
        and (t.assigne_a = auth.uid() or (t.assigne_a is null and t.role_cible = my_role()))
    )
  );

create policy comptes_rendus_worker_update on comptes_rendus for update to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid());

-- 6. tache_modeles, regles_workflow, parametres_atelier, rapports_journaliers, catalogue_produits
create policy tache_modeles_select on tache_modeles for select to authenticated using (my_role() is not null);
create policy tache_modeles_manager on tache_modeles for all to authenticated using (is_manager()) with check (is_manager());

create policy regles_workflow_select on regles_workflow for select to authenticated using (my_role() is not null);
create policy regles_workflow_manager on regles_workflow for all to authenticated using (is_manager()) with check (is_manager());

create policy parametres_select on parametres_atelier for select to authenticated using (my_role() is not null);
create policy parametres_manager on parametres_atelier for all to authenticated using (is_manager()) with check (is_manager());

create policy catalogue_select on catalogue_produits for select to authenticated using (my_role() is not null);
create policy catalogue_manager on catalogue_produits for all to authenticated using (is_manager()) with check (is_manager());

create policy rapports_select on rapports_journaliers for select to authenticated using (my_role() is not null);
create policy rapports_manager on rapports_journaliers for all to authenticated using (is_manager()) with check (is_manager());

-- 7. Bucket Storage « task-images » (public en lecture, upload authentifié, suppression manager)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'task-images', 'task-images', true, 5242880,
  array['image/jpeg','image/png','image/webp','application/pdf']
)
on conflict (id) do nothing;

drop policy if exists "task_images_public_read" on storage.objects;
create policy "task_images_public_read" on storage.objects for select
  using (bucket_id = 'task-images');

drop policy if exists "task_images_auth_upload" on storage.objects;
create policy "task_images_auth_upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'task-images' and my_role() is not null);

drop policy if exists "task_images_auth_update" on storage.objects;
create policy "task_images_auth_update" on storage.objects for update to authenticated
  using (bucket_id = 'task-images' and (is_manager() or owner = auth.uid()))
  with check (bucket_id = 'task-images');

drop policy if exists "task_images_manager_delete" on storage.objects;
create policy "task_images_manager_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'task-images' and (is_manager() or owner = auth.uid()));

-- 8. Privilèges SQL explicites pour authenticated
grant select, insert, update, delete on
  taches_jour, tache_details, task_images, comptes_rendus,
  tache_modeles, regles_workflow, parametres_atelier,
  catalogue_produits, rapports_journaliers
to authenticated;

-- 9. Realtime sur taches_jour, comptes_rendus, tache_details, task_images, rapports_journaliers
do $$
declare t text;
begin
  foreach t in array array['taches_jour','comptes_rendus','tache_details','task_images','rapports_journaliers']
  loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
