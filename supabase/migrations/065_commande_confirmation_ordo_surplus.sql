-- =====================================================================
-- 065 – Confirmation de commande (Commercial / Graphiste / Ordo) :
--   - Quantité commandée (quantite) séparée de quantite_a_produire et du surplus
--   - Destination du surplus : semi_fini | stock_fini
--   - Réception partielle : sert d'abord la quantité commandée, puis le surplus
--   - Historique complet de chaque modification (ancienne/nouvelle valeur, auteur, date)
-- =====================================================================

-- 1. Colonnes sur commande_lignes
alter table public.commande_lignes
  add column if not exists quantite_a_produire integer,
  add column if not exists surplus_destination text check (surplus_destination in ('semi_fini', 'stock_fini')),
  add column if not exists motif_ecart_production text not null default '',
  add column if not exists ordo_confirme_at timestamptz,
  add column if not exists ordo_confirme_by uuid references public.profiles(id) on delete set null;

-- Autoriser Ordo & Responsable à insérer une ligne lors d'une modification de commande (sans retirer les droits existants)
drop policy if exists lignes_ecriture on public.commande_lignes;
create policy lignes_ecriture on public.commande_lignes
  for insert to authenticated
  with check (public.has_any_role(array['commercial', 'graphiste', 'ordo', 'responsable']::app_role[]));

-- 2. Étendre le trigger d'audit sur commandes (suivi_par, est_urgent)
create or replace function public.trg_commandes_audit_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
  if new.suivi_par is distinct from old.suivi_par then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'suivi_par', coalesce(nullif(old.suivi_par, ''), '—'), coalesce(nullif(new.suivi_par, ''), '—'), auth.uid());
  end if;
  if new.est_urgent is distinct from old.est_urgent then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'est_urgent', case when old.est_urgent then 'Urgent' else 'Normal' end, case when new.est_urgent then 'Urgent' else 'Normal' end, auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_commandes_audit_update_after on public.commandes;
create trigger trg_commandes_audit_update_after
  after update of date_livraison, notes, commercial_nom, suivi_par, est_urgent on public.commandes
  for each row execute function public.trg_commandes_audit_update();

