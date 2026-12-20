-- =====================================================================
-- 030 – Évolutions atelier :
--   1. Modéliste : nouveaux types de travail (modele_base_type)
--   2. Notes visibles multi-rôles (commande_notes)
--   3. "Mis à jour" précis (commandes & taches_jour)
--   4. Semi-fini -> Étiquetage + restrictions stock côté base de données
--   5. Responsable Stock : réceptions manuelles + historique des corrections
--   6. Chef Chaîne 1 & 2 : réceptions chaîne séparées (chaine_receptions)
--   7. Alerte Ordo : sortie R&D / Chaîne Express -> Finition
--   8. Réservations multi-articles (groupe_id, confirmation_stock)
--   9. Droits Ordo, Admin KPI/pilotage, must_change_password
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Mettre à jour role_label_fr pour inclure les nouveaux rôles
-- ---------------------------------------------------------------------
create or replace function role_label_fr(r app_role) returns text language sql immutable as $$
  select case r
    when 'modeliste' then 'Modéliste'
    when 'traceur' then 'Traceur'
    when 'matelassage' then 'Matelassage'
    when 'coupe' then 'Coupe'
    when 'etiquetage' then 'Étiquetage'
    when 'semi_fini' then 'Semi-fini'
    when 'magasin_expedition' then 'Responsable Stock'
    when 'responsable_stock' then 'Responsable Stock'
    when 'responsable_impression' then 'Responsable Impression'
    when 'responsable_picage' then 'Responsable Picage'
    when 'responsable_broderie' then 'Responsable Machine Broderie'
    when 'responsable_rd_express' then 'Responsable R&D / Chaîne Express'
    when 'commercial' then 'Commercial'
    when 'responsable' then 'Responsable'
    when 'ordo' then 'Ordo'
    when 'chef_chaine_1' then 'Chef Chaîne 1'
    when 'chef_chaine_2' then 'Chef Chaîne 2'
    when 'admin' then 'Administrateur'
  end
$$;

-- ---------------------------------------------------------------------
-- 2. Modéliste : élargir la contrainte modele_base_type aux 3 nouveaux types
--    (tout en préservant la compatibilité des anciennes valeurs existantes)
-- ---------------------------------------------------------------------
do $$
declare
  v_con text;
begin
  for v_con in
    select conname from pg_constraint
    where conrelid = 'commande_lignes'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%modele_base_type%'
  loop
    execute format('alter table commande_lignes drop constraint %I', v_con);
  end loop;
end $$;

alter table commande_lignes
  add constraint commande_lignes_modele_base_type_check
  check (
    modele_base_type is null
    or modele_base_type in (
      'creation_nouveau',
      'modification_base_ordinaire',
      'reassort_produit_existant',
      'existant',
      'nouvelle_base',
      'modification'
    )
  );

-- ---------------------------------------------------------------------
-- 3. Profils : must_change_password (changement de mot de passe 1ère connexion)
-- ---------------------------------------------------------------------
alter table profiles
  add column if not exists must_change_password boolean not null default false;

create or replace function clear_must_change_password() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Non authentifié';
  end if;
  update profiles set must_change_password = false where id = auth.uid();
end $$;

revoke all on function clear_must_change_password() from public, anon;
grant execute on function clear_must_change_password() to authenticated;

-- Mettre à jour admin_create_user pour supporter p_must_change_password (sans mot de passe par défaut)
create or replace function admin_create_user(
  p_email text,
  p_password text,
  p_full_name text,
  p_role app_role,
  p_phone text default null,
  p_actif boolean default true,
  p_extra_roles app_role[] default '{}'::app_role[],
  p_must_change_password boolean default false
) returns uuid
language plpgsql
security definer
set search_path = public, extensions, auth
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := trim(coalesce(p_full_name, ''));
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
  v_uid uuid := gen_random_uuid();
  v_r app_role;
