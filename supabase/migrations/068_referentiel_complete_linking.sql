-- =====================================================================
-- 068 – Complément Étape 1 :
--   - article_id & specs sur taches_jour
--   - p_article_id dans enregistrer_inventaire_journalier (-> inventaire_journalier + produits_finis_stock)
--   - RPC arbitrer_modele_vers_article (réversible via article_normalisation_historique)
--   - Rattachement automatique inventaire_journalier.article_id si correspondance exacte
-- =====================================================================

-- 1. Colonnes article_id & specs sur taches_jour
alter table public.taches_jour
  add column if not exists article_id uuid references public.articles_referentiel(id) on delete set null,
  add column if not exists specs jsonb not null default '{}'::jsonb;

create index if not exists idx_taches_jour_article_id on public.taches_jour (article_id) where article_id is not null;

-- 2. RPC réversible pour arbitrer un modèle incertain vers un article officiel (après visualisation de l'image)
create or replace function public.arbitrer_modele_vers_article(
  p_modele_id uuid,
  p_article_id uuid
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mod record;
  v_art record;
  v_lot_id uuid := gen_random_uuid();
begin
  if auth.uid() is null or not public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]) then
    raise exception 'Action réservée à Ordo / Responsable / Admin';
  end if;

  select * into v_mod from public.modeles where id = p_modele_id for update;
  select * into v_art from public.articles_referentiel where id = p_article_id;
  if v_mod.id is null or v_art.id is null then
    raise exception 'Modèle ou article officiel introuvable';
  end if;

  update public.modeles
     set article_texte_origine = coalesce(article_texte_origine, nom),
         article_id = v_art.id
   where id = v_mod.id;

  update public.commande_lignes
     set article_id = v_art.id,
         article_texte_origine = coalesce(article_texte_origine, v_mod.nom)
   where modele_id = v_mod.id;

  insert into public.article_normalisation_historique (lot_id, table_cible, row_id, ancien_nom, nouveau_nom, article_id)
  values (v_lot_id, 'modeles', v_mod.id, v_mod.nom, v_art.nom_officiel, v_art.id);

  return v_lot_id;
end;
$$;

revoke all on function public.arbitrer_modele_vers_article(uuid, uuid) from public, anon;
grant execute on function public.arbitrer_modele_vers_article(uuid, uuid) to authenticated;