-- 3. Étendre le trigger d'audit sur commande_lignes (quantite_a_produire, surplus_destination, motif)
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

  if new.quantite_a_produire is distinct from old.quantite_a_produire then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, motif, user_id)
    values (
      'commande',
      new.commande_id,
      'modification',
      'quantite_a_produire (' || v_label || ')',
      v_old_qprod || ' pcs (cmd ' || old.quantite || ', surplus ' || greatest(0, v_old_qprod - old.quantite) || ')',
      v_new_qprod || ' pcs (cmd ' || new.quantite || ', surplus ' || greatest(0, v_new_qprod - new.quantite) || ')',
      nullif(trim(coalesce(new.motif_ecart_production, '')), ''),
      auth.uid()
    );
  end if;

  if new.surplus_destination is distinct from old.surplus_destination then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values (
      'commande',
      new.commande_id,
      'modification',
      'destination_surplus (' || v_label || ')',
      coalesce(old.surplus_destination, '—'),
      coalesce(new.surplus_destination, '—'),
      auth.uid()
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_commande_lignes_audit_update_after on public.commande_lignes;
create trigger trg_commande_lignes_audit_update_after
  after update of quantite, taille, couleur, quantite_a_produire, surplus_destination, motif_ecart_production on public.commande_lignes
  for each row execute function public.trg_commande_lignes_audit_update();

-- 4. Mettre à jour enregistrer_reception_chaine_stock :
--    Réception partielle : sert d'abord la quantité commandée (stock fini),
--    puis le surplus vers stock semi-fini OU stock fini selon surplus_destination.
create or replace function public.enregistrer_reception_chaine_stock(
  p_commande_id uuid,
  p_commande_ligne_id uuid,
  p_article text,
  p_couleur text,
  p_taille text,
  p_quantite integer,
  p_qte_prevue integer,
  p_note text default '',
  p_motif_ecart text default '',
  p_chaine_fin_id uuid default null,
  p_client_request_id text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_rec uuid;
  v_rec_id uuid;
  v_deja_recu integer := 0;
  v_total_apres integer;
  v_qte_cmd integer;
  v_qte_prod integer;
  v_qte_plafond integer;
  v_surplus_dest text;
  v_part_cmd integer;
  v_part_surplus integer;
  v_part_stock_fini integer;
  v_part_semi_fini integer;
  v_pf_id uuid;
  v_new_dispo integer;
  v_sf_id uuid;
  v_art text := trim(coalesce(p_article, ''));
  v_coul text := trim(coalesce(p_couleur, ''));
  v_tail text := trim(coalesce(p_taille, ''));
  v_motif text := trim(coalesce(p_motif_ecart, ''));
  v_note text := trim(coalesce(p_note, ''));
  v_cmd_ref text := '';
begin
  if auth.uid() is null or not public.has_any_role(array['responsable_stock', 'ordo', 'responsable']::app_role[]) then
    raise exception 'Action réservée au Responsable Stock / Ordo';
  end if;

  if p_quantite is null or p_quantite <= 0 then
    raise exception 'La quantité reçue doit être supérieure à 0';
  end if;

  if v_art = '' then
    raise exception 'Article requis';
  end if;

  -- Idempotence anti-double saisie
  if nullif(trim(coalesce(p_client_request_id, '')), '') is not null then
    select id into v_existing_rec
    from public.stock_receptions
    where client_request_id = p_client_request_id;
    if found then
      return v_existing_rec;
    end if;
  end if;

  select reference into v_cmd_ref from public.commandes where id = p_commande_id;

  -- Récupérer la ligne de commande pour séparer quantité commandée / à produire / destination surplus
  if p_commande_ligne_id is not null then
    select quantite, coalesce(quantite_a_produire, quantite), surplus_destination
      into v_qte_cmd, v_qte_prod, v_surplus_dest
      from public.commande_lignes
     where id = p_commande_ligne_id;
  end if;
  v_qte_cmd := coalesce(v_qte_cmd, p_qte_prevue, p_quantite);
  v_qte_prod := coalesce(v_qte_prod, p_qte_prevue, v_qte_cmd);
  v_qte_plafond := greatest(v_qte_cmd, v_qte_prod, coalesce(p_qte_prevue, 0));

  -- Calcul du déjà reçu sur cette ligne / commande
  if p_commande_ligne_id is not null then
    select coalesce(sum(quantite), 0)::integer into v_deja_recu
    from public.stock_receptions
    where commande_id = p_commande_id
      and commande_ligne_id = p_commande_ligne_id;
  else
    select coalesce(sum(quantite), 0)::integer into v_deja_recu
    from public.stock_receptions
    where commande_id = p_commande_id
      and lower(trim(article)) = lower(v_art)
      and lower(trim(couleur)) = lower(v_coul)
      and lower(trim(taille)) = lower(v_tail);
  end if;

  v_total_apres := v_deja_recu + p_quantite;
  if v_qte_plafond > 0 and v_total_apres > v_qte_plafond and v_motif = '' then
    raise exception 'Un motif est obligatoire lorsque la quantité totale reçue (%) dépasse la quantité à produire (%)', v_total_apres, v_qte_plafond;
  end if;

  -- Réception partielle : servir d'abord la quantité commandée, puis le surplus
  v_part_cmd := greatest(0, least(p_quantite, v_qte_cmd - v_deja_recu));
  v_part_surplus := p_quantite - v_part_cmd;

  if v_part_surplus > 0 and v_surplus_dest = 'semi_fini' then
    v_part_stock_fini := v_part_cmd;
    v_part_semi_fini := v_part_surplus;
  else
    v_part_stock_fini := p_quantite;
    v_part_semi_fini := 0;
  end if;

  -- 1. Enregistrer la réception réelle
  insert into public.stock_receptions (
    commande_id, commande_ligne_id, article, couleur, taille,
    quantite, note, motif_ecart, chaine_fin_id, client_request_id,
    created_by, updated_by
  ) values (
    p_commande_id, p_commande_ligne_id, v_art, v_coul, v_tail,
    p_quantite,
    concat_ws(
      ' | ',
      nullif(v_note, ''),
      case when v_part_semi_fini > 0 then 'Surplus reçu → Stock semi-fini (' || v_part_semi_fini || ' pcs)' else null end,
      case when v_part_surplus > 0 and v_part_semi_fini = 0 then 'Surplus reçu → Stock fini (' || v_part_surplus || ' pcs)' else null end,
      case when v_motif <> '' then 'Motif dépassement : ' || v_motif else null end
    ),
    v_motif,
    p_chaine_fin_id,
    nullif(trim(coalesce(p_client_request_id, '')), ''),
    auth.uid(), auth.uid()
  ) returning id into v_rec_id;

  -- 2. Part allant au stock fini (quantité commandée + éventuel surplus destiné au stock fini)
  if v_part_stock_fini > 0 then
    select id, quantite_dispo into v_pf_id, v_new_dispo
    from public.produits_finis_stock
    where lower(trim(article)) = lower(v_art)
      and lower(trim(couleur)) = lower(v_coul)
      and lower(trim(taille)) = lower(v_tail)
    order by created_at asc
    limit 1
    for update;

    if v_pf_id is not null then
      v_new_dispo := v_new_dispo + v_part_stock_fini;
      update public.produits_finis_stock
         set quantite_dispo = v_new_dispo,
             updated_at = now()
       where id = v_pf_id;
    else
      v_new_dispo := v_part_stock_fini;
      insert into public.produits_finis_stock (article, couleur, taille, quantite_dispo, seuil_alerte, emplacement)
      values (v_art, v_coul, v_tail, v_part_stock_fini, 5, '')
      returning id into v_pf_id;
    end if;

    insert into public.mouvements_stock (
      type_stock, type_mouvement, article, unite, quantite, stock_apres, commande_id, note, created_by
    ) values (
      'produit_fini',
      'entree',
      trim(v_art || case when v_coul <> '' then ' · ' || v_coul else '' end || case when v_tail <> '' then ' · T.' || v_tail else '' end),
      'pcs',
      v_part_stock_fini,
      v_new_dispo,
      p_commande_id,
      concat_ws(' · ', 'Réception chaîne → stock fini', nullif(v_cmd_ref, ''), nullif(v_note, '')),
      auth.uid()
    );
  end if;

  -- 3. Part surplus destinée au stock semi-fini (uniquement à la réception réelle)
  if v_part_semi_fini > 0 then
    insert into public.semi_fini_stock (
      date_entree, article, couleur, taille, emplacement, qte_coupe_initial, etat, remarque, sorties
    ) values (
      current_date,
      v_art,
      v_coul,
      v_tail,
      'Surplus production',
      v_part_semi_fini,
      'pret a couture',
      concat_ws(' · ', 'Surplus reçu commande', nullif(v_cmd_ref, ''), nullif(v_note, '')),
      '[]'::jsonb
    ) returning id into v_sf_id;

    insert into public.semi_fini_mouvements (
      date_mouvement, semi_fini_id, commande_id, type_mouvement, article, couleur, taille, quantite, note, created_by
    ) values (
      current_date,
      v_sf_id,
      p_commande_id,
      'ajout',
      v_art,
      v_coul,
      v_tail,
      v_part_semi_fini,
      concat_ws(' · ', 'Surplus reçu → stock semi-fini', nullif(v_cmd_ref, '')),
      auth.uid()
    );
  end if;

  return v_rec_id;
end;
$$;
