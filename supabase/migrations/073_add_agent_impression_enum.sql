-- =====================================================================
-- 073 – Ajouter le rôle 'agent_impression' à l'enum app_role
--       (séparé dans sa propre migration/transaction Postgres)
-- =====================================================================
alter type public.app_role add value if not exists 'agent_impression';
