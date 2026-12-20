-- =====================================================================
-- 029 – Ajout des nouveaux rôles à l'enum app_role :
--       ordo, chef_chaine_1, chef_chaine_2
-- =====================================================================

alter type app_role add value if not exists 'ordo';
alter type app_role add value if not exists 'chef_chaine_1';
alter type app_role add value if not exists 'chef_chaine_2';
