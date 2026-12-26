-- =====================================================================
-- 090 – Finance : statut 'reportee' (date_report, motif_report)
--       et ajustement de quantité (quantite_initiale conservée)
-- =====================================================================

alter table public.demandes_achat
  add column if not exists quantite_initiale numeric(12,2) null,
  add column if not exists date_report date null,
  add column if not exists motif_report text not null default '';

alter table public.demandes_achat drop constraint if exists demandes_achat_statut_check;
alter table public.demandes_achat
  add constraint demandes_achat_statut_check
  check (statut in ('demandee', 'acceptee', 'refusee', 'reportee', 'commandee', 'recue'));
