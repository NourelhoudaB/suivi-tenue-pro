-- =====================================================================
-- 034 – Autoriser Admin (lecture seule) à lire comptes_rendus sur /bilan
-- =====================================================================

drop policy if exists comptes_rendus_admin_select on comptes_rendus;
create policy comptes_rendus_admin_select on comptes_rendus for select to authenticated
  using (has_role('admin'));
