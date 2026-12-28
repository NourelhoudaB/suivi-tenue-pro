-- =====================================================================
-- 109 – Autoriser INSERT (upsert) sur tache_details pour Presses 1/2/3
--       et Responsable Impression (nécessaire pour noter logos reçus
--       et valider/lancer tirage même si assigne_a est déjà renseigné)
-- =====================================================================

drop policy if exists tache_details_presses_insert on public.tache_details;
create policy tache_details_presses_insert on public.tache_details
  for insert to authenticated
  with check (
    exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          (public.has_role('presse_1'::public.app_role) and (t.role_cible = 'presse_1'::public.app_role or t.presse_assignee = 'presse_1'))
          or (public.has_role('presse_2'::public.app_role) and (t.role_cible = 'presse_2'::public.app_role or t.presse_assignee = 'presse_2'))
          or (public.has_role('presse_3'::public.app_role) and (t.role_cible = 'presse_3'::public.app_role or t.presse_assignee = 'presse_3'))
        )
    )
  );

drop policy if exists tache_details_resp_impression_presses_insert on public.tache_details;
create policy tache_details_resp_impression_presses_insert on public.tache_details
  for insert to authenticated
  with check (
    public.has_role('responsable_impression'::public.app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.role_cible = any (array['responsable_impression', 'presse_1', 'presse_2', 'presse_3']::public.app_role[])
          or t.presse_assignee = any (array['presse_1', 'presse_2', 'presse_3']::text[])
        )
    )
  );
