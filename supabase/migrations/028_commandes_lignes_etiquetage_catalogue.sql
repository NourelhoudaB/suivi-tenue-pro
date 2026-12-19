-- =====================================================================
-- 028 – Commandes mixtes (standard / personnalisé), images commande,
--       stock semi-fini auto & bilan journalier, catalogue tenuepro.tn
-- =====================================================================

-- 1. Enrichir commande_lignes (type, statut par ligne, lien stock fini, type de base Modélisation)
alter table commande_lignes
  add column if not exists type_ligne text not null default 'personnalise'
    check (type_ligne in ('standard', 'personnalise')),
  add column if not exists statut_ligne text not null default 'a_reserver'
    check (statut_ligne in ('a_reserver', 'reserve', 'en_rupture', 'reassort_en_cours', 'disponible', 'en_production', 'livre')),
  add column if not exists produit_fini_id uuid references produits_finis_stock(id) on delete set null,
  add column if not exists reservation_id uuid references reservations_stock(id) on delete set null,
  add column if not exists qte_reservee int not null default 0 check (qte_reservee >= 0),
  add column if not exists qte_manquante int not null default 0 check (qte_manquante >= 0),
  add column if not exists modele_base_type text
    check (modele_base_type is null or modele_base_type in ('existant', 'nouvelle_base', 'modification'));

create index if not exists idx_commande_lignes_commande on commande_lignes(commande_id);
create index if not exists idx_commande_lignes_type on commande_lignes(type_ligne);
create index if not exists idx_commande_lignes_statut on commande_lignes(statut_ligne);

-- Mettre à jour les lignes déjà expédiées en statut 'livre'
update commande_lignes set statut_ligne = 'livre' where expedie = true and statut_ligne <> 'livre';

-- Autoriser aussi Modéliste à renseigner modele_base_type sur commande_lignes
drop policy if exists lignes_maj on commande_lignes;
create policy lignes_maj on commande_lignes for update to authenticated
  using (has_any_role(array['admin','responsable','commercial','responsable_stock','modeliste']::app_role[]))
  with check (has_any_role(array['admin','responsable','commercial','responsable_stock','modeliste']::app_role[]));

-- Autoriser Responsable Stock à créer une tâche Réassort stock vers Traceur
drop policy if exists taches_jour_stock_reassort_insert on taches_jour;
create policy taches_jour_stock_reassort_insert on taches_jour for insert to authenticated
  with check (
    has_any_role(array['admin','responsable','responsable_stock']::app_role[])
    and role_cible = 'traceur'
  );

drop policy if exists tache_details_stock_reassort_insert on tache_details;
create policy tache_details_stock_reassort_insert on tache_details for insert to authenticated
  with check (
    has_any_role(array['admin','responsable','responsable_stock']::app_role[])
    and exists (select 1 from taches_jour t where t.id = tache_details.tache_id and t.role_cible = 'traceur')
  );

-- 2. Images commande : lecture pour tous les rôles authentifiés + insertion par Commercial (même sans tâche)
drop policy if exists task_images_select_all_auth on task_images;
create policy task_images_select_all_auth on task_images for select to authenticated
  using (my_role() is not null);

drop policy if exists task_images_commercial_insert on task_images;
create policy task_images_commercial_insert on task_images for insert to authenticated
  with check (has_any_role(array['admin','responsable','commercial']::app_role[]));