begin
  if auth.uid() is null or not public.has_role('admin') then
    raise exception 'Accès réservé aux administrateurs';
  end if;

  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Adresse e-mail invalide';
  end if;
  if coalesce(length(p_password), 0) < 6 then
    raise exception 'Mot de passe trop court (6 caractères minimum)';
  end if;
  if v_name = '' then
    raise exception 'Indiquez le nom complet';
  end if;

  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Un compte existe déjà avec cet e-mail';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    is_sso_user, is_anonymous,
    confirmation_token, recovery_token, email_change,
    email_change_token_new, email_change_token_current, reauthentication_token,
    created_at, updated_at
  ) values (
    '00000000-0000-0000-0000-000000000000',
    v_uid,
    'authenticated',
    'authenticated',
    v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', v_name),
    false,
    false,
    '', '', '', '', '', '',
    now(),
    now()
  );

  insert into auth.identities (
    id, user_id, identity_data, provider, provider_id,
    last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(),
    v_uid,
    jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
    'email',
    v_uid::text,
    now(),
    now(),
    now()
  );

  insert into public.profiles (id, full_name, role, phone, actif, must_change_password)
  values (v_uid, v_name, p_role, v_phone, coalesce(p_actif, true), coalesce(p_must_change_password, false))
  on conflict (id) do update set
    full_name = excluded.full_name,
    role = excluded.role,
    phone = excluded.phone,
    actif = excluded.actif,
    must_change_password = excluded.must_change_password;

  if p_extra_roles is not null then
    foreach v_r in array p_extra_roles loop
      if v_r <> p_role then
        insert into public.user_roles (user_id, role)
        values (v_uid, v_r)
        on conflict do nothing;
      end if;
    end loop;
  end if;

  return v_uid;
end $$;

