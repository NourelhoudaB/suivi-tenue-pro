-- =====================================================================
-- 066 – Inventaire journalier (Responsable Stock) + Partie séparée TEP
--       - Saisie / correction réservée à responsable_stock
--       - Consultation seule pour commercial, ordo, responsable, admin
--       - Mise à jour du stock réel UNE SEULE FOIS via RPC transactionnelle
--         avec clé d'idempotence (anti double-comptage avec mouvements_stock)
--       - Historique par jour + corrections tracées (ancien -> nouveau, motif, auteur, date)
-- =====================================================================

-- 1. Table principale inventaire_journalier
create table if not exists public.inventaire_journalier (
  id uuid primary key default gen_random_uuid(),
  date_inventaire date not null default current_date,
  section text not null check (section in ('catalogue', 'tep')),
  catalogue_produit_id text references public.catalogue_produits(id) on delete set null,
  article text not null,
  image_url text not null default '',
  couleur text not null default '',
  taille text not null default '',
  stock_initial integer not null default 0,
  entrees integer not null default 0 check (entrees >= 0),
  sorties integer not null default 0 check (sorties >= 0),
  stock_final integer generated always as (stock_initial + entrees - sorties) stored,
  remarque text not null default '',
  auteur_id uuid references public.profiles(id) on delete set null,
  auteur_nom text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_inventaire_journalier_ligne
  on public.inventaire_journalier (
    date_inventaire,
    section,
    lower(trim(article)),
    lower(trim(couleur)),
    lower(trim(taille))
  );

create index if not exists idx_inventaire_journalier_date
  on public.inventaire_journalier (date_inventaire desc, section);

-- 2. Table d'historique des créations et corrections tracées
create table if not exists public.inventaire_journalier_historique (
  id uuid primary key default gen_random_uuid(),
  inventaire_id uuid references public.inventaire_journalier(id) on delete set null,
  date_inventaire date not null,
  section text not null,
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  action text not null check (action in ('creation', 'correction')),
  ancien_stock_initial integer,
  nouveau_stock_initial integer,
  anciennes_entrees integer,
  nouvelles_entrees integer,
  anciennes_sorties integer,
  nouvelles_sorties integer,
  ancien_stock_final integer,
  nouveau_stock_final integer,
  motif text not null default '',
  auteur_id uuid references public.profiles(id) on delete set null,
  auteur_nom text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_inventaire_histo_date
  on public.inventaire_journalier_historique (date_inventaire desc, created_at desc);

-- 3. Colonnes anti double-comptage sur mouvements_stock
alter table public.mouvements_stock
  add column if not exists inventaire_ligne_id uuid references public.inventaire_journalier(id) on delete set null,
  add column if not exists source_mouvement text not null default 'auto';

create index if not exists idx_mouvements_stock_inventaire
  on public.mouvements_stock (inventaire_ligne_id)
  where inventaire_ligne_id is not null;

-- 4. RLS stricte : lecture pour responsable_stock, commercial, ordo, responsable, admin
alter table public.inventaire_journalier enable row level security;
alter table public.inventaire_journalier_historique enable row level security;

drop policy if exists inventaire_journalier_select on public.inventaire_journalier;
create policy inventaire_journalier_select on public.inventaire_journalier
  for select to authenticated
  using (public.has_any_role(array['responsable_stock', 'commercial', 'ordo', 'responsable', 'admin']::app_role[]));

drop policy if exists inventaire_journalier_historique_select on public.inventaire_journalier_historique;
create policy inventaire_journalier_historique_select on public.inventaire_journalier_historique
  for select to authenticated
  using (public.has_any_role(array['responsable_stock', 'commercial', 'ordo', 'responsable', 'admin']::app_role[]));

grant select on public.inventaire_journalier to authenticated;
grant select on public.inventaire_journalier_historique to authenticated;

-- 5. RPC transactionnelle : créer ou corriger une ligne d'inventaire journalier
--    - Réservée à responsable_stock uniquement
--    - Met à jour produits_finis_stock + mouvements_stock UNE SEULE FOIS (ou uniquement le delta lors d'une correction)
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
  p_image_url text default ''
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

  v_new_final := v_init + v_in - v_out;
  if v_new_final < 0 then
    raise exception 'Le stock final ne peut pas être négatif (% + % - % = %)', v_init, v_in, v_out, v_new_final;
  end if;

  select full_name into v_auteur_nom from public.profiles where id = auth.uid();
  v_auteur_nom := coalesce(v_auteur_nom, 'Responsable Stock');

  -- Vérifier si une ligne existe déjà pour cette date + section + article + couleur + taille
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
    -- CRÉATION
    insert into public.inventaire_journalier (
      date_inventaire, section, catalogue_produit_id, article, image_url,
      couleur, taille, stock_initial, entrees, sorties, remarque,
      auteur_id, auteur_nom
    ) values (
      coalesce(p_date, current_date), v_sec, p_catalogue_produit_id, v_art, v_img,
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

    -- Appliquer une seule fois les entrées - sorties au stock réel (produits_finis_stock)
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
             updated_at = now()
       where id = v_pf_id;
    else
      v_pf_dispo := greatest(0, v_new_final);
      insert into public.produits_finis_stock (article, couleur, taille, quantite_dispo, seuil_alerte, emplacement)
      values (v_art, v_coul, v_tail, v_pf_dispo, 5, case when v_sec = 'tep' then 'TEP' else '' end)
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
    -- CORRECTION TRACÉE : motif obligatoire si valeurs modifiées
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

    -- Appliquer UNIQUEMENT l'écart (delta) au stock réel (zéro double-comptage)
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
               updated_at = now()
         where id = v_pf_id;
      else
        v_pf_dispo := greatest(0, v_new_final);
        insert into public.produits_finis_stock (article, couleur, taille, quantite_dispo, seuil_alerte, emplacement)
        values (v_art, v_coul, v_tail, v_pf_dispo, 5, case when v_sec = 'tep' then 'TEP' else '' end)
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

revoke all on function public.enregistrer_inventaire_journalier(date, text, text, text, text, integer, integer, integer, text, text, text, text) from public, anon;
grant execute on function public.enregistrer_inventaire_journalier(date, text, text, text, text, integer, integer, integer, text, text, text, text) to authenticated;
