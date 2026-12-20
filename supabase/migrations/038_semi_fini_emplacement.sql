-- 038: Ajout du champ emplacement sur le stock semi-fini (Étiquetage)
alter table public.semi_fini_stock
  add column if not exists emplacement text not null default '';
