-- =====================================================================
-- 026 – Retirer le rôle secondaire accidentel 'commercial' ajouté lors
--       de la création des comptes Impression, Picage et Broderie
-- =====================================================================

delete from public.user_roles
where user_id in (
  'a0000000-0000-0000-0000-000000000010'::uuid,
  'a0000000-0000-0000-0000-000000000011'::uuid,
  'a0000000-0000-0000-0000-000000000012'::uuid
)
and role = 'commercial';
