-- =====================================================================
-- 050 – Ajout du rôle 'magasin' (Magasin Matières & Besoins) à app_role
-- =====================================================================

alter type app_role add value if not exists 'magasin';
