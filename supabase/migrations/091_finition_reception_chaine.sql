-- =====================================================================
-- 091 – Finition : quantité reçue + chaîne / source d'origine
--       + type_action 'reception_chaine' dans finition_mouvements
-- =====================================================================

alter table public.finition_suivi
  add column if not exists qte_recue integer not null default 0 check (qte_recue >= 0),
  add column if not exists chaine_source text not null default '';

alter table public.finition_mouvements drop constraint if exists finition_mouvements_type_action_check;
alter table public.finition_mouvements
  add constraint finition_mouvements_type_action_check
  check (type_action in ('reception_chaine', 'controle', 'emballage', 'retouche', 'pret_non_stocke', 'reception_stock', 'livraison'));
