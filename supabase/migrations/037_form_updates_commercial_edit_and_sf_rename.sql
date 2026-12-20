-- =====================================================================
-- 037 – Évolutions formulaires, édition Commercial verrouillée en DB,
--       renommage semi-fini tracé et réclamation sans sous-traitant
-- =====================================================================

-- 1. Réclamations : rendre sous_traitant_id nullable (les anciennes gardent leur valeur en lecture seule)
alter table reclamations alter column sous_traitant_id drop not null;

-- 2. Renommage semi-fini : journaliser qui, quand, ancien nom, nouveau nom dans historique
create or replace function trg_semi_fini_rename_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.article is distinct from old.article then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('semi_fini_stock', new.id, 'renommage', 'article', old.article, new.article, auth.uid());
  end if;
  return new;
end $$;

drop trigger if exists trg_semi_fini_rename_audit_after on semi_fini_stock;
create trigger trg_semi_fini_rename_audit_after
  after update of article on semi_fini_stock
  for each row execute function trg_semi_fini_rename_audit();

-- 3. Édition commande par le Commercial : règle stricte côté base de données
--    Autorisée UNIQUEMENT SI :
--      (a) la commande appartient au commercial (created_by = auth.uid() ou null)
--      (b) la commande n'a PAS été dispatchée (chaine_production is null et aucune tâche assignée)
--      (c) aucune étape n'a démarré (statut = 'a_faire', aucune tâche != 'a_faire' / started_at, aucune ligne réservée/livrée/expédiée)
create or replace function commande_editable_by_commercial(p_commande_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from commandes c
    where c.id = p_commande_id
      and has_role('commercial')
      and (c.created_by is null or c.created_by = auth.uid())
      and c.chaine_production is null
      and c.statut = 'a_faire'
      and not exists (
        select 1 from taches_jour t
        where t.commande_id = c.id
          and (t.assigne_a is not null or t.statut <> 'a_faire' or t.started_at is not null)
      )
      and not exists (
        select 1 from commande_lignes cl
        where cl.commande_id = c.id
          and (cl.expedie = true or cl.statut_ligne in ('reserve', 'disponible', 'livre'))
      )
  )
$$;

revoke all on function commande_editable_by_commercial(uuid) from public, anon;
grant execute on function commande_editable_by_commercial(uuid) to authenticated;

-- Appliquer la garde côté DB sur commandes UPDATE
drop policy if exists commandes_maj on commandes;
create policy commandes_maj on commandes for update to authenticated
  using (
    has_any_role(array['responsable','ordo','etiquetage','responsable_stock','responsable_rd_express']::app_role[])
    or commande_editable_by_commercial(id)
  )
  with check (
    has_any_role(array['responsable','ordo','etiquetage','responsable_stock','responsable_rd_express']::app_role[])
    or commande_editable_by_commercial(id)
  );

-- Appliquer la garde côté DB sur commande_lignes UPDATE & DELETE pour commercial
drop policy if exists lignes_maj on commande_lignes;
create policy lignes_maj on commande_lignes for update to authenticated
  using (
    has_any_role(array['responsable','ordo','responsable_stock','modeliste','responsable_rd_express']::app_role[])
    or commande_editable_by_commercial(commande_id)
  )
  with check (
    has_any_role(array['responsable','ordo','responsable_stock','modeliste','responsable_rd_express']::app_role[])
    or commande_editable_by_commercial(commande_id)
  );

drop policy if exists lignes_commercial_delete on commande_lignes;
create policy lignes_commercial_delete on commande_lignes for delete to authenticated
  using (
    has_any_role(array['responsable','ordo']::app_role[])
    or commande_editable_by_commercial(commande_id)
  );

-- 4. Journaliser les modifications sur commandes et commande_lignes dans historique
create or replace function trg_commandes_audit_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.date_livraison is distinct from old.date_livraison then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'date_livraison', coalesce(old.date_livraison::text, '—'), coalesce(new.date_livraison::text, '—'), auth.uid());
  end if;
  if new.notes is distinct from old.notes then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'notes', coalesce(left(old.notes, 200), '—'), coalesce(left(new.notes, 200), '—'), auth.uid());
  end if;
  if new.commercial_nom is distinct from old.commercial_nom then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'commercial_nom', coalesce(old.commercial_nom, '—'), coalesce(new.commercial_nom, '—'), auth.uid());
  end if;
  return new;
end $$;

drop trigger if exists trg_commandes_audit_update_after on commandes;
create trigger trg_commandes_audit_update_after
  after update of date_livraison, notes, commercial_nom on commandes
  for each row execute function trg_commandes_audit_update();

create or replace function trg_commande_lignes_audit_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.quantite is distinct from old.quantite or new.taille is distinct from old.taille or new.couleur is distinct from old.couleur then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values (
      'commande',
      new.commande_id,
      'modification',
      'ligne',
      old.quantite || '× T.' || old.taille || ' (' || old.couleur || ')',
      new.quantite || '× T.' || new.taille || ' (' || new.couleur || ')',
      auth.uid()
    );
  end if;
  return new;
end $$;

drop trigger if exists trg_commande_lignes_audit_update_after on commande_lignes;
create trigger trg_commande_lignes_audit_update_after
  after update of quantite, taille, couleur on commande_lignes
  for each row execute function trg_commande_lignes_audit_update();

-- S'assurer que l'historique est lisible par tous les utilisateurs authentifiés
drop policy if exists historique_select_all on historique;
create policy historique_select_all on historique for select to authenticated
  using (my_role() is not null);
