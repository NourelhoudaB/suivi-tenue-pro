-- =====================================================================
-- 075 – R&D & Chaîne Express :
--   1. Priorité dédiée cliquée par Ordo (rd_express_priorite_active)
--   2. Ordre de priorité organisé par Ordo (rd_express_ordre : 1, 2, 3…)
--   3. Confirmation de réception par R&D / Chaîne Express
--      (rd_express_recu_at, rd_express_recu_by)
-- =====================================================================

alter table public.commandes
  add column if not exists rd_express_priorite_active boolean not null default false,
  add column if not exists rd_express_ordre int check (rd_express_ordre is null or rd_express_ordre >= 1),
  add column if not exists rd_express_recu_at timestamptz,
  add column if not exists rd_express_recu_by uuid references public.profiles(id) on delete set null;

create index if not exists idx_commandes_rd_express_ordre
  on public.commandes (rd_express_priorite_active desc, rd_express_ordre asc nulls last)
  where chaine_production in ('rd', 'chaine_express');