-- 3. Mettre à jour enregistrer_inventaire_journalier pour accepter et stocker p_article_id
create or replace function public.enregistrer_inventaire_journalier(
  p_date date,
  p_section text,
  p_article text,
  p_couleur text default '',
  p_taille text default '',
  p_stock_initial integer default 0,
  p_entrees integer default 0,
  p_sorties integer default 0,
  p_remarque text default '',
  p_motif text default '',
  p_catalogue_produit_id text default null,
  p_image_url text default '',
  p_article_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing record;
  v_inv_id uuid;
  v_auteur_nom text;
  v_art text := trim(coalesce(p_article, ''));
  v_coul text := trim(coalesce(p_couleur, ''));
  v_tail text := trim(coalesce(p_taille, ''));
  v_sec text := lower(trim(coalesce(p_section, 'catalogue')));
  v_rem text := trim(coalesce(p_remarque, ''));
  v_motif text := trim(coalesce(p_motif, ''));
  v_img text := trim(coalesce(p_image_url, ''));
  v_art_id uuid := p_article_id;
  v_init integer := greatest(0, coalesce(p_stock_initial, 0));
  v_in integer := greatest(0, coalesce(p_entrees, 0));
  v_out integer := greatest(0, coalesce(p_sorties, 0));
  v_new_final integer;
  v_delta integer;
  v_pf_id uuid;
  v_pf_dispo integer;
  v_label_mouv text;
begin
  if auth.uid() is null or not public.has_role('responsable_stock'::app_role) then
    raise exception 'La saisie de l''inventaire journalier est réservée au Responsable Stock';
  end if;

  if v_art = '' then
    raise exception 'Indiquez un article';
  end if;

  if v_sec not in ('catalogue', 'tep') then
    raise exception 'Section invalide (catalogue ou tep)';
  end if;

  -- Résoudre automatiquement article_id depuis le référentiel si non fourni
  if v_art_id is null then
    select id into v_art_id
      from public.articles_referentiel
     where lower(trim(nom_officiel)) = lower(v_art)
     limit 1;
  end if;

  v_new_final := v_init + v_in - v_out;
  if v_new_final < 0 then
    raise exception 'Le stock final ne peut pas être négatif (% + % - % = %)', v_init, v_in, v_out, v_new_final;
  end if;

  select full_name into v_auteur_nom from public.profiles where id = auth.uid();
  v_auteur_nom := coalesce(v_auteur_nom, 'Responsable Stock');

  select * into v_existing
    from public.inventaire_journalier
   where date_inventaire = coalesce(p_date, current_date)
     and section = v_sec
     and lower(trim(article)) = lower(v_art)
     and lower(trim(couleur)) = lower(v_coul)
     and lower(trim(taille)) = lower(v_tail)
   for update;

  v_label_mouv := trim(
    case when v_sec = 'tep' then '[TEP] ' else '' end
    || v_art
    || case when v_coul <> '' then ' · ' || v_coul else '' end
    || case when v_tail <> '' then ' · T.' || v_tail else '' end
  );

  if v_existing.id is null then
    insert into public.inventaire_journalier (
      date_inventaire, section, catalogue_produit_id, article_id, article, image_url,
      couleur, taille, stock_initial, entrees, sorties, remarque,
      auteur_id, auteur_nom
    ) values (
      coalesce(p_date, current_date), v_sec, p_catalogue_produit_id, v_art_id, v_art, v_img,
      v_coul, v_tail, v_init, v_in, v_out, v_rem,
      auth.uid(), v_auteur_nom
    ) returning id into v_inv_id;

    insert into public.inventaire_journalier_historique (
      inventaire_id, date_inventaire, section, article, couleur, taille,
      action,
      nouveau_stock_initial, nouvelles_entrees, nouvelles_sorties, nouveau_stock_final,
      motif, auteur_id, auteur_nom
    ) values (
      v_inv_id, coalesce(p_date, current_date), v_sec, v_art, v_coul, v_tail,
      'creation',
      v_init, v_in, v_out, v_new_final,
      coalesce(nullif(v_motif, ''), v_rem), auth.uid(), v_auteur_nom
    );

    v_delta := v_in - v_out;

    select id, quantite_dispo into v_pf_id, v_pf_dispo
      from public.produits_finis_stock
     where lower(trim(article)) = lower(v_art)
       and lower(trim(couleur)) = lower(v_coul)
       and lower(trim(taille)) = lower(v_tail)
     order by created_at asc
     limit 1
     for update;

    if v_pf_id is not null then
      v_pf_dispo := greatest(0, v_pf_dispo + v_delta);
      update public.produits_finis_stock
         set quantite_dispo = v_pf_dispo,
             article_id = coalesce(article_id, v_art_id),
             updated_at = now()
       where id = v_pf_id;
    else
      v_pf_dispo := greatest(0, v_new_final);
      insert into public.produits_finis_stock (article_id, article, couleur, taille, quantite_dispo, seuil_alerte, emplacement)
      values (v_art_id, v_art, v_coul, v_tail, v_pf_dispo, 5, case when v_sec = 'tep' then 'TEP' else '' end)
      returning id into v_pf_id;
    end if;

    if v_in > 0 then
      insert into public.mouvements_stock (
        type_stock, type_mouvement, article, unite, quantite, stock_apres,
        note, created_by, inventaire_ligne_id, source_mouvement
      ) values (
        'produit_fini', 'entree', v_label_mouv, 'pcs', v_in, v_pf_dispo,
        concat_ws(' · ', 'Inventaire journalier (' || coalesce(p_date, current_date) || ')', nullif(v_rem, '')),
        auth.uid(), v_inv_id, 'inventaire_journalier'
      );
    end if;

    if v_out > 0 then
      insert into public.mouvements_stock (
        type_stock, type_mouvement, article, unite, quantite, stock_apres,
        note, created_by, inventaire_ligne_id, source_mouvement
      ) values (
        'produit_fini', 'sortie', v_label_mouv, 'pcs', v_out, v_pf_dispo,
        concat_ws(' · ', 'Inventaire journalier (' || coalesce(p_date, current_date) || ')', nullif(v_rem, '')),
        auth.uid(), v_inv_id, 'inventaire_journalier'
      );
    end if;

    return v_inv_id;
  else
    if (v_init <> v_existing.stock_initial or v_in <> v_existing.entrees or v_out <> v_existing.sorties)
       and v_motif = '' then
      raise exception 'Un motif de correction est obligatoire pour modifier une ligne d''inventaire';
    end if;

    v_inv_id := v_existing.id;
    v_delta := v_new_final - v_existing.stock_final;

    update public.inventaire_journalier
       set stock_initial = v_init,
           entrees = v_in,
           sorties = v_out,
           remarque = v_rem,
           article_id = coalesce(article_id, v_art_id),
           image_url = case when v_img <> '' then v_img else image_url end,
           auteur_id = auth.uid(),
           auteur_nom = v_auteur_nom,
           updated_at = now()
     where id = v_inv_id;

    insert into public.inventaire_journalier_historique (
      inventaire_id, date_inventaire, section, article, couleur, taille,
      action,
      ancien_stock_initial, nouveau_stock_initial,
      anciennes_entrees, nouvelles_entrees,
      anciennes_sorties, nouvelles_sorties,
      ancien_stock_final, nouveau_stock_final,
      motif, auteur_id, auteur_nom
    ) values (
      v_inv_id, v_existing.date_inventaire, v_existing.section, v_existing.article, v_existing.couleur, v_existing.taille,
      'correction',
      v_existing.stock_initial, v_init,
      v_existing.entrees, v_in,
      v_existing.sorties, v_out,
      v_existing.stock_final, v_new_final,
      v_motif, auth.uid(), v_auteur_nom
    );

    if v_delta <> 0 then
      select id, quantite_dispo into v_pf_id, v_pf_dispo
        from public.produits_finis_stock
       where lower(trim(article)) = lower(v_art)
         and lower(trim(couleur)) = lower(v_coul)
         and lower(trim(taille)) = lower(v_tail)
       order by created_at asc
       limit 1
       for update;

      if v_pf_id is not null then
        v_pf_dispo := greatest(0, v_pf_dispo + v_delta);
        update public.produits_finis_stock
           set quantite_dispo = v_pf_dispo,
               article_id = coalesce(article_id, v_art_id),
               updated_at = now()
         where id = v_pf_id;
      else
        v_pf_dispo := greatest(0, v_new_final);
        insert into public.produits_finis_stock (article_id, article, couleur, taille, quantite_dispo, seuil_alerte, emplacement)
        values (v_art_id, v_art, v_coul, v_tail, v_pf_dispo, 5, case when v_sec = 'tep' then 'TEP' else '' end)
        returning id into v_pf_id;
      end if;

      insert into public.mouvements_stock (
        type_stock, type_mouvement, article, unite, quantite, stock_apres,
        note, created_by, inventaire_ligne_id, source_mouvement
      ) values (
        'produit_fini', 'ajustement', v_label_mouv, 'pcs', abs(v_delta), v_pf_dispo,
        'Correction inventaire (' || case when v_delta > 0 then '+' else '' end || v_delta || ' pcs) : ' || v_motif,
        auth.uid(), v_inv_id, 'inventaire_journalier'
      );
    end if;

    return v_inv_id;
  end if;
end;
$$;

revoke all on function public.enregistrer_inventaire_journalier(date, text, text, text, text, integer, integer, integer, text, text, text, text, uuid) from public, anon;
grant execute on function public.enregistrer_inventaire_journalier(date, text, text, text, text, integer, integer, integer, text, text, text, text, uuid) to authenticated;

-- 4. Synchroniser article_id sur commande_lignes & inventaire_journalier existants (correspondances exactes uniquement)
update public.commande_lignes cl
   set article_id = m.article_id,
       article_texte_origine = coalesce(cl.article_texte_origine, m.article_texte_origine, m.nom)
  from public.modeles m
 where cl.modele_id = m.id
   and cl.article_id is null
   and m.article_id is not null;

update public.inventaire_journalier ij
   set article_id = ar.id
  from public.articles_referentiel ar
 where ij.article_id is null
   and lower(trim(ij.article)) = lower(trim(ar.nom_officiel));
