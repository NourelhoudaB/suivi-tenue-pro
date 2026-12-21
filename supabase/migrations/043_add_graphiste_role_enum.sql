-- =====================================================================
-- 043 – Ajout du rôle 'graphiste' à l'enum app_role
--       (doit être appliqué avant 044 qui utilise la valeur 'graphiste')
-- =====================================================================

alter type app_role add value if not exists 'graphiste';
