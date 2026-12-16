-- =====================================================================
-- 021 – Nom du commercial sur les commandes personnalisées
-- =====================================================================

alter table public.commandes
  add column if not exists commercial_nom text not null default '';

create index if not exists idx_commandes_commercial_nom on public.commandes(commercial_nom);
