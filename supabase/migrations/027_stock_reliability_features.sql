-- =====================================================================
-- 027 – Fiabilité Responsable Stock :
--       1. Catalogue produits finis en stock (produits_finis_stock) + déduction auto
--       2. Historique traçable des mouvements de stock (mouvements_stock)
--       3. Validation « Tissu sorti pour Matelassage » (RLS tache_details)
-- =====================================================================

-- 1. Table produits_finis_stock
create table if not exists produits_finis_stock (
  id uuid primary key default gen_random_uuid(),
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  quantite_dispo int not null default 0 check (quantite_dispo >= 0),
  seuil_alerte int not null default 5 check (seuil_alerte >= 0),
  emplacement text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_produits_finis_stock_updated_at on produits_finis_stock;
create trigger trg_produits_finis_stock_updated_at
  before update on produits_finis_stock
  for each row execute function set_updated_at();

alter table produits_finis_stock enable row level security;

drop policy if exists produits_finis_stock_select on produits_finis_stock;
create policy produits_finis_stock_select on produits_finis_stock for select to authenticated
  using (my_role() is not null);

drop policy if exists produits_finis_stock_write on produits_finis_stock;
create policy produits_finis_stock_write on produits_finis_stock for all to authenticated
  using (has_any_role(array['admin','responsable','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','responsable_stock']::app_role[]));

grant select, insert, update, delete on produits_finis_stock to authenticated;

-- Lier reservations_stock au catalogue produits finis
alter table reservations_stock
  add column if not exists produit_fini_id uuid references produits_finis_stock(id) on delete set null;

create index if not exists idx_reservations_stock_pf on reservations_stock(produit_fini_id);

-- 2. Table mouvements_stock (historique Entrées / Sorties)
create table if not exists mouvements_stock (
  id uuid primary key default gen_random_uuid(),
  type_stock text not null check (type_stock in ('matiere', 'produit_fini')),
  type_mouvement text not null check (type_mouvement in ('entree', 'sortie', 'ajustement')),
  article text not null,
  unite text not null default 'pcs',
  quantite numeric not null,
  stock_apres numeric,
  commande_id uuid references commandes(id) on delete set null,
  note text not null default '',
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists idx_mouvements_stock_created on mouvements_stock(created_at desc);
create index if not exists idx_mouvements_stock_type on mouvements_stock(type_stock);

alter table mouvements_stock enable row level security;

drop policy if exists mouvements_stock_select on mouvements_stock;
create policy mouvements_stock_select on mouvements_stock for select to authenticated
  using (my_role() is not null);

drop policy if exists mouvements_stock_insert on mouvements_stock;
create policy mouvements_stock_insert on mouvements_stock for insert to authenticated
  with check (has_any_role(array['admin','responsable','responsable_stock']::app_role[]));

grant select, insert on mouvements_stock to authenticated;

-- 3. Trigger auto : journaliser les changements sur stock_matieres
create or replace function log_stock_matieres_mouvement() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  diff numeric;
begin
  if tg_op = 'INSERT' then
    if coalesce(new.stock_dispo, 0) > 0 then
      insert into mouvements_stock(type_stock, type_mouvement, article, unite, quantite, stock_apres, note, created_by)
      values ('matiere', 'entree', new.nom, new.unite, new.stock_dispo, new.stock_dispo, 'Stock initial', auth.uid());
    end if;
    return new;
  end if;

  if new.stock_dispo is distinct from old.stock_dispo then
    diff := new.stock_dispo - old.stock_dispo;
    insert into mouvements_stock(type_stock, type_mouvement, article, unite, quantite, stock_apres, note, created_by)
    values (
      'matiere',
      case when diff > 0 then 'entree' else 'sortie' end,
      new.nom,
      new.unite,
      abs(diff),
      new.stock_dispo,
      'Mise à jour stock matière',
      auth.uid()
    );
  end if;
  return new;
end $$;

drop trigger if exists trg_log_stock_matieres on stock_matieres;
create trigger trg_log_stock_matieres
  after insert or update on stock_matieres
  for each row execute function log_stock_matieres_mouvement();

-- 4. Trigger auto : déduction & restitution automatique sur produits_finis_stock lors d'une réservation
create or replace function reservations_stock_sync_pf() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_dispo int;
  v_label text;
begin
  if tg_op = 'INSERT' then
    if new.produit_fini_id is not null and new.statut <> 'annulee' then
      select quantite_dispo, trim(article || case when couleur <> '' then ' ' || couleur else '' end || case when taille <> '' then ' (' || taille || ')' else '' end)
        into v_dispo, v_label
      from produits_finis_stock where id = new.produit_fini_id for update;

      if not found then
        raise exception 'Produit fini introuvable en stock';
      end if;
      if v_dispo < new.quantite then
        raise exception 'Stock insuffisant : % disponible(s), % demandé(s)', v_dispo, new.quantite;
      end if;

      update produits_finis_stock set quantite_dispo = quantite_dispo - new.quantite where id = new.produit_fini_id;

      insert into mouvements_stock(type_stock, type_mouvement, article, unite, quantite, stock_apres, commande_id, note, created_by)
      values ('produit_fini', 'sortie', v_label, 'pcs', new.quantite, v_dispo - new.quantite, new.commande_id, 'Réservation produit existant', auth.uid());
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Annulation d'une réservation active -> restituer le stock
    if new.produit_fini_id is not null and old.statut <> 'annulee' and new.statut = 'annulee' then
      select quantite_dispo, trim(article || case when couleur <> '' then ' ' || couleur else '' end || case when taille <> '' then ' (' || taille || ')' else '' end)
        into v_dispo, v_label
      from produits_finis_stock where id = new.produit_fini_id for update;
      if found then
        update produits_finis_stock set quantite_dispo = quantite_dispo + old.quantite where id = new.produit_fini_id;
        insert into mouvements_stock(type_stock, type_mouvement, article, unite, quantite, stock_apres, commande_id, note, created_by)
        values ('produit_fini', 'entree', v_label, 'pcs', old.quantite, v_dispo + old.quantite, new.commande_id, 'Annulation réservation (stock restitué)', auth.uid());
      end if;
    -- Réactivation d'une réservation annulée -> redéduire le stock
    elsif new.produit_fini_id is not null and old.statut = 'annulee' and new.statut <> 'annulee' then
      select quantite_dispo, trim(article || case when couleur <> '' then ' ' || couleur else '' end || case when taille <> '' then ' (' || taille || ')' else '' end)
        into v_dispo, v_label
      from produits_finis_stock where id = new.produit_fini_id for update;
      if found then
        if v_dispo < new.quantite then
          raise exception 'Stock insuffisant pour réactiver : % disponible(s)', v_dispo;
        end if;
        update produits_finis_stock set quantite_dispo = quantite_dispo - new.quantite where id = new.produit_fini_id;
        insert into mouvements_stock(type_stock, type_mouvement, article, unite, quantite, stock_apres, commande_id, note, created_by)
        values ('produit_fini', 'sortie', v_label, 'pcs', new.quantite, v_dispo - new.quantite, new.commande_id, 'Réactivation réservation', auth.uid());
      end if;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.produit_fini_id is not null and old.statut = 'reservee' then
      select quantite_dispo, trim(article || case when couleur <> '' then ' ' || couleur else '' end || case when taille <> '' then ' (' || taille || ')' else '' end)
        into v_dispo, v_label
      from produits_finis_stock where id = old.produit_fini_id for update;
      if found then
        update produits_finis_stock set quantite_dispo = quantite_dispo + old.quantite where id = old.produit_fini_id;
        insert into mouvements_stock(type_stock, type_mouvement, article, unite, quantite, stock_apres, commande_id, note, created_by)
        values ('produit_fini', 'entree', v_label, 'pcs', old.quantite, v_dispo + old.quantite, old.commande_id, 'Suppression réservation (stock restitué)', auth.uid());
      end if;
    end if;
    return old;
  end if;

  return new;
end $$;

drop trigger if exists trg_reservations_stock_sync_pf on reservations_stock;
create trigger trg_reservations_stock_sync_pf
  after insert or update or delete on reservations_stock
  for each row execute function reservations_stock_sync_pf();

-- 5. Autoriser Responsable Stock à valider « Tissu sorti pour Matelassage » sur tache_details des tracés
drop policy if exists tache_details_stock_update on tache_details;
create policy tache_details_stock_update on tache_details for update to authenticated
  using (
    has_role('responsable_stock') and exists (
      select 1 from taches_jour t where t.id = tache_details.tache_id and t.role_cible = 'traceur'
    )
  )
  with check (
    has_role('responsable_stock') and exists (
      select 1 from taches_jour t where t.id = tache_details.tache_id and t.role_cible = 'traceur'
    )
  );

-- Realtime
do $$
declare t text;
begin
  foreach t in array array['produits_finis_stock','mouvements_stock']
  loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
