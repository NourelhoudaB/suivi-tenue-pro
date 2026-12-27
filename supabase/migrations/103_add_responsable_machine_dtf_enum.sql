-- =====================================================================
-- 103 – Ajout du rôle responsable_machine_dtf à public.app_role
--       (transaction séparée obligatoire pour ALTER TYPE ... ADD VALUE)
-- =====================================================================

alter type public.app_role add value if not exists 'responsable_machine_dtf';
