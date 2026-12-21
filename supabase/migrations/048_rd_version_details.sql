-- =====================================================================
-- 048 – Détails techniques structurés (tissu, couleur, tailles, patron, fichier)
--       sur rd_collection_versions pour le Responsable R&D
-- =====================================================================

alter table rd_collection_versions
  add column if not exists details jsonb not null default '{}'::jsonb;