revoke all on function admin_create_user(text, text, text, app_role, text, boolean, app_role[], boolean) from public, anon;
grant execute on function admin_create_user(text, text, text, app_role, text, boolean, app_role[], boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 4. "Mis à jour" précis sur commandes et taches_jour
-- ---------------------------------------------------------------------
alter table commandes
  add column if not exists last_update_at timestamptz,
  add column if not exists last_update_by text,
  add column if not exists last_update_role text,
  add column if not exists last_update_summary text;

alter table taches_jour
  add column if not exists last_update_at timestamptz,
  add column if not exists last_update_by text,
  add column if not exists last_update_role text,
  add column if not exists last_update_summary text;

create or replace function record_last_update(
  p_commande_id uuid,
  p_tache_id uuid,
  p_summary text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_role_label text;
  v_now timestamptz := now();
begin
  if auth.uid() is not null then
    select full_name, role_label_fr(role)
      into v_name, v_role_label
    from profiles where id = auth.uid();
  end if;
  v_name := coalesce(nullif(v_name, ''), 'Système');
  v_role_label := coalesce(nullif(v_role_label, ''), 'Atelier');

  if p_tache_id is not null then
    update taches_jour
       set last_update_at = v_now,
           last_update_by = v_name,
           last_update_role = v_role_label,
           last_update_summary = p_summary
     where id = p_tache_id;
  end if;

  if p_commande_id is not null then
    update commandes
       set last_update_at = v_now,
           last_update_by = v_name,
           last_update_role = v_role_label,
           last_update_summary = p_summary
     where id = p_commande_id;
  end if;
end $$;

revoke all on function record_last_update(uuid, uuid, text) from public, anon;
grant execute on function record_last_update(uuid, uuid, text) to authenticated;

-- Trigger automatique sur taches_jour lors de changement de statut ou d'assignation
create or replace function trg_taches_jour_last_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_summary text;
  v_statut_fr text;
begin
  if tg_op = 'INSERT' then
    v_summary := role_label_fr(new.role_cible) || ' : tâche créée (' || new.titre || ')';
    perform record_last_update(new.commande_id, new.id, v_summary);
    return new;
  end if;

  if new.statut is distinct from old.statut then
    v_statut_fr := case new.statut
      when 'a_faire' then 'À faire'
      when 'en_cours' then 'Démarrée'
      when 'termine' then 'Terminée'
      when 'bloque' then 'Bloquée'
      when 'non_fait' then 'Non faite'
      else new.statut::text
    end;
    v_summary := role_label_fr(new.role_cible) || ' : ' || v_statut_fr || ' (' || new.titre || ')';
    perform record_last_update(new.commande_id, new.id, v_summary);
  end if;
  return new;
end $$;

drop trigger if exists trg_taches_jour_last_update_after on taches_jour;
create trigger trg_taches_jour_last_update_after
  after insert or update of statut on taches_jour
  for each row execute function trg_taches_jour_last_update();

-- ---------------------------------------------------------------------
-- 5. Notes visibles (commande_notes) — partagées entre tous les rôles
-- ---------------------------------------------------------------------
create table if not exists commande_notes (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid references commandes(id) on delete cascade,
  tache_id uuid references taches_jour(id) on delete cascade,
  contenu text not null check (length(trim(contenu)) > 0),
  auteur_id uuid references profiles(id) default auth.uid(),
  auteur_nom text not null default '',
  auteur_role text not null default '',
  created_at timestamptz not null default now(),
  check (commande_id is not null or tache_id is not null)
);

create index if not exists idx_commande_notes_commande on commande_notes(commande_id, created_at desc);
create index if not exists idx_commande_notes_tache on commande_notes(tache_id, created_at desc);

create or replace function commande_notes_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_nom text;
  v_role text;
begin
  if new.auteur_id is null then
    new.auteur_id := auth.uid();
  end if;
  if new.auteur_id is not null then
    select full_name, role_label_fr(role) into v_nom, v_role
    from profiles where id = new.auteur_id;
    if coalesce(new.auteur_nom, '') = '' then
      new.auteur_nom := coalesce(v_nom, 'Utilisateur');
    end if;
    if coalesce(new.auteur_role, '') = '' then
      new.auteur_role := coalesce(v_role, '');
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_commande_notes_before on commande_notes;
create trigger trg_commande_notes_before
  before insert on commande_notes
  for each row execute function commande_notes_before_insert();

create or replace function commande_notes_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform record_last_update(
    new.commande_id,
    new.tache_id,
    coalesce(nullif(new.auteur_role, ''), 'Note') || ' : note ajoutée — ' || left(new.contenu, 80)
  );
  return new;
end $$;

drop trigger if exists trg_commande_notes_after on commande_notes;
create trigger trg_commande_notes_after
  after insert on commande_notes
  for each row execute function commande_notes_after_insert();

alter table commande_notes enable row level security;

drop policy if exists commande_notes_select on commande_notes;
create policy commande_notes_select on commande_notes for select to authenticated
  using (my_role() is not null);

drop policy if exists commande_notes_insert on commande_notes;
create policy commande_notes_insert on commande_notes for insert to authenticated
  with check (my_role() is not null);

grant select, insert on commande_notes to authenticated;

do $$ begin
  alter publication supabase_realtime add table commande_notes;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- 6. Semi-fini -> Étiquetage & restrictions stock côté base de données
-- ---------------------------------------------------------------------
do $$
declare
  v_con text;
begin
  for v_con in
    select conname from pg_constraint
    where conrelid = 'semi_fini_mouvements'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type_mouvement%'
  loop
    execute format('alter table semi_fini_mouvements drop constraint %I', v_con);
  end loop;
end $$;

alter table semi_fini_mouvements
  add constraint semi_fini_mouvements_type_mouvement_check
  check (type_mouvement in ('ajout', 'etiquete', 'production', 'remise_etiquetage'));

create index if not exists idx_sf_mouvements_commande on semi_fini_mouvements(commande_id);
create index if not exists idx_sf_mouvements_dest on semi_fini_mouvements(destination);

-- Trigger de garde côté DB sur semi_fini_stock : impossible que la somme des sorties dépasse qte_coupe_initial
create or replace function check_semi_fini_stock_available() returns trigger
language plpgsql as $$
declare
  v_total_sorti int := 0;
  v_elem jsonb;
begin
  if new.qte_coupe_initial is not null then
    if new.sorties is not null and jsonb_typeof(new.sorties) = 'array' then
      for v_elem in select * from jsonb_array_elements(new.sorties)
      loop
        v_total_sorti := v_total_sorti + coalesce((v_elem->>'quantite')::int, 0);
      end loop;
    end if;
    if v_total_sorti > new.qte_coupe_initial then
      raise exception 'Stock semi-fini insuffisant : % disponible(s), % demandé(s) au total',
        greatest(0, new.qte_coupe_initial - (v_total_sorti - coalesce((new.sorties->(jsonb_array_length(new.sorties)-1)->>'quantite')::int, 0))),
        v_total_sorti;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_check_semi_fini_stock_available on semi_fini_stock;
create trigger trg_check_semi_fini_stock_available
  before insert or update of sorties, qte_coupe_initial on semi_fini_stock
  for each row execute function check_semi_fini_stock_available();

-- RPC atomique de déduction du stock semi-fini (utilisée pour remise à Étiquetage, étiquetage, envoi production/chaîne)
create or replace function deduire_stock_semi_fini(
  p_semi_fini_id uuid,
  p_quantite int,
  p_type_mouvement text,
  p_commande_id uuid default null,
  p_tache_id uuid default null,
  p_destination text default '',
  p_operateur text default '',
  p_note text default '',
  p_date date default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_row semi_fini_stock;
  v_sorties jsonb;
  v_total_sorti int := 0;
  v_elem jsonb;
  v_dispo int;
  v_next_sorties jsonb;
  v_next_etat text;
  v_date date := coalesce(p_date, today_tn());
  v_summary text;
begin
  if not has_any_role(array['admin','responsable','ordo','etiquetage','coupe','semi_fini','responsable_stock']::app_role[]) then
    raise exception 'Permission refusée pour modifier le stock semi-fini';
  end if;

  if p_quantite is null or p_quantite <= 0 then
    raise exception 'La quantité doit être supérieure à 0';
  end if;

  if p_type_mouvement not in ('remise_etiquetage', 'etiquete', 'production') then
    raise exception 'Type de mouvement invalide : %', p_type_mouvement;
  end if;

  select * into v_row from semi_fini_stock where id = p_semi_fini_id for update;
  if not found then
    raise exception 'Lot semi-fini introuvable en stock';
  end if;

  v_sorties := coalesce(v_row.sorties, '[]'::jsonb);
  if jsonb_typeof(v_sorties) = 'array' then
    for v_elem in select * from jsonb_array_elements(v_sorties)
    loop
      v_total_sorti := v_total_sorti + coalesce((v_elem->>'quantite')::int, 0);
    end loop;
  end if;

  if v_row.qte_coupe_initial is not null then
    v_dispo := greatest(0, v_row.qte_coupe_initial - v_total_sorti);
    if p_quantite > v_dispo then
      raise exception 'Stock semi-fini insuffisant pour « % » : % pièce(s) disponible(s), % demandée(s)',
        v_row.article, v_dispo, p_quantite;
    end if;
  else
    v_dispo := null;
  end if;

  v_next_sorties := v_sorties || jsonb_build_array(jsonb_build_object('date', v_date::text, 'quantite', p_quantite));
  v_next_etat := case
    when v_row.qte_coupe_initial is not null and (v_total_sorti + p_quantite) >= v_row.qte_coupe_initial then 'sorti'
    when p_type_mouvement = 'production' then 'pret a couture'
    when p_type_mouvement = 'remise_etiquetage' then 'en cours'
    else v_row.etat
  end;

  update semi_fini_stock
     set sorties = v_next_sorties,
         etat = v_next_etat
   where id = p_semi_fini_id;

  insert into semi_fini_mouvements(
    date_mouvement, semi_fini_id, tache_id, commande_id,
    type_mouvement, article, couleur, taille, quantite,
    destination, operateur, note, created_by
  ) values (
    v_date, p_semi_fini_id, p_tache_id, p_commande_id,
    p_type_mouvement, v_row.article, v_row.couleur, v_row.taille, p_quantite,
    coalesce(p_destination, ''), coalesce(p_operateur, ''), coalesce(p_note, ''), auth.uid()
  );

  v_summary := case p_type_mouvement
    when 'remise_etiquetage' then 'Semi-fini remis à Étiquetage : ' || p_quantite || ' pcs (' || v_row.article || ')'
    when 'etiquete' then 'Étiquetage : ' || p_quantite || ' pcs étiquetées (' || v_row.article || ')'
    else 'Envoi production : ' || p_quantite || ' pcs (' || v_row.article || ')'
  end;
  perform record_last_update(p_commande_id, p_tache_id, v_summary);

  return jsonb_build_object(
    'restant', case when v_row.qte_coupe_initial is not null then greatest(0, v_row.qte_coupe_initial - (v_total_sorti + p_quantite)) else null end,
    'etat', v_next_etat
  );
end $$;

revoke all on function deduire_stock_semi_fini(uuid, int, text, uuid, uuid, text, text, text, date) from public, anon;
grant execute on function deduire_stock_semi_fini(uuid, int, text, uuid, uuid, text, text, text, date) to authenticated;

-- Garde DB sur stock_matieres (impossible de passer sous 0)
create or replace function check_stock_matieres_non_negative() returns trigger
language plpgsql as $$
begin
  if new.stock_dispo < 0 then
    raise exception 'Stock matière insuffisant pour « % » : % % disponible(s)',
      new.nom, coalesce(old.stock_dispo, 0), new.unite;
  end if;
  return new;
end $$;

drop trigger if exists trg_check_stock_matieres_non_negative on stock_matieres;
create trigger trg_check_stock_matieres_non_negative
  before insert or update of stock_dispo on stock_matieres
  for each row execute function check_stock_matieres_non_negative();

-- ---------------------------------------------------------------------
-- 7. Responsable Stock : réceptions manuelles + historique des corrections
-- ---------------------------------------------------------------------
create table if not exists stock_receptions (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references commandes(id) on delete cascade,
  commande_ligne_id uuid references commande_lignes(id) on delete set null,
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  quantite int not null check (quantite >= 0),
  note text not null default '',
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid references profiles(id),
  updated_at timestamptz not null default now()
);

create index if not exists idx_stock_receptions_commande on stock_receptions(commande_id, created_at desc);
create index if not exists idx_stock_receptions_ligne on stock_receptions(commande_ligne_id);

create table if not exists stock_receptions_historique (
  id uuid primary key default gen_random_uuid(),
  reception_id uuid references stock_receptions(id) on delete set null,
  commande_id uuid not null references commandes(id) on delete cascade,
  commande_ligne_id uuid references commande_lignes(id) on delete set null,
  action text not null check (action in ('creation', 'modification', 'suppression')),
  ancienne_quantite int,
  nouvelle_quantite int,
  ancienne_note text,
  nouvelle_note text,
  changed_by uuid references profiles(id) default auth.uid(),
  changed_at timestamptz not null default now()
);

create index if not exists idx_stock_receptions_histo_cmd on stock_receptions_historique(commande_id, changed_at desc);
create index if not exists idx_stock_receptions_histo_rec on stock_receptions_historique(reception_id);

create or replace function trg_stock_receptions_before_update() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists trg_stock_receptions_bu on stock_receptions;
create trigger trg_stock_receptions_bu
  before update on stock_receptions
  for each row execute function trg_stock_receptions_before_update();

create or replace function trg_stock_receptions_audit() returns trigger
language plpgsql security definer set search_path = public as $$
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
    return old;
  end if;
  return null;
end $$;

drop trigger if exists trg_stock_receptions_audit_after on stock_receptions;
create trigger trg_stock_receptions_audit_after
  after insert or update or delete on stock_receptions
  for each row execute function trg_stock_receptions_audit();

alter table stock_receptions enable row level security;
alter table stock_receptions_historique enable row level security;

drop policy if exists stock_receptions_select on stock_receptions;
create policy stock_receptions_select on stock_receptions for select to authenticated
  using (my_role() is not null);

drop policy if exists stock_receptions_write on stock_receptions;
create policy stock_receptions_write on stock_receptions for all to authenticated
  using (has_any_role(array['responsable_stock','ordo']::app_role[]))
  with check (has_any_role(array['responsable_stock','ordo']::app_role[]));

drop policy if exists stock_receptions_histo_select on stock_receptions_historique;
create policy stock_receptions_histo_select on stock_receptions_historique for select to authenticated
  using (my_role() is not null);

grant select, insert, update, delete on stock_receptions to authenticated;
grant select on stock_receptions_historique to authenticated;

do $$ begin
  alter publication supabase_realtime add table stock_receptions;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- 8. Chef Chaîne 1 & 2 : réceptions chaîne séparées (chaine_receptions)
-- ---------------------------------------------------------------------
create table if not exists chaine_receptions (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid references commandes(id) on delete cascade,
  mouvement_id uuid references semi_fini_mouvements(id) on delete set null,
  chaine text not null check (chaine in ('chaine_1', 'chaine_2')),
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  quantite int not null check (quantite > 0),
  received_by uuid references profiles(id) default auth.uid(),
  received_at timestamptz not null default now(),
  note text not null default ''
);

create index if not exists idx_chaine_receptions_chaine on chaine_receptions(chaine, received_at desc);
create index if not exists idx_chaine_receptions_commande on chaine_receptions(commande_id);

create or replace function trg_chaine_receptions_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_label text;
begin
  v_label := case new.chaine when 'chaine_1' then 'Chef Chaîne 1' else 'Chef Chaîne 2' end;
  perform record_last_update(
    new.commande_id, null,
    v_label || ' : ' || new.quantite || ' pcs reçues (' || new.article || ')'
  );
  return new;
end $$;

drop trigger if exists trg_chaine_receptions_after_ins on chaine_receptions;
create trigger trg_chaine_receptions_after_ins
  after insert on chaine_receptions
  for each row execute function trg_chaine_receptions_after();

alter table chaine_receptions enable row level security;

drop policy if exists chaine_receptions_select on chaine_receptions;
create policy chaine_receptions_select on chaine_receptions for select to authenticated
  using (my_role() is not null);

drop policy if exists chaine_receptions_insert on chaine_receptions;
create policy chaine_receptions_insert on chaine_receptions for insert to authenticated
  with check (
    (chaine = 'chaine_1' and has_any_role(array['chef_chaine_1','ordo','responsable']::app_role[]))
    or (chaine = 'chaine_2' and has_any_role(array['chef_chaine_2','ordo','responsable']::app_role[]))
  );

grant select, insert on chaine_receptions to authenticated;

do $$ begin
  alter publication supabase_realtime add table chaine_receptions;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- 9. Alerte Ordo : sortie R&D / Chaîne Express -> Finition
-- ---------------------------------------------------------------------
create or replace function notify_ordo_rd_express_finition() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cmd record;
  v_delta int;
  v_chaine_label text;
  v_heure text;
begin
  v_delta := coalesce(new.rd_express_qte_finition, 0) - coalesce(old.rd_express_qte_finition, 0);
  if v_delta <= 0 then
    return new;
  end if;

  select c.id, c.reference, c.chaine_production, cl.nom as client_nom
    into v_cmd
  from commandes c
  left join clients cl on cl.id = c.client_id
  where c.id = new.commande_id;

  if v_cmd.id is null or v_cmd.chaine_production not in ('rd', 'chaine_express') then
    return new;
  end if;

  v_chaine_label := case v_cmd.chaine_production when 'rd' then 'R&D' else 'Chaîne Express' end;
  v_heure := to_char(now() at time zone 'Africa/Tunis', 'HH24:MI');

  perform notifier_roles(
    array['ordo', 'responsable']::app_role[],
    'finition',
    'Sortie ' || v_chaine_label || ' → Finition : ' || v_cmd.reference,
    v_delta || ' pcs (' || coalesce(v_cmd.client_nom, 'Client') || ') · ' || v_chaine_label || ' · ' || v_heure,
    '/etape/rd-express'
  );

  perform record_last_update(
    v_cmd.id, null,
    v_chaine_label || ' → Finition : ' || v_delta || ' pcs à ' || v_heure
  );

  return new;
end $$;

drop trigger if exists trg_notify_ordo_rd_express_finition on commande_lignes;
create trigger trg_notify_ordo_rd_express_finition
  after update of rd_express_qte_finition on commande_lignes
  for each row execute function notify_ordo_rd_express_finition();

-- Trigger pour les lots R&D / Chaîne Express autonomes (sans commande_id) dans tache_details
create or replace function notify_ordo_rd_express_standalone() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_prev text := coalesce(old.extras->>'rd_express_finition', '');
  v_next text := coalesce(new.extras->>'rd_express_finition', '');
  v_dest text := coalesce(new.extras->>'etiquetage_destination', '');
  v_qte text := coalesce(nullif(new.extras->>'qte_etiquetee', ''), new.quantite_prevue::text, '0');
  v_titre text;
  v_chaine_label text;
  v_heure text;
begin
  if v_prev <> '1' and v_next = '1' and v_dest in ('rd', 'chaine_express') then
    select titre into v_titre from taches_jour where id = new.tache_id;
    v_chaine_label := case v_dest when 'rd' then 'R&D' else 'Chaîne Express' end;
    v_heure := to_char(now() at time zone 'Africa/Tunis', 'HH24:MI');

    perform notifier_roles(
      array['ordo', 'responsable']::app_role[],
      'finition',
      'Sortie ' || v_chaine_label || ' → Finition : ' || coalesce(v_titre, 'Lot'),
      v_qte || ' pcs · ' || v_chaine_label || ' · ' || v_heure,
      '/etape/rd-express'
    );
  end if;
  return new;
end $$;

drop trigger if exists trg_notify_ordo_rd_express_standalone on tache_details;
create trigger trg_notify_ordo_rd_express_standalone
  after update of extras on tache_details
  for each row execute function notify_ordo_rd_express_standalone();

-- ---------------------------------------------------------------------
-- 10. Réservations multi-articles (groupe_id & confirmation_stock par article)
-- ---------------------------------------------------------------------
alter table reservations_stock
  add column if not exists groupe_id uuid,
  add column if not exists confirmation_stock text not null default 'existe'
    check (confirmation_stock in ('en_attente', 'existe', 'rupture'));

create index if not exists idx_reservations_stock_groupe on reservations_stock(groupe_id);

-- Mettre à jour le trigger reservations_stock_sync_pf() pour ne déduire le stock que lorsque confirmation_stock = 'existe'
create or replace function reservations_stock_sync_pf() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_dispo int;
  v_label text;
  v_old_deduit boolean;
  v_new_deduit boolean;
begin
  if tg_op = 'INSERT' then
    if new.produit_fini_id is not null and new.statut <> 'annulee' and new.confirmation_stock = 'existe' then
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
    v_old_deduit := (old.produit_fini_id is not null and old.statut <> 'annulee' and old.confirmation_stock = 'existe');
    v_new_deduit := (new.produit_fini_id is not null and new.statut <> 'annulee' and new.confirmation_stock = 'existe');

    -- Passage de non-déduit -> déduit (ex: confirmation 'existe' par Responsable Stock ou réactivation)
    if not v_old_deduit and v_new_deduit then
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
      values ('produit_fini', 'sortie', v_label, 'pcs', new.quantite, v_dispo - new.quantite, new.commande_id, 'Confirmation réservation produit existant', auth.uid());

    -- Passage de déduit -> non-déduit (ex: annulation ou passage en rupture) -> restituer le stock
    elsif v_old_deduit and not v_new_deduit then
      select quantite_dispo, trim(article || case when couleur <> '' then ' ' || couleur else '' end || case when taille <> '' then ' (' || taille || ')' else '' end)
        into v_dispo, v_label
      from produits_finis_stock where id = old.produit_fini_id for update;
      if found then
        update produits_finis_stock set quantite_dispo = quantite_dispo + old.quantite where id = old.produit_fini_id;
        insert into mouvements_stock(type_stock, type_mouvement, article, unite, quantite, stock_apres, commande_id, note, created_by)
        values ('produit_fini', 'entree', v_label, 'pcs', old.quantite, v_dispo + old.quantite, old.commande_id, 'Restitution stock (réservation annulée / rupture)', auth.uid());
      end if;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.produit_fini_id is not null and old.statut = 'reservee' and old.confirmation_stock = 'existe' then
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

-- ---------------------------------------------------------------------
-- 11. Droits RLS pour Ordo sur les tables opérationnelles
--     (sans toucher aux droits existants de responsable ni d'admin)
-- ---------------------------------------------------------------------

-- commandes
drop policy if exists commandes_ecriture on commandes;
create policy commandes_ecriture on commandes for insert to authenticated
  with check (has_any_role(array['admin','responsable','ordo','commercial']::app_role[]));

drop policy if exists commandes_maj on commandes;
create policy commandes_maj on commandes for update to authenticated
  using (has_any_role(array['admin','responsable','ordo','commercial','etiquetage','responsable_stock','responsable_rd_express']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','commercial','etiquetage','responsable_stock','responsable_rd_express']::app_role[]));

-- commande_lignes
drop policy if exists lignes_ecriture on commande_lignes;
create policy lignes_ecriture on commande_lignes for insert to authenticated
  with check (has_any_role(array['admin','responsable','ordo','commercial']::app_role[]));

drop policy if exists lignes_maj on commande_lignes;
create policy lignes_maj on commande_lignes for update to authenticated
  using (has_any_role(array['admin','responsable','ordo','commercial','responsable_stock','modeliste','responsable_rd_express']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','commercial','responsable_stock','modeliste','responsable_rd_express']::app_role[]));

-- clients & modeles
drop policy if exists clients_ordo_write on clients;
create policy clients_ordo_write on clients for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','commercial']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','commercial']::app_role[]));

drop policy if exists modeles_ordo_write on modeles;
create policy modeles_ordo_write on modeles for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','commercial']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','commercial']::app_role[]));

-- taches_jour & tache_details & tache_modeles
drop policy if exists taches_jour_ordo_all on taches_jour;
create policy taches_jour_ordo_all on taches_jour for all to authenticated
  using (has_role('ordo'))
  with check (has_role('ordo'));

drop policy if exists tache_details_ordo_all on tache_details;
create policy tache_details_ordo_all on tache_details for all to authenticated
  using (has_role('ordo'))
  with check (has_role('ordo'));

drop policy if exists tache_modeles_ordo_all on tache_modeles;
create policy tache_modeles_ordo_all on tache_modeles for all to authenticated
  using (has_role('ordo'))
  with check (has_role('ordo'));

drop policy if exists task_images_ordo_all on task_images;
create policy task_images_ordo_all on task_images for all to authenticated
  using (has_role('ordo'))
  with check (has_role('ordo'));

-- semi_fini_stock & semi_fini_mouvements
drop policy if exists semi_fini_stock_write on semi_fini_stock;
create policy semi_fini_stock_write on semi_fini_stock for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','semi_fini','coupe','etiquetage','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','semi_fini','coupe','etiquetage','responsable_stock']::app_role[]));

drop policy if exists sf_mouvements_write on semi_fini_mouvements;
create policy sf_mouvements_write on semi_fini_mouvements for insert to authenticated
  with check (has_any_role(array['admin','responsable','ordo','etiquetage','coupe','semi_fini','responsable_stock']::app_role[]));

drop policy if exists sf_mouvements_delete on semi_fini_mouvements;
create policy sf_mouvements_delete on semi_fini_mouvements for delete to authenticated
  using (has_any_role(array['admin','responsable','ordo','etiquetage']::app_role[]));

-- reservations_stock & produits_finis_stock & mouvements_stock & stock_matieres & besoin_overrides & restes_stock
drop policy if exists reservations_stock_write on reservations_stock;
create policy reservations_stock_write on reservations_stock for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]));

