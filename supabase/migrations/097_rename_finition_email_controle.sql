-- ============================================================
-- 097 : Changer l'email du compte Contrôle en controle@tenuepro.tn
-- ============================================================

update auth.users
set email = 'controle@tenuepro.tn',
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"email":"controle@tenuepro.tn","full_name":"Contrôle"}'::jsonb,
    updated_at = now()
where id = 'a0000000-0000-0000-0000-000000000029';

update auth.identities
set identity_data = coalesce(identity_data, '{}'::jsonb) || '{"email":"controle@tenuepro.tn"}'::jsonb,
    updated_at = now()
where user_id = 'a0000000-0000-0000-0000-000000000029';
