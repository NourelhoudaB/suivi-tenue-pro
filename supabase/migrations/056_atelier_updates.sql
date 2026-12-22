-- =====================================================================
-- 056 – Évolutions atelier :
--   1. Demandes de tissu Traceur -> Magasin (à préparer / livrée + alerte)
--   2. Chaîne -> Stock fini : fin de tâche chaîne + réception stock fini
--      (partielle, dépassement avec motif, anti-double saisie, ajout produits_finis_stock)
--   3. Ordre de production : modification quantité (ordo/responsable) avec
--      contrôle >= déjà produit, recalcul besoin, notifications et historique avec motif
--   4. Modéliste : visibilité strictement limitée aux tâches assignées (assigne_a = auth.uid())
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Table demandes_tissu (Traceur -> Magasin)
-- ---------------------------------------------------------------------
create table if not exists public.demandes_tissu (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid references public.commandes(id) on delete set null,
  tache_id uuid references public.taches_jour(id) on delete set null,
  commande_ref text not null default '',
  tissu_ref text not null,
  tissu_couleur text not null default '',
  laize_cm numeric check (laize_cm is null or laize_cm >= 0),
  quantite_m numeric not null check (quantite_m > 0),
  statut text not null default 'a_preparer' check (statut in ('a_preparer', 'livree')),
  note text not null default '',
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_by uuid references public.profiles(id) on delete set null,
  livree_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_demandes_tissu_statut_created on public.demandes_tissu (statut, created_at desc);
create index if not exists idx_demandes_tissu_tache on public.demandes_tissu (tache_id) where tache_id is not null;
create index if not exists idx_demandes_tissu_commande on public.demandes_tissu (commande_id) where commande_id is not null;

drop trigger if exists trg_demandes_tissu_updated on public.demandes_tissu;
create trigger trg_demandes_tissu_updated
  before update on public.demandes_tissu
  for each row execute function public.set_updated_at();

alter table public.demandes_tissu enable row level security;

drop policy if exists demandes_tissu_select on public.demandes_tissu;
create policy demandes_tissu_select on public.demandes_tissu for select to authenticated
  using (public.my_role() is not null);

drop policy if exists demandes_tissu_insert on public.demandes_tissu;
create policy demandes_tissu_insert on public.demandes_tissu for insert to authenticated
  with check (public.has_any_role(array['traceur', 'ordo', 'responsable']::app_role[]));

drop policy if exists demandes_tissu_update on public.demandes_tissu;
create policy demandes_tissu_update on public.demandes_tissu for update to authenticated
  using (public.has_any_role(array['magasin', 'ordo', 'responsable']::app_role[]))
  with check (public.has_any_role(array['magasin', 'ordo', 'responsable']::app_role[]));

grant select, insert, update on public.demandes_tissu to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'demandes_tissu'
  ) then
    alter publication supabase_realtime add table public.demandes_tissu;
  end if;
end $$;

create or replace function public.trg_notify_demande_tissu()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text;
  v_titre text;
  v_corps text;
