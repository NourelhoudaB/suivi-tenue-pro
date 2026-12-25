-- =====================================================================
-- 078 – Correction bug modification commande (Commercial / Graphiste / Ordo)
--   1. historique.motif est NOT NULL : ne jamais insérer NULL via nullif()
--      dans trg_commande_lignes_audit_update()
--   2. Tracer aussi les changements de type_ligne et specs (type de
--      personnalisation / marquage / emplacement) dans l'historique
-- =====================================================================

create or replace function public.trg_commande_lignes_audit_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_label text := 'T.' || coalesce(new.taille, '') || ' (' || coalesce(new.couleur, '') || ')';
  v_old_qprod integer := coalesce(old.quantite_a_produire, old.quantite);
  v_new_qprod integer := coalesce(new.quantite_a_produire, new.quantite);
  v_old_marq text := coalesce(old.specs->>'marquage', '—');
  v_new_marq text := coalesce(new.specs->>'marquage', '—');
  v_old_emp text := coalesce(old.specs->>'emplacement', '');
  v_new_emp text := coalesce(new.specs->>'emplacement', '');
begin
  if new.quantite is distinct from old.quantite
     or new.taille is distinct from old.taille
     or new.couleur is distinct from old.couleur then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, motif, user_id)
    values (
      'commande',
      new.commande_id,
      'modification',
      'ligne',
      old.quantite || '× T.' || old.taille || ' (' || old.couleur || ')',
      new.quantite || '× T.' || new.taille || ' (' || new.couleur || ')',
      '',
      auth.uid()
    );
  end if;

  if new.quantite_a_produire is distinct from old.quantite_a_produire then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, motif, user_id)
    values (
      'commande',
      new.commande_id,
      'modification',
      'quantite_a_produire (' || v_label || ')',
      v_old_qprod || ' pcs (cmd ' || old.quantite || ', surplus ' || greatest(0, v_old_qprod - old.quantite) || ')',
      v_new_qprod || ' pcs (cmd ' || new.quantite || ', surplus ' || greatest(0, v_new_qprod - new.quantite) || ')',
      trim(coalesce(new.motif_ecart_production, '')),
      auth.uid()
    );
  end if;

  if new.surplus_destination is distinct from old.surplus_destination then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, motif, user_id)
    values (
      'commande',
      new.commande_id,
      'modification',
      'destination_surplus (' || v_label || ')',
      coalesce(old.surplus_destination, '—'),
      coalesce(new.surplus_destination, '—'),
      '',
      auth.uid()
    );
  end if;

  if new.type_ligne is distinct from old.type_ligne then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, motif, user_id)
    values (
      'commande',
      new.commande_id,
      'modification',
      'type_ligne (' || v_label || ')',
      coalesce(old.type_ligne::text, '—'),
      coalesce(new.type_ligne::text, '—'),
      '',
      auth.uid()
    );
  end if;

  if v_old_marq is distinct from v_new_marq or v_old_emp is distinct from v_new_emp then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, motif, user_id)
    values (
      'commande',
      new.commande_id,
      'modification',
      'personnalisation (' || v_label || ')',
      v_old_marq || case when v_old_emp <> '' then ' · ' || v_old_emp else '' end,
      v_new_marq || case when v_new_emp <> '' then ' · ' || v_new_emp else '' end,
      '',
      auth.uid()
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_commande_lignes_audit_update_after on public.commande_lignes;
create trigger trg_commande_lignes_audit_update_after
  after update of quantite, taille, couleur, quantite_a_produire, surplus_destination, motif_ecart_production, type_ligne, specs
  on public.commande_lignes
  for each row execute function public.trg_commande_lignes_audit_update();
