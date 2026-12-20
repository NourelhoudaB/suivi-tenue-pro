-- =====================================================================
-- 033 – Ajout de commandes réservé uniquement au rôle Commercial
-- =====================================================================

drop policy if exists commandes_ecriture on commandes;
create policy commandes_ecriture on commandes for insert to authenticated
  with check (has_role('commercial'));

drop policy if exists lignes_ecriture on commande_lignes;
create policy lignes_ecriture on commande_lignes for insert to authenticated
  with check (has_role('commercial'));
