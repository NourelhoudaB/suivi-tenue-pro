-- =====================================================================
-- 005 – Module « Plan du jour » : rôle traceur, tables, index
-- Suivi Tenue Pro
-- =====================================================================

-- 1. Nouveau rôle : traceur (avant matelassage)
alter type app_role add value if not exists 'traceur' before 'matelassage';

-- 2. Types dédiés au Plan du jour
do $$ begin
  create type statut_tache_jour as enum ('a_faire','en_cours','termine','bloque','non_fait');
exception when duplicate_object then null; end $$;

do $$ begin
  create type origine_tache as enum ('manuelle','automatique');
exception when duplicate_object then null; end $$;

do $$ begin
  create type source_image as enum ('catalogue','upload','url');
exception when duplicate_object then null; end $$;

-- 3. Table principale : taches_jour
create table if not exists taches_jour (
  id uuid primary key default gen_random_uuid(),
  date date not null default today_tn(),
  role_cible app_role not null,
  assigne_a uuid references profiles(id) on delete set null,
  ordre_id uuid references ordres_production(id) on delete set null,
  commande_id uuid references commandes(id) on delete set null,
  modele text not null default '',
  titre text not null,
  instructions text not null default '',
  priorite priorite not null default 'normale',
  ordre_affichage integer not null default 0,
  statut statut_tache_jour not null default 'a_faire',
  origine origine_tache not null default 'manuelle',
  origine_note text not null default '',
  tache_parent_id uuid references taches_jour(id) on delete set null,
  reporte_depuis date,
  echeance timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_taches_jour_date_role on taches_jour(date, role_cible, ordre_affichage);
create index if not exists idx_taches_jour_assigne on taches_jour(assigne_a, date);
create index if not exists idx_taches_jour_parent on taches_jour(tache_parent_id) where tache_parent_id is not null;
create index if not exists idx_taches_jour_ordre on taches_jour(ordre_id) where ordre_id is not null;
create index if not exists idx_taches_jour_commande on taches_jour(commande_id) where commande_id is not null;

-- 4. Détails techniques par rôle : tache_details
create table if not exists tache_details (
  tache_id uuid primary key references taches_jour(id) on delete cascade,
  tissu_ref text not null default '',
  tissu_couleur text not null default '',
  tissu_dispo_m numeric check (tissu_dispo_m is null or tissu_dispo_m >= 0),
  laize_cm numeric check (laize_cm is null or laize_cm >= 0),
  nb_plis integer check (nb_plis is null or nb_plis >= 0),
  fournisseur text not null default '',
  longueur_matelas numeric check (longueur_matelas is null or longueur_matelas >= 0),
  lot text not null default '',
  tailles jsonb not null default '[]'::jsonb,
  quantite_prevue integer not null default 0 check (quantite_prevue >= 0),
  extras jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Images liées aux tâches, modèles ou commandes : task_images
create table if not exists task_images (
  id uuid primary key default gen_random_uuid(),
  tache_id uuid references taches_jour(id) on delete cascade,
  modele_id uuid references modeles(id) on delete cascade,
  commande_id uuid references commandes(id) on delete cascade,
  source source_image not null default 'upload',
  url text not null,
  titre text not null default '',
  produit_url text,
  created_at timestamptz not null default now()
);
create index if not exists idx_task_images_tache on task_images(tache_id) where tache_id is not null;
create index if not exists idx_task_images_modele on task_images(modele_id) where modele_id is not null;
create index if not exists idx_task_images_commande on task_images(commande_id) where commande_id is not null;

-- 6. Comptes rendus ouvriers : comptes_rendus
create table if not exists comptes_rendus (
  id uuid primary key default gen_random_uuid(),
  tache_id uuid not null references taches_jour(id) on delete cascade,
  quantite_faite integer check (quantite_faite is null or quantite_faite >= 0),
  commentaire text not null default '',
  probleme text not null default '',
  photo_url text,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_comptes_rendus_tache on comptes_rendus(tache_id, created_at desc);

-- 7. Modèles de tâches récurrentes : tache_modeles
create table if not exists tache_modeles (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  role_cible app_role not null,
  titre text not null,
  modele text not null default '',
  instructions text not null default '',
  priorite priorite not null default 'normale',
  details jsonb not null default '{}'::jsonb,
  images jsonb not null default '[]'::jsonb,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 8. Règles d'enchaînement automatique : regles_workflow
create table if not exists regles_workflow (
  id uuid primary key default gen_random_uuid(),
  from_role app_role not null unique,
  to_role app_role not null,
  default_assignee uuid references profiles(id) on delete set null,
  actif boolean not null default true,
  ordre_etape integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 9. Paramètres configurables de l'atelier (début de journée, heure rapport, email)
create table if not exists parametres_atelier (
  cle text primary key,
  valeur text not null,
  updated_at timestamptz not null default now()
);

insert into parametres_atelier(cle, valeur) values
  ('heure_debut_equipe', '08:00'),
  ('delai_alerte_demarrage_min', '60'),
  ('heure_rapport_jour', '17:30'),
  ('email_rapport', '')
on conflict (cle) do nothing;

-- 10. Catalogue produits Tenue Pro (cache Shopify)
create table if not exists catalogue_produits (
  id text primary key,
  titre text not null,
  handle text not null unique,
  image_url text not null default '',
  url text not null default '',
  prix text not null default '',
  collection text not null default '',
  synced_at timestamptz not null default now()
);
create index if not exists idx_catalogue_titre on catalogue_produits(titre);

-- 11. Rapports journaliers archivés : rapports_journaliers
create table if not exists rapports_journaliers (
  id uuid primary key default gen_random_uuid(),
  date date not null unique,
  resume jsonb not null default '{}'::jsonb,
  taux_realisation numeric(5,2) not null default 0,
  generated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 12. Triggers updated_at sur les nouvelles tables
do $$
declare t text;
begin
  foreach t in array array[
    'taches_jour','tache_details','comptes_rendus','tache_modeles',
    'regles_workflow','parametres_atelier','rapports_journaliers'
  ]
  loop
    execute format('drop trigger if exists trg_%I_updated on %I', t, t);
    execute format('create trigger trg_%I_updated before update on %I for each row execute function set_updated_at()', t, t);
  end loop;
end $$;
