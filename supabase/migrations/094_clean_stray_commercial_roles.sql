-- ============================================================
-- 094 : Nettoyage du rôle parasite 'commercial' dans user_roles
-- sur les nouveaux comptes (Presse 1, Presse 2, Presse 3, Finition, Finance)
-- pour garantir une isolation stricte RLS par poste.
-- ============================================================

delete from public.user_roles ur
using public.profiles p
where ur.user_id = p.id
  and p.role in ('presse_1', 'presse_2', 'presse_3', 'finition', 'finance')
  and ur.role = 'commercial';