-- 3. Table semi_fini_mouvements : suivi automatique des quantités ajoutées / étiquetées / parties en production
create table if not exists semi_fini_mouvements (
  id uuid primary key default gen_random_uuid(),
  date_mouvement date not null default today_tn(),
  semi_fini_id uuid references semi_fini_stock(id) on delete set null,
  tache_id uuid references taches_jour(id) on delete set null,
  commande_id uuid references commandes(id) on delete set null,
  type_mouvement text not null check (type_mouvement in ('ajout', 'etiquete', 'production')),
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  quantite int not null check (quantite > 0),
  destination text not null default '',
  operateur text not null default '',
  note text not null default '',
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists idx_sf_mouvements_date on semi_fini_mouvements(date_mouvement desc);
create index if not exists idx_sf_mouvements_sf on semi_fini_mouvements(semi_fini_id);
create index if not exists idx_sf_mouvements_type on semi_fini_mouvements(type_mouvement);

alter table semi_fini_mouvements enable row level security;

drop policy if exists sf_mouvements_select on semi_fini_mouvements;
create policy sf_mouvements_select on semi_fini_mouvements for select to authenticated
  using (my_role() is not null);

drop policy if exists sf_mouvements_write on semi_fini_mouvements;
create policy sf_mouvements_write on semi_fini_mouvements for insert to authenticated
  with check (has_any_role(array['admin','responsable','etiquetage','coupe','semi_fini','responsable_stock']::app_role[]));

drop policy if exists sf_mouvements_delete on semi_fini_mouvements;
create policy sf_mouvements_delete on semi_fini_mouvements for delete to authenticated
  using (has_any_role(array['admin','responsable','etiquetage']::app_role[]));

grant select, insert, delete on semi_fini_mouvements to authenticated;

do $$
begin
  alter publication supabase_realtime add table semi_fini_mouvements;
exception when duplicate_object then null;
end $$;

-- 4. Catalogue Tenue Pro : couleurs, tailles, indicateurs Nouveau / Introuvable / Manuel
alter table catalogue_produits
  add column if not exists couleurs jsonb not null default '[]'::jsonb,
  add column if not exists couleurs_images jsonb not null default '{}'::jsonb,
  add column if not exists tailles jsonb not null default '[]'::jsonb,
  add column if not exists is_new boolean not null default false,
  add column if not exists new_colors jsonb not null default '[]'::jsonb,
  add column if not exists statut_site text not null default 'actif'
    check (statut_site in ('actif', 'introuvable')),
  add column if not exists source text not null default 'site'
    check (source in ('site', 'manuel')),
  add column if not exists prix_manuel boolean not null default false;

create index if not exists idx_catalogue_produits_statut on catalogue_produits(statut_site);
create index if not exists idx_catalogue_produits_is_new on catalogue_produits(is_new) where is_new = true;

drop policy if exists catalogue_produits_manager_write on catalogue_produits;
create policy catalogue_produits_manager_write on catalogue_produits for all to authenticated
  using (has_any_role(array['admin','responsable','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','responsable_stock']::app_role[]));

grant insert, update, delete on catalogue_produits to authenticated;

-- 5. Synchronisation automatique quotidienne côté serveur (pg_cron + pg_net -> Edge Function fetch-catalog)
-- Exécute chaque jour à 05:00 UTC (06:00 heure de Tunis)
do $$
begin
  create extension if not exists pg_cron with schema extensions;
  create extension if not exists pg_net with schema extensions;
exception when others then
  raise notice 'Activer pg_cron et pg_net depuis le Dashboard Supabase (Database -> Extensions) si non activés.';
end $$;

do $$
declare
  v_job_id bigint;
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    select jobid into v_job_id from cron.job where jobname = 'sync-catalogue-tenuepro-daily';
    if v_job_id is not null then
      perform cron.unschedule(v_job_id);
    end if;
    perform cron.schedule(
      'sync-catalogue-tenuepro-daily',
      '0 5 * * *',
      $cron$
        select net.http_post(
          url := 'https://mhpcxqgkzsrqnlkrbsmp.supabase.co/functions/v1/fetch-catalog',
          headers := '{"Content-Type": "application/json"}'::jsonb,
          body := '{}'::jsonb
        );
      $cron$
    );
  end if;
exception when others then
  raise notice 'Planification pg_cron non créée automatiquement : %', sqlerrm;
end $$;
