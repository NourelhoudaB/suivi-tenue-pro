-- =====================================================================
-- 092 – Fix ON CONFLICT sur finition_suivi (contrainte UNIQUE non partielle)
--       + lecture task_images pour le rôle finition
-- =====================================================================

drop index if exists public.uq_finition_suivi_cmd_ligne;
alter table public.finition_suivi
  drop constraint if exists uq_finition_suivi_cmd_ligne;
alter table public.finition_suivi
  add constraint uq_finition_suivi_cmd_ligne unique (commande_id, commande_ligne_id);

drop policy if exists task_images_finition_select on public.task_images;
create policy task_images_finition_select on public.task_images
  for select to authenticated
  using (public.has_role('finition'::app_role));
