-- =====================================================================
-- 054 – Autoriser Commercial & Graphiste à supprimer une commande non livrée
--       + sécuriser le trigger stock_receptions lors d'un DELETE CASCADE
--       + nettoyage des tâches liées et journalisation dans historique
-- =====================================================================

-- 1. Politique DELETE sur commandes : managers (Ordo/Responsable) OU Commercial/Graphiste si non livrée/clôturée
drop policy if exists commandes_sup on public.commandes;
create policy commandes_sup on public.commandes for delete to authenticated
  using (
    public.is_manager()
    or public.commande_editable_by_commercial(id)
  );

-- 2. Sécuriser trg_stock_receptions_audit() en cas de DELETE CASCADE depuis commandes
--    (éviter une violation FK sur stock_receptions_historique.commande_id quand la commande parente est déjà supprimée)
create or replace function public.trg_stock_receptions_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into stock_receptions_historique(
      reception_id, commande_id, commande_ligne_id, action,
      ancienne_quantite, nouvelle_quantite, ancienne_note, nouvelle_note, changed_by
    ) values (
      new.id, new.commande_id, new.commande_ligne_id, 'creation',
      null, new.quantite, null, new.note, coalesce(new.created_by, auth.uid())
    );
    perform record_last_update(
      new.commande_id, null,
      'Réception stock : +' || new.quantite || ' pcs (' || new.article || case when new.taille <> '' then ' T.' || new.taille else '' end || ')'
    );
    return new;
  elsif tg_op = 'UPDATE' then
    if new.quantite is distinct from old.quantite or new.note is distinct from old.note then
      insert into stock_receptions_historique(
        reception_id, commande_id, commande_ligne_id, action,
        ancienne_quantite, nouvelle_quantite, ancienne_note, nouvelle_note, changed_by
      ) values (
        new.id, new.commande_id, new.commande_ligne_id, 'modification',
        old.quantite, new.quantite, old.note, new.note, auth.uid()
      );
      perform record_last_update(
        new.commande_id, null,
        'Correction réception stock : ' || old.quantite || ' → ' || new.quantite || ' pcs (' || new.article || ')'
      );
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if exists (select 1 from public.commandes where id = old.commande_id) then
      insert into stock_receptions_historique(
        reception_id, commande_id, commande_ligne_id, action,
        ancienne_quantite, nouvelle_quantite, ancienne_note, nouvelle_note, changed_by
      ) values (
        old.id, old.commande_id, old.commande_ligne_id, 'suppression',
        old.quantite, null, old.note, null, auth.uid()
      );
      perform record_last_update(
        old.commande_id, null,
        'Suppression réception stock : ' || old.quantite || ' pcs (' || old.article || ')'
      );
    end if;
    return old;
  end if;
  return null;
end;
$$;

-- 3. Trigger BEFORE DELETE sur commandes : nettoyer les tâches liées et journaliser dans historique
create or replace function public.trg_commandes_before_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
  values ('commande', old.id, 'suppression', 'reference', old.reference, null, auth.uid());

  delete from public.taches_jour
  where commande_id = old.id;

  return old;
end;
$$;

drop trigger if exists trg_commandes_before_delete_trigger on public.commandes;
create trigger trg_commandes_before_delete_trigger
  before delete on public.commandes
  for each row execute function public.trg_commandes_before_delete();
