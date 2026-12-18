-- =====================================================================
-- 023 – Ajout des nouveaux rôles à l'enum app_role
-- =====================================================================

alter type app_role add value if not exists 'responsable_stock';
alter type app_role add value if not exists 'responsable_impression';
alter type app_role add value if not exists 'responsable_picage';
alter type app_role add value if not exists 'responsable_broderie';
