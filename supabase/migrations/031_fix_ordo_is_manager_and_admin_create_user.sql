-- =====================================================================
-- 031 – Fix Ordo manager permissions (is_manager) & remove old 7-arg
--       admin_create_user overload that conflicted with PostgREST
-- =====================================================================

-- 1. Inclure 'ordo' dans is_manager() pour les RPCs et politiques manager
create or replace function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select has_any_role(array['admin','responsable','ordo']::app_role[])
$$;

-- 2. Supprimer l'ancienne surcharge 7 paramètres d'admin_create_user
--    (l'overload 8 paramètres avec p_must_change_password default false la remplace)
drop function if exists admin_create_user(text, text, text, app_role, text, boolean, app_role[]);
