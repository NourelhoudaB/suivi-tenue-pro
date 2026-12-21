-- =====================================================================
-- 046 – Ajout du rôle 'rd' (R&D Nouvelle Collection) à l'enum app_role
-- =====================================================================

alter type app_role add value if not exists 'rd';
