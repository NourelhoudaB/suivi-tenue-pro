-- =====================================================================
-- 008 – Patch 2 : Multi-rôles (user_roles), types de travail,
--       sous-traitants, restes et réclamations
-- =====================================================================

-- 1. Multi-rôles par utilisateur : user_roles
create table if not exists user_roles (
  user_id uuid not null references profiles(id) on delete cascade,
  role app_role not null,
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

-- Initialiser user_roles depuis profiles.role
insert into user_roles(user_id, role)
select id, role from profiles
on conflict do nothing;

-- Synchroniser profiles.role -> user_roles automatiquement
create or replace function sync_profile_role_to_user_roles() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into user_roles(user_id, role) values (new.id, new.role) on conflict do nothing;
  return new;
end $$;

drop trigger if exists trg_profiles_sync_roles on profiles;
create trigger trg_profiles_sync_roles after insert or update of role on profiles
  for each row execute function sync_profile_role_to_user_roles();

-- Helpers multi-rôles (remplacent la vérification mono-rôle sans casser l'existant)
create or replace function has_role(p_role app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles p
    where p.id = auth.uid() and p.actif
      and (p.role = p_role or exists (
        select 1 from user_roles ur where ur.user_id = p.id and ur.role = p_role
      ))
  )
$$;

create or replace function has_any_role(p_roles app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles p
    where p.id = auth.uid() and p.actif
      and (p.role = any(p_roles) or exists (
        select 1 from user_roles ur where ur.user_id = p.id and ur.role = any(p_roles)
      ))
  )
$$;

create or replace function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select has_any_role(array['admin','responsable']::app_role[])
$$;

create or replace function notifier_roles(p_roles app_role[], p_type text, p_titre text, p_msg text, p_lien text, p_cle text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select distinct p.id
    from profiles p
    left join user_roles ur on ur.user_id = p.id
    where p.actif and (p.role = any(p_roles) or ur.role = any(p_roles))
  loop
    perform notifier(r.id, p_type, p_titre, p_msg, p_lien, p_cle);
  end loop;
end $$;

-- 2. Types de travail + statut réclamation + motifs
do $$ begin
  create type type_travail as enum ('fabrication','reparation','reclamation_sous_traitant','restes');
exception when duplicate_object then null; end $$;

do $$ begin
  create type statut_reclamation as enum ('signalee','validee','en_coupe','prete','envoyee','cloturee');
exception when duplicate_object then null; end $$;

do $$ begin
  create type motif_reclamation as enum ('manquant','defectueux','erreur_taille','autre');
exception when duplicate_object then null; end $$;

do $$ begin
  create type statut_ligne_reclamation as enum ('en_attente','en_coupe','en_preparation','prete','envoyee');
exception when duplicate_object then null; end $$;

-- 3. Sous-traitants (saisis par l'admin dans l'interface, aucun nom en dur)
create table if not exists sous_traitants (
  id uuid primary key default gen_random_uuid(),
  nom text not null unique,
  telephone text not null default '',
  remarque text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Stock de restes (pièces coupées en surplus réutilisables pour réclamations)
create table if not exists restes_stock (
  id uuid primary key default gen_random_uuid(),
  article text not null,
  couleur text not null default '',
  taille text,
  quantite integer not null default 0 check (quantite >= 0),
  emplacement text not null default '',
  remarque text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_restes_article_couleur on restes_stock(lower(article), lower(couleur));

-- 5. Réclamations sous-traitant
create sequence if not exists reclamation_seq start 1;

create table if not exists reclamations (
  id uuid primary key default gen_random_uuid(),
  numero integer not null unique default nextval('reclamation_seq'),
  sous_traitant_id uuid not null references sous_traitants(id),
  commande_id uuid references commandes(id) on delete set null,
  client text not null default '',
  date_reception date not null default today_tn(),
  statut statut_reclamation not null default 'signalee',
  remarque text not null default '',
  photo_url text,
  catalogue_image_url text,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_reclamations_statut on reclamations(statut, created_at desc);
create index if not exists idx_reclamations_st on reclamations(sous_traitant_id);

-- 6. Lignes de réclamation
create table if not exists reclamation_lignes (
  id uuid primary key default gen_random_uuid(),
  reclamation_id uuid not null references reclamations(id) on delete cascade,
  article text not null,
  couleur text not null default '',
  taille text,
  quantite_manquante integer check (quantite_manquante is null or quantite_manquante >= 0),
  quantite_livree integer not null default 0 check (quantite_livree >= 0),
  motif motif_reclamation not null default 'manquant',
  statut_ligne statut_ligne_reclamation not null default 'en_attente',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_reclamation_lignes_rec on reclamation_lignes(reclamation_id);

-- 7. Extension de taches_jour (type_travail + lien reclamation_id)
alter table taches_jour add column if not exists type_travail type_travail not null default 'fabrication';
alter table taches_jour add column if not exists reclamation_id uuid references reclamations(id) on delete set null;
create index if not exists idx_taches_jour_reclamation on taches_jour(reclamation_id) where reclamation_id is not null;

-- 8. Paramètre délai relance réclamation (24h par défaut)
insert into parametres_atelier(cle, valeur)
values ('delai_alerte_reclamation_h', '24')
on conflict (cle) do nothing;

-- 9. Triggers updated_at
do $$
declare t text;
begin
  foreach t in array array['sous_traitants','restes_stock','reclamations','reclamation_lignes']
  loop
    execute format('drop trigger if exists trg_%I_updated on %I', t, t);
    execute format('create trigger trg_%I_updated before update on %I for each row execute function set_updated_at()', t, t);
  end loop;
end $$;