begin
  v_ref := nullif(trim(coalesce(new.commande_ref, '')), '');
  if v_ref is null and new.commande_id is not null then
    select reference into v_ref from public.commandes where id = new.commande_id;
  end if;

  if tg_op = 'INSERT' then
    v_titre := '🧵 Demande tissu (Traceur) : '
      || new.tissu_ref
      || case when new.tissu_couleur <> '' then ' · ' || new.tissu_couleur else '' end
      || ' — ' || new.quantite_m::text || ' m';
    v_corps := concat_ws(' · ',
      case when v_ref is not null then 'Cmd : ' || v_ref end,
      'Tissu : ' || new.tissu_ref,
      case when new.tissu_couleur <> '' then 'Couleur : ' || new.tissu_couleur end,
      case when new.laize_cm is not null then 'Laize : ' || new.laize_cm::text || ' cm' end,
      'Qté : ' || new.quantite_m::text || ' m',
      case when new.note <> '' then 'Note : ' || new.note end
    );
    perform public.notifier_roles(
      array['magasin']::app_role[],
      'stock',
      v_titre,
      v_corps,
      '/besoin?tab=sorties'
    );
  elsif tg_op = 'UPDATE' and new.statut is distinct from old.statut then
    if new.statut = 'livree' then
      perform public.notifier_roles(
        array['traceur', 'matelassage']::app_role[],
        'stock',
        '✔ Tissu livré par le Magasin : ' || new.tissu_ref || ' (' || new.quantite_m::text || ' m)',
        coalesce('Cmd ' || v_ref || ' · ', '') || new.tissu_ref || case when new.tissu_couleur <> '' then ' ' || new.tissu_couleur else '' end,
        '/etape/traceur'
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notify_demande_tissu_after on public.demandes_tissu;
create trigger trg_notify_demande_tissu_after
  after insert or update on public.demandes_tissu
  for each row execute function public.trg_notify_demande_tissu();

-- ---------------------------------------------------------------------
-- 2. Chaîne -> Stock fini : fins de tâche chaîne + réception stock fini
-- ---------------------------------------------------------------------
create table if not exists public.chaine_fins_taches (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references public.commandes(id) on delete cascade,
  commande_ligne_id uuid references public.commande_lignes(id) on delete set null,
  chaine text not null check (chaine in ('chaine_1', 'chaine_2')),
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  qte_prevue integer not null check (qte_prevue > 0),
  note text not null default '',
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists idx_chaine_fins_taches_cmd on public.chaine_fins_taches (commande_id, created_at desc);
create index if not exists idx_chaine_fins_taches_chaine on public.chaine_fins_taches (chaine, created_at desc);

alter table public.chaine_fins_taches enable row level security;

drop policy if exists chaine_fins_select on public.chaine_fins_taches;
create policy chaine_fins_select on public.chaine_fins_taches for select to authenticated
  using (public.my_role() is not null);

drop policy if exists chaine_fins_insert on public.chaine_fins_taches;
create policy chaine_fins_insert on public.chaine_fins_taches for insert to authenticated
  with check (
    (chaine = 'chaine_1' and public.has_any_role(array['chef_chaine_1', 'ordo', 'responsable']::app_role[]))
    or (chaine = 'chaine_2' and public.has_any_role(array['chef_chaine_2', 'ordo', 'responsable']::app_role[]))
  );

grant select, insert on public.chaine_fins_taches to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'chaine_fins_taches'
  ) then
    alter publication supabase_realtime add table public.chaine_fins_taches;
  end if;
end $$;

-- Notification automatique vers Responsable Stock quand la Chaîne termine une tâche
create or replace function public.trg_notify_stock_fin_chaine()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text;
  v_chaine_lbl text;
begin
  select reference into v_ref from public.commandes where id = new.commande_id;
  v_chaine_lbl := case when new.chaine = 'chaine_1' then 'Chaîne 1' else 'Chaîne 2' end;

  perform public.notifier_roles(
    array['responsable_stock', 'ordo']::app_role[],
    'stock',
    '📦 Fin de chaîne (' || v_chaine_lbl || ') : ' || new.article || ' (' || new.qte_prevue::text || ' pcs)',
    coalesce('Cmd ' || v_ref || ' · ', '') || new.article
      || case when new.couleur <> '' then ' ' || new.couleur else '' end
      || case when new.taille <> '' then ' T.' || new.taille else '' end
      || ' — Prévu : ' || new.qte_prevue::text || ' pcs à réceptionner en stock fini',
    '/suivi-commandes'
  );

  perform public.record_last_update(
    new.commande_id,
    null,
    v_chaine_lbl || ' : tâche terminée (' || new.qte_prevue::text || ' pcs ' || new.article || ') → Alerte Stock fini'
  );

  return new;
end;
$$;

drop trigger if exists trg_notify_stock_fin_chaine_after on public.chaine_fins_taches;
create trigger trg_notify_stock_fin_chaine_after
  after insert on public.chaine_fins_taches
  for each row execute function public.trg_notify_stock_fin_chaine();

-- Colonnes additionnelles sur stock_receptions (idempotence anti-double saisie + lien fin chaîne + motif écart)
alter table public.stock_receptions
  add column if not exists chaine_fin_id uuid references public.chaine_fins_taches(id) on delete set null,
  add column if not exists motif_ecart text not null default '',
  add column if not exists client_request_id text;

create unique index if not exists idx_stock_receptions_client_req
  on public.stock_receptions (client_request_id)
  where client_request_id is not null;

create index if not exists idx_stock_receptions_chaine_fin
  on public.stock_receptions (chaine_fin_id)
  where chaine_fin_id is not null;

-- RPC transactionnelle : réception de la chaîne vers stock fini (partielle, dépassement avec motif, anti-double saisie)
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
  v_pf_id uuid;
  v_new_dispo integer;
  v_art text := trim(coalesce(p_article, ''));
  v_coul text := trim(coalesce(p_couleur, ''));
  v_tail text := trim(coalesce(p_taille, ''));
  v_motif text := trim(coalesce(p_motif_ecart, ''));
  v_note text := trim(coalesce(p_note, ''));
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
  if p_qte_prevue is not null and p_qte_prevue > 0 and v_total_apres > p_qte_prevue and v_motif = '' then
    raise exception 'Un motif est obligatoire lorsque la quantité totale reçue (%) dépasse la quantité prévue (%)', v_total_apres, p_qte_prevue;
  end if;

  -- 1. Enregistrer la réception
  insert into public.stock_receptions (
    commande_id, commande_ligne_id, article, couleur, taille,
    quantite, note, motif_ecart, chaine_fin_id, client_request_id,
    created_by, updated_by
  ) values (
    p_commande_id, p_commande_ligne_id, v_art, v_coul, v_tail,
    p_quantite,
    case when v_motif <> '' then concat_ws(' | ', nullif(v_note, ''), 'Motif surplus : ' || v_motif) else v_note end,
    v_motif,
    p_chaine_fin_id,
    nullif(trim(coalesce(p_client_request_id, '')), ''),
    auth.uid(), auth.uid()
  ) returning id into v_rec_id;

  -- 2. Ajouter au stock fini (produits_finis_stock) avec verrou FOR UPDATE
  select id, quantite_dispo into v_pf_id, v_new_dispo
  from public.produits_finis_stock
  where lower(trim(article)) = lower(v_art)
    and lower(trim(couleur)) = lower(v_coul)
    and lower(trim(taille)) = lower(v_tail)
  order by created_at asc
  limit 1
  for update;

  if v_pf_id is not null then
    v_new_dispo := v_new_dispo + p_quantite;
    update public.produits_finis_stock
       set quantite_dispo = v_new_dispo,
           updated_at = now()
     where id = v_pf_id;
  else
    v_new_dispo := p_quantite;
    insert into public.produits_finis_stock (article, couleur, taille, quantite_dispo, seuil_alerte, emplacement)
    values (v_art, v_coul, v_tail, p_quantite, 5, '')
    returning id into v_pf_id;
  end if;

  -- 3. Journaliser dans mouvements_stock
  insert into public.mouvements_stock (
    type_stock, type_mouvement, article, unite, quantite, stock_apres, commande_id, note, created_by
  ) values (
    'produit_fini',
    'entree',
    trim(v_art || case when v_coul <> '' then ' ' || v_coul else '' end || case when v_tail <> '' then ' T.' || v_tail else '' end),
    'pcs',
    p_quantite,
    v_new_dispo,
    p_commande_id,
    'Réception chaîne → stock fini' || case when v_motif <> '' then ' (Motif : ' || v_motif || ')' else '' end,
    auth.uid()
  );

  perform public.record_last_update(
    p_commande_id,
    null,
    'Stock fini : +' || p_quantite::text || ' pcs reçues de chaîne (' || v_art || case when v_tail <> '' then ' T.' || v_tail else '' end || ')'
  );

  return v_rec_id;
end;
$$;

revoke all on function public.enregistrer_reception_chaine_stock(uuid, uuid, text, text, text, integer, integer, text, text, uuid, text) from public, anon;
grant execute on function public.enregistrer_reception_chaine_stock(uuid, uuid, text, text, text, integer, integer, text, text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Ordre de production : modification de la quantité avec historique + motif
-- ---------------------------------------------------------------------
alter table public.historique
  add column if not exists motif text not null default '';

create or replace function public.modifier_quantite_ordre(
  p_ordre_id uuid,
  p_nouvelle_quantite integer,
  p_motif text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ordre public.ordres_production;
  v_old_qte integer;
  v_deja_produit integer := 0;
  v_motif text := trim(coalesce(p_motif, ''));
  v_cmd_ref text;
  v_modele_nom text;
  v_roles_to_notify app_role[];
begin
  -- Seuls Ordo et Responsable peuvent modifier (Admin est lecture seule selon migration 032)
  if auth.uid() is null or not public.has_any_role(array['ordo', 'responsable']::app_role[]) then
    raise exception 'Modification réservée au service Ordo / Responsable';
  end if;

  if p_nouvelle_quantite is null or p_nouvelle_quantite <= 0 then
    raise exception 'La nouvelle quantité doit être supérieure à 0';
  end if;

  if v_motif = '' then
    raise exception 'Un motif est obligatoire pour modifier la quantité d''un ordre de production';
  end if;

  select * into v_ordre
  from public.ordres_production
  where id = p_ordre_id
  for update;

  if not found then
    raise exception 'Ordre de production introuvable';
  end if;

  v_old_qte := v_ordre.quantite;

  -- Quantité déjà produite = max(paquets terminés, comptes rendus quantite_faite, réceptions stock liées)
  select greatest(
    coalesce((select sum(quantite) from public.bundles where ordre_id = p_ordre_id and sous_statut = 'termine'), 0),
    coalesce((select sum(cr.quantite_faite) from public.comptes_rendus cr join public.taches_jour t on t.id = cr.tache_id where t.ordre_id = p_ordre_id and cr.quantite_faite is not null), 0)
  )::integer into v_deja_produit;

  if p_nouvelle_quantite < v_deja_produit then
    raise exception 'La nouvelle quantité (%) ne peut pas être inférieure à la quantité déjà produite (%)', p_nouvelle_quantite, v_deja_produit;
  end if;

  if p_nouvelle_quantite = v_old_qte then
    return jsonb_build_object('ordre_id', p_ordre_id, 'old_qte', v_old_qte, 'new_qte', p_nouvelle_quantite, 'changed', false);
  end if;

  update public.ordres_production
     set quantite = p_nouvelle_quantite,
         updated_at = now()
   where id = p_ordre_id;

  -- Synchroniser quantite_prevue sur les tâches non terminées liées à cet ordre (recalcul besoin)
  update public.tache_details td
     set quantite_prevue = p_nouvelle_quantite,
         updated_at = now()
    from public.taches_jour tj
   where td.tache_id = tj.id
     and tj.ordre_id = p_ordre_id
     and tj.statut <> 'termine';

  -- Historique complet (ancienne valeur, nouvelle valeur, motif, auteur, date)
  insert into public.historique (
    entite, entite_id, ordre_id, action, champ, ancienne_valeur, nouvelle_valeur, motif, user_id
  ) values (
    'ordre_production', p_ordre_id, p_ordre_id, 'modification_quantite', 'quantite',
    v_old_qte::text, p_nouvelle_quantite::text, v_motif, auth.uid()
  );

  select reference into v_cmd_ref from public.commandes where id = v_ordre.commande_id;
  select nom into v_modele_nom from public.modeles where id = v_ordre.modele_id;

  v_roles_to_notify := array['magasin', 'responsable_stock', 'traceur', 'matelassage', 'coupe', 'ordo']::app_role[];
  perform public.notifier_roles(
    v_roles_to_notify,
    'alerte',
    '✏ Quantité OP modifiée : ' || v_ordre.numero || ' (' || v_old_qte::text || ' → ' || p_nouvelle_quantite::text || ' pcs)',
    coalesce('Cmd ' || v_cmd_ref || ' · ', '') || coalesce(v_modele_nom, '') || ' · Motif : ' || v_motif,
    '/ordres'
  );

  perform public.record_last_update(
    v_ordre.commande_id,
    null,
    'OP ' || v_ordre.numero || ' : quantité modifiée (' || v_old_qte::text || ' → ' || p_nouvelle_quantite::text || ' pcs) — ' || v_motif
  );

  return jsonb_build_object(
    'ordre_id', p_ordre_id,
    'old_qte', v_old_qte,
    'new_qte', p_nouvelle_quantite,
    'deja_produit', v_deja_produit,
    'changed', true
  );
end;
$$;

revoke all on function public.modifier_quantite_ordre(uuid, integer, text) from public, anon;
grant execute on function public.modifier_quantite_ordre(uuid, integer, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Modéliste : ne voir que les tâches qui lui sont explicitement assignées
--    (les anciennes tâches sans assigne_a restent visibles par Ordo/Responsable/Admin)
-- ---------------------------------------------------------------------
drop policy if exists taches_jour_worker_select on public.taches_jour;
create policy taches_jour_worker_select on public.taches_jour for select to authenticated
  using (
    public.my_role() is not null and (
      assigne_a = (select auth.uid())
      or (assigne_a is null and role_cible <> 'modeliste'::app_role and public.has_role(role_cible))
      or (public.has_role('traceur'::app_role) and role_cible = 'traceur'::app_role)
      or (public.has_role('matelassage'::app_role) and role_cible in ('matelassage'::app_role, 'traceur'::app_role))
      or (public.has_role('etiquetage'::app_role) and role_cible in ('etiquetage'::app_role, 'coupe'::app_role, 'responsable_picage'::app_role, 'responsable_broderie'::app_role, 'responsable_impression'::app_role))
      or (public.has_role('responsable_impression'::app_role) and role_cible in ('responsable_impression'::app_role, 'coupe'::app_role))
      or (public.has_role('responsable_picage'::app_role) and role_cible = 'responsable_picage'::app_role)
      or (public.has_role('responsable_broderie'::app_role) and role_cible in ('responsable_broderie'::app_role, 'responsable_picage'::app_role))
      or public.has_role('responsable_stock'::app_role)
      or public.has_role('commercial'::app_role)
    )
  );

drop policy if exists taches_jour_worker_update on public.taches_jour;
create policy taches_jour_worker_update on public.taches_jour for update to authenticated
  using (
    public.my_role() is not null and (
      assigne_a = (select auth.uid())
      or (assigne_a is null and role_cible <> 'modeliste'::app_role and public.has_role(role_cible))
    )
  )
  with check (
    public.my_role() is not null and (
      assigne_a = (select auth.uid())
      or (assigne_a is null and role_cible <> 'modeliste'::app_role and public.has_role(role_cible))
    )
  );

drop policy if exists tache_details_worker_select on public.tache_details;
create policy tache_details_worker_select on public.tache_details for select to authenticated
  using (
    exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.assigne_a = (select auth.uid())
          or (t.assigne_a is null and t.role_cible <> 'modeliste'::app_role and public.has_role(t.role_cible))
          or (public.has_role('traceur'::app_role) and t.role_cible = 'traceur'::app_role)
          or (public.has_role('matelassage'::app_role) and t.role_cible in ('matelassage'::app_role, 'traceur'::app_role))
          or (public.has_role('etiquetage'::app_role) and t.role_cible in ('etiquetage'::app_role, 'coupe'::app_role, 'responsable_picage'::app_role, 'responsable_broderie'::app_role, 'responsable_impression'::app_role))
          or (public.has_role('responsable_impression'::app_role) and t.role_cible in ('responsable_impression'::app_role, 'coupe'::app_role))
          or (public.has_role('responsable_picage'::app_role) and t.role_cible = 'responsable_picage'::app_role)
          or (public.has_role('responsable_broderie'::app_role) and t.role_cible in ('responsable_broderie'::app_role, 'responsable_picage'::app_role))
          or public.has_role('responsable_stock'::app_role)
          or public.has_role('commercial'::app_role)
        )
    )
  );

drop policy if exists tache_details_worker_update on public.tache_details;
create policy tache_details_worker_update on public.tache_details for update to authenticated
  using (
    exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.assigne_a = (select auth.uid())
          or (t.assigne_a is null and t.role_cible <> 'modeliste'::app_role and public.has_role(t.role_cible))
        )
    )
  )
  with check (
    exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.assigne_a = (select auth.uid())
          or (t.assigne_a is null and t.role_cible <> 'modeliste'::app_role and public.has_role(t.role_cible))
        )
    )
  );

drop policy if exists tache_details_worker_insert on public.tache_details;
create policy tache_details_worker_insert on public.tache_details for insert to authenticated
  with check (
    exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.assigne_a = (select auth.uid())
          or (t.assigne_a is null and t.role_cible <> 'modeliste'::app_role and public.has_role(t.role_cible))
        )
    )
  );
