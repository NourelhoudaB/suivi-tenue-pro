-- =====================================================================
-- 013 – Rôle Modéliste, enchaînement Modéliste -> Traceur, upload .plt,
--       fix RLS Démarrer/Terminer (tache_details insert + multi-rôles),
--       et droits Commercial nouvelle commande
-- =====================================================================

-- 1. Nouveau rôle : modeliste (avant traceur)
alter type app_role add value if not exists 'modeliste' before 'traceur';
