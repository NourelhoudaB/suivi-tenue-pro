-- =====================================================================
-- 001 – Schéma : types, tables, index
-- Suivi Tenue Pro
-- =====================================================================
create extension if not exists pgcrypto;

create type app_role as enum (
  'admin','responsable','commercial','matelassage','coupe',
  'etiquetage','semi_fini','magasin_expedition'
);
-- Étapes de production (mêmes noms que les rôles d'équipe correspondants)
create type etape as enum ('matelassage','coupe','etiquetage','semi_fini');
create type statut as enum ('a_faire','en_cours','termine','bloque');
create type priorite as enum ('haute','normale','basse');
create type sous_statut_bundle as enum ('pret','en_sous_assemblage','en_attente','termine');

create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- profiles ----------
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role app_role not null default 'commercial',
  full_name text not null default '',
  phone text,
  actif boolean not null default false,   -- un nouvel utilisateur doit être activé par un admin
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- commercial ----------
create table clients (
  id uuid primary key default gen_random_uuid(),
  nom text not null unique,
  telephone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table modeles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  nom text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table commandes (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  client_id uuid not null references clients(id),
  date_commande date not null default ((now() at time zone 'Africa/Tunis')::date),
  date_livraison date,
  statut statut not null default 'a_faire',
  notes text,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table commande_lignes (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references commandes(id) on delete cascade,
  modele_id uuid not null references modeles(id),
  taille text not null default 'U',
  couleur text not null default '',
  quantite integer not null check (quantite > 0),
  expedie boolean not null default false,
  expedie_at timestamptz,
  expedie_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on commande_lignes(commande_id);
create index on commande_lignes(expedie) where not expedie;

-- ---------- matières / besoins ----------
create table stock_matieres (
  id uuid primary key default gen_random_uuid(),
  nom text not null unique,
  unite text not null default 'm',
  stock_dispo numeric not null default 0,
  seuil_alerte numeric not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- consommation PAR PIÈCE d'un modèle pour une matière + % de perte
create table besoins_matiere (
  id uuid primary key default gen_random_uuid(),
  modele_id uuid not null references modeles(id) on delete cascade,
  matiere_id uuid not null references stock_matieres(id) on delete cascade,
  conso_par_piece numeric not null check (conso_par_piece >= 0),
  perte_pct numeric not null default 0 check (perte_pct >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (modele_id, matiere_id)
);

-- correction manuelle du besoin calculé, avec note
create table besoin_overrides (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references commandes(id) on delete cascade,
  matiere_id uuid not null references stock_matieres(id) on delete cascade,
  quantite numeric not null check (quantite >= 0),
  note text not null default '',
  modifie_par uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (commande_id, matiere_id)
);

-- ---------- production ----------
create sequence ordre_seq start 1;

create table ordres_production (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique default ('OP-' || lpad(nextval('ordre_seq')::text, 4, '0')),
  commande_id uuid not null references commandes(id) on delete cascade,
  modele_id uuid not null references modeles(id),
  quantite integer not null default 0,
  stage etape not null default 'matelassage',
  status statut not null default 'a_faire',
  priority priorite not null default 'normale',
  rang integer,                       -- ordre manuel dans la file de coupe
  nb_plis integer check (nb_plis is null or nb_plis >= 0),
  assigned_to uuid references profiles(id),
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on ordres_production(stage, status);
create index on ordres_production(assigned_to);

-- Une tâche = une étape d'un ordre assignée à une personne (alimentée par trigger)
create table taches (
  id uuid primary key default gen_random_uuid(),
  ordre_id uuid not null references ordres_production(id) on delete cascade,
  stage etape not null,
  status statut not null default 'a_faire',
  assigned_to uuid references profiles(id),
  priority priorite not null default 'normale',
  due_date date,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ordre_id, stage)
);
create index on taches(assigned_to);

create table bundles (
  id uuid primary key default gen_random_uuid(),
  ordre_id uuid not null references ordres_production(id) on delete cascade,
  numero text not null unique,
  taille text not null,
  quantite integer not null check (quantite > 0),
  sous_statut sous_statut_bundle not null default 'pret',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on bundles(ordre_id);

-- ---------- audit + notifications ----------
create table historique (
  id uuid primary key default gen_random_uuid(),
  entite text not null,
  entite_id uuid not null,
  ordre_id uuid,
  action text not null,
  champ text,
  ancienne_valeur text,
  nouvelle_valeur text,
  user_id uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on historique(ordre_id, created_at desc);
create index on historique(entite, entite_id);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  type text not null,
  titre text not null,
  message text not null default '',
  lien text,
  cle text,
  lu boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on notifications(user_id, lu, created_at desc);
create unique index on notifications(user_id, cle) where cle is not null;

-- updated_at automatique
do $$
declare t text;
begin
  foreach t in array array['profiles','clients','modeles','commandes','commande_lignes','stock_matieres',
    'besoins_matiere','besoin_overrides','ordres_production','taches','bundles','historique','notifications']
  loop
    execute format('create trigger trg_%I_updated before update on %I for each row execute function set_updated_at()', t, t);
  end loop;
end $$;