drop policy if exists produits_finis_stock_write on produits_finis_stock;
create policy produits_finis_stock_write on produits_finis_stock for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]));

drop policy if exists mouvements_stock_insert on mouvements_stock;
create policy mouvements_stock_insert on mouvements_stock for insert to authenticated
  with check (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]));

drop policy if exists stock_ecriture on stock_matieres;
create policy stock_ecriture on stock_matieres for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]));

drop policy if exists overrides_ecriture on besoin_overrides;
create policy overrides_ecriture on besoin_overrides for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','responsable_stock','traceur']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','responsable_stock','traceur']::app_role[]));

drop policy if exists restes_write on restes_stock;
create policy restes_write on restes_stock for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','responsable_stock','etiquetage']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','responsable_stock','etiquetage']::app_role[]));

drop policy if exists catalogue_produits_manager_write on catalogue_produits;
create policy catalogue_produits_manager_write on catalogue_produits for all to authenticated
  using (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','ordo','responsable_stock']::app_role[]));

-- reclamations & reclamation_lignes & sous_traitants & ordres_production
drop policy if exists reclamations_ordo_all on reclamations;
create policy reclamations_ordo_all on reclamations for all to authenticated
  using (has_role('ordo'))
  with check (has_role('ordo'));

drop policy if exists reclamation_lignes_ordo_all on reclamation_lignes;
create policy reclamation_lignes_ordo_all on reclamation_lignes for all to authenticated
  using (has_role('ordo'))
  with check (has_role('ordo'));

drop policy if exists ordres_ordo_all on ordres_production;
create policy ordres_ordo_all on ordres_production for all to authenticated
  using (has_role('ordo'))
  with check (has_role('ordo'));

-- Notifications : inclure ordo dans les alertes de blocage / retard
create or replace function generer_alertes_plan_jour()
returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
  v_heure_debut text;
  v_delai_min int;
  v_seuil_demarrage timestamptz;
begin
  if my_role() is null then return 0; end if;

  select coalesce((select valeur from parametres_atelier where cle = 'heure_debut_equipe'), '08:00') into v_heure_debut;
  select coalesce((select valeur::int from parametres_atelier where cle = 'delai_alerte_demarrage_min'), 60) into v_delai_min;
  v_seuil_demarrage := ((today_tn()::text || ' ' || v_heure_debut)::timestamp at time zone 'Africa/Tunis') + make_interval(mins => v_delai_min);

  for r in
    select id, titre, role_cible, date
    from taches_jour
    where statut in ('a_faire', 'en_cours') and echeance is not null and echeance < now()
  loop
    perform notifier_roles(
      array['admin','responsable','ordo']::app_role[],
      'retard',
      'Tâche en retard : ' || r.titre,
      role_label_fr(r.role_cible) || ' · échéance dépassée',
      '/bilan?date=' || r.date::text,
      'tache_retard:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;

  if now() > v_seuil_demarrage then
    for r in
      select id, titre, role_cible
      from taches_jour
      where date = today_tn() and statut = 'a_faire' and origine = 'manuelle'
    loop
      perform notifier_roles(
        array['admin','responsable','ordo']::app_role[],
        'retard',
        'Non démarrée : ' || r.titre,
        role_label_fr(r.role_cible) || ' · pas encore commencée',
        '/plan-du-jour',
        'tache_non_dem:' || r.id || ':' || today_tn()
      );
      n := n + 1;
    end loop;
  end if;

  for r in
    select t.id, t.titre, d.tissu_ref, d.tissu_dispo_m, (d.extras->>'conso_estimee')::numeric as conso
    from taches_jour t
    join tache_details d on d.tache_id = t.id
    where t.date >= today_tn()
      and t.statut <> 'termine'
      and d.tissu_dispo_m is not null
      and (d.extras->>'conso_estimee') ~ '^[0-9]+(\.[0-9]+)?$'
      and d.tissu_dispo_m < (d.extras->>'conso_estimee')::numeric
  loop
    perform notifier_roles(
      array['admin','responsable','ordo','responsable_stock']::app_role[],
      'stock',
      'Tissu insuffisant : ' || coalesce(nullif(r.tissu_ref, ''), r.titre),
      'Disponible ' || r.tissu_dispo_m || ' m < estimé ' || r.conso || ' m',
      '/plan-du-jour',
      'tissu_court:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;

  for r in
    select distinct c.id, c.reference, c.date_livraison
    from taches_jour t
    join commandes c on c.id = t.commande_id
    where t.statut <> 'termine'
      and c.date_livraison is not null
      and c.date_livraison <= today_tn() + 1
  loop
    perform notifier_roles(
      array['admin','responsable','ordo']::app_role[],
      'retard',
      'Livraison à risque : ' || r.reference,
      'Livraison prévue le ' || to_char(r.date_livraison, 'DD/MM/YYYY') || ' avec tâches en cours',
      '/suivi-commandes',
      'liv_risque:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;

  return n;
end $$;
