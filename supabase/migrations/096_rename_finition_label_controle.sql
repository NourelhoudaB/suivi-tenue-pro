-- ============================================================
-- 096 : Renommer l'affichage du compte Finition en "Contrôle"
-- (conserve le rôle technique 'finition' et l'email finition@tenuepro.tn
--  pour ne rien casser ni perdre aucune donnée).
-- ============================================================

update public.profiles
set full_name = 'Contrôle'
where id = 'a0000000-0000-0000-0000-000000000029'
   or (role = 'finition' and lower(trim(full_name)) = 'finition');

update auth.users
set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"full_name":"Contrôle"}'::jsonb
where id = 'a0000000-0000-0000-0000-000000000029';
