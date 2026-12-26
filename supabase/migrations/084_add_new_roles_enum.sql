-- =====================================================================
-- 084 – Phase 1 (part 1) : Ajout des nouveaux rôles à app_role
--       (presse_1, presse_2, presse_3, finition, finance)
--       agent_impression est conservé intact pour l'historique.
-- =====================================================================

alter type public.app_role add value if not exists 'presse_1';
alter type public.app_role add value if not exists 'presse_2';
alter type public.app_role add value if not exists 'presse_3';
alter type public.app_role add value if not exists 'finition';
alter type public.app_role add value if not exists 'finance';
