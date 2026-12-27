-- =====================================================================
-- 102 – Pièce jointe PDF optionnelle sur commandes_devis
--   - Permet aux commerciaux (et Ordo / Responsable) d'insérer un devis
--     au format PDF en complément ou à la place du devis numérique.
--   - Les politiques RLS existantes sur commandes_devis (migration 072)
--     et sur le bucket task-images (migrations 007 & 044) s'appliquent.
-- =====================================================================

alter table public.commandes_devis
  add column if not exists pdf_url text,
  add column if not exists pdf_name text;
