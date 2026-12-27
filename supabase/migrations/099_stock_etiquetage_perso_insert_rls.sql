-- ============================================================================
-- Migration 099 : Autoriser Stock et Étiquetage à envoyer en personnalisation
-- (Broderie / DTF) via INSERT sur taches_jour + tache_details
-- ============================================================================

drop policy if exists taches_jour_stock_perso_insert on public.taches_jour;
create policy taches_jour_stock_perso_insert on public.taches_jour
  for insert to authenticated
  with check (
    public.has_any_role(array['admin','responsable','responsable_stock']::app_role[])
    and role_cible in ('responsable_broderie'::app_role, 'responsable_impression'::app_role)
    and circuit_perso = 'stock'
  );

drop policy if exists tache_details_stock_perso_insert on public.tache_details;
create policy tache_details_stock_perso_insert on public.tache_details
  for insert to authenticated
  with check (
    public.has_any_role(array['admin','responsable','responsable_stock']::app_role[])
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible in ('responsable_broderie'::app_role, 'responsable_impression'::app_role)
        and t.circuit_perso = 'stock'
    )
  );

drop policy if exists taches_jour_etiquetage_perso_insert on public.taches_jour;
create policy taches_jour_etiquetage_perso_insert on public.taches_jour
  for insert to authenticated
  with check (
    public.has_role('etiquetage'::app_role)
    and role_cible in ('responsable_broderie'::app_role, 'responsable_impression'::app_role)
    and circuit_perso = 'semi_fini'
  );

drop policy if exists tache_details_etiquetage_perso_insert on public.tache_details;
create policy tache_details_etiquetage_perso_insert on public.tache_details
  for insert to authenticated
  with check (
    public.has_role('etiquetage'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible in ('responsable_broderie'::app_role, 'responsable_impression'::app_role)
        and t.circuit_perso = 'semi_fini'
    )
  );
