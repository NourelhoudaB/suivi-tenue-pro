-- =====================================================================
-- 067 – Référentiel unique des articles (Étape 1)
--   - Une seule écriture officielle par article (sans couleur/taille/client/tél/qté)
--   - Alias de recherche (sweet, swit, paristo, gillet, jaket, calotte...)
--   - Détails structurés (specs jsonb) sur commande_lignes et semi_fini_stock
--   - Droits création article officiel : ordo, responsable, admin (+ demandes pour autres rôles)
--   - Reprise réversible des correspondances CERTAINES uniquement + conservation texte d'origine
-- =====================================================================

-- 1. Table référentiel unique des articles
create table if not exists public.articles_referentiel (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  nom_officiel text not null unique,
  categorie text not null default 'catalogue' check (categorie in ('catalogue', 'tep', 'valide', 'composant')),
  image_url text not null default '',
  catalogue_produit_id text references public.catalogue_produits(id) on delete set null,
  couleurs text[] not null default '{}',
  tailles text[] not null default '{}',
  alias text[] not null default '{}',
  actif boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_articles_ref_categorie on public.articles_referentiel (categorie) where actif = true;

alter table public.articles_referentiel enable row level security;

drop policy if exists articles_ref_select on public.articles_referentiel;
create policy articles_ref_select on public.articles_referentiel
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists articles_ref_write on public.articles_referentiel;
create policy articles_ref_write on public.articles_referentiel
  for all to authenticated
  using (public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]))
  with check (public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]));

grant select, insert, update, delete on public.articles_referentiel to authenticated;

-- 2. Table des demandes de nouvel article officiel (pour les rôles hors ordo/responsable/admin)
create table if not exists public.demandes_nouvel_article (
  id uuid primary key default gen_random_uuid(),
  nom_propose text not null,
  categorie text not null default 'valide' check (categorie in ('catalogue', 'tep', 'valide', 'composant')),
  description text not null default '',
  statut text not null default 'en_attente' check (statut in ('en_attente', 'validee', 'rattachee', 'refusee')),
  article_valide_id uuid references public.articles_referentiel(id) on delete set null,
  demandeur_id uuid references public.profiles(id) on delete set null default auth.uid(),
  demandeur_nom text not null default '',
  traite_by uuid references public.profiles(id) on delete set null,
  traite_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.demandes_nouvel_article enable row level security;

drop policy if exists demandes_article_select on public.demandes_nouvel_article;
create policy demandes_article_select on public.demandes_nouvel_article
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists demandes_article_insert on public.demandes_nouvel_article;
create policy demandes_article_insert on public.demandes_nouvel_article
  for insert to authenticated
  with check (public.my_role() is not null);

drop policy if exists demandes_article_update on public.demandes_nouvel_article;
create policy demandes_article_update on public.demandes_nouvel_article
  for update to authenticated
  using (public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]))
  with check (public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]));

grant select, insert, update on public.demandes_nouvel_article to authenticated;

-- 3. Colonnes article_id, specs jsonb et article_texte_origine sur les tables existantes
alter table public.modeles
  add column if not exists article_id uuid references public.articles_referentiel(id) on delete set null,
  add column if not exists article_texte_origine text;

alter table public.commande_lignes
  add column if not exists article_id uuid references public.articles_referentiel(id) on delete set null,
  add column if not exists specs jsonb not null default '{}'::jsonb,
  add column if not exists article_texte_origine text;

alter table public.semi_fini_stock
  add column if not exists article_id uuid references public.articles_referentiel(id) on delete set null,
  add column if not exists type_sf text not null default 'article' check (type_sf in ('article', 'composant', 'personnalise')),
  add column if not exists specs jsonb not null default '{}'::jsonb,
  add column if not exists article_texte_origine text;

alter table public.produits_finis_stock
  add column if not exists article_id uuid references public.articles_referentiel(id) on delete set null;

alter table public.inventaire_journalier
  add column if not exists article_id uuid references public.articles_referentiel(id) on delete set null;

create index if not exists idx_commande_lignes_article_id on public.commande_lignes (article_id) where article_id is not null;
create index if not exists idx_semi_fini_article_id on public.semi_fini_stock (article_id) where article_id is not null;
create index if not exists idx_pf_stock_article_id on public.produits_finis_stock (article_id) where article_id is not null;
create index if not exists idx_inv_jour_article_id on public.inventaire_journalier (article_id) where article_id is not null;

-- 4. Table d'historique de normalisation réversible
create table if not exists public.article_normalisation_historique (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null,
  table_cible text not null check (table_cible in ('modeles', 'semi_fini_stock', 'commande_lignes')),
  row_id uuid not null,
  ancien_nom text not null,
  nouveau_nom text not null,
  article_id uuid references public.articles_referentiel(id) on delete set null,
  statut text not null default 'active' check (statut in ('active', 'annulee')),
  created_at timestamptz not null default now(),
  annulee_at timestamptz
);

alter table public.article_normalisation_historique enable row level security;

drop policy if exists art_norm_histo_select on public.article_normalisation_historique;
create policy art_norm_histo_select on public.article_normalisation_historique
  for select to authenticated
  using (public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]));

grant select on public.article_normalisation_historique to authenticated;

-- 5. Peuplement initial du référentiel unique (respectant 100 % des règles validées)
insert into public.articles_referentiel (code, nom_officiel, categorie, image_url, catalogue_produit_id, couleurs, tailles, alias)
select
  upper(regexp_replace(regexp_replace(trim(c.titre), '[^a-zA-Z0-9]+', '-', 'g'), '^-|-$', '', 'g')) || '-' || substr(md5(c.titre), 1, 4),
  trim(c.titre),
  'catalogue',
  coalesce(c.image_url, ''),
  c.id,
  case when jsonb_typeof(c.couleurs) = 'array' then array(select jsonb_array_elements_text(c.couleurs)) else '{}'::text[] end,
  case when jsonb_typeof(c.tailles) = 'array' then array(select jsonb_array_elements_text(c.tailles)) else '{}'::text[] end,
  '{}'::text[]
from (
  select distinct on (lower(trim(titre))) id, titre, image_url, couleurs, tailles
  from public.catalogue_produits
  where trim(titre) <> ''
    -- Exclure les titres qui contiennent couleur / pack / doublons que nous créons proprement ci-dessous
    and lower(trim(titre)) not in (
      'broderie/ impression logo dtf',
      'chemise blanche slim fit',
      'demi tablier baristo marron',
      'tablier baristo marron poche au côté',
      'tablier baristo marron poche au milieu',
      'tablier baristo vert poche au côté',
      'tablier baristo vert poche au milieu',
      'pack 6 casquettes 5panneau',
      'pull col chemise manches courtes',
      'pull col chemise manches longues',
      'pull manches longues'
    )
  order by lower(trim(titre)), synced_at desc
) c
on conflict (nom_officiel) do nothing;

-- Ajouter les articles officiels propres (règles validées) + TEP + Composants
insert into public.articles_referentiel (code, nom_officiel, categorie, alias) values
  -- Tabliers Baristo : un article par modèle (sans couleur)
  ('TABLIER-BARISTO-PM', 'Tablier Baristo poche au milieu', 'catalogue', array['baristo poche milieu', 'paristo poche melieu', 'dvt tablier peuche melio', 'tablier devant paristo poche melieu']),
  ('TABLIER-BARISTO-PC', 'Tablier Baristo poche au côté', 'catalogue', array['baristo poche cote', 'paristo poche cote', 'tablier devant paristo poche cote']),
  ('DEMI-TABLIER-BARISTO', 'Demi-Tablier Baristo', 'catalogue', array['demi paristo', 'demi tablier baristo', 'tabler devant paristo']),
  -- Pull (distinct des polos TEP)
  ('PULL', 'Pull', 'valide', array['pull col chemise', 'pull manches longues', 'pull col chemise manches longues', 'pull col chemise manches courtes']),
  -- TEP (3 articles dédiés)
  ('TEP-POLO-ML', 'Polo manches longues', 'tep', array['polo ml', 'polo longue', 'polos manches longues']),
  ('TEP-POLO-MC', 'Polo manches courtes', 'tep', array['polo mc', 'polo courte', 'polos manches courtes']),
  ('TEP-SWEATSHIRT', 'Sweatshirt', 'tep', array['sweet', 'swit', 'sweat', 'sweet shirt', 'sweatshirts']),
  -- Variantes Sweatshirt distinctes (ne pas fusionner avec Hoodie)
  ('SWEATSHIRT-COL-ROND', 'Sweatshirt col rond', 'valide', array['sweet shirt col rond', 'sweat col rond']),
  ('SWEATSHIRT-COL-CHEMISE', 'Sweatshirt col chemise', 'valide', array['sweat col chemise']),
  ('SWEATSHIRT-COL-CHEMISE-FERM', 'Sweatshirt col chemise avec fermeture', 'valide', array['sweatshirt fermeture', 'sweat col chemise fermeture']),
  -- Casquette 5 panneaux à l'unité (sans pack)
  ('CASQUETTE-5-PANNEAUX', 'Casquette 5 panneaux', 'valide', array['casquette 5 panneau', 'casquettes 5panneau']),
  -- Chemise Slim Fit (sans couleur dans le nom)
  ('CHEMISE-SLIM-FIT', 'Chemise Slim Fit', 'catalogue', array['chemise blanche slim fit', 'chemise noir slim fit']),
  -- Tabliers séparés
  ('TABLIER-BARMEN', 'Tablier Barmen', 'valide', array['barmen']),
  ('TABLIER-VIP', 'Tablier VIP', 'valide', array['tabler vip', 'tablier devant vip']),
  ('TABLIER-IMPERMEABLE', 'Tablier imperméable', 'valide', array['tablier imperable', 'tabler inbermiblle', 'tabler imbrmibal']),
  -- Salopette (distincte de Pantalon Olivia)
  ('SALOPETTE', 'Salopette', 'valide', array['salopette']),
  -- Autres articles validés
  ('VESTE-CHEF-SOUPLE', 'Veste chef Souple', 'valide', array['veste souple chef', 'veste chef souple']),
  ('BLOUSE-OPTIC', 'Blouse Optic', 'valide', array['jet serie blouse optic']),
  ('GILET-SANS-MANCHES', 'Gilet sans manches', 'valide', array['gilet sans manche']),
  ('DOUDOUNE', 'Doudoune', 'valide', array['doudoune']),
  ('PANTALON-FEMME-SERVICE', 'Pantalon femme de service', 'valide', array['pantalon femme de menage']),
  -- Composants semi-fini
  ('COMP-COTE', 'Côte', 'composant', array['cote']),
  ('COMP-CAPUCHE', 'Capuche', 'composant', array['capuche']),
  ('COMP-DOUBLURE', 'Doublure', 'composant', array['doublure doudoune', 'doublure'])
on conflict (nom_officiel) do nothing;

-- Enrichir les alias de recherche sur les articles clés du catalogue Tenue Pro
update public.articles_referentiel set alias = array['pantalon flexi', 'flexi pro pantalon'] where nom_officiel = 'Pantalon Flexi Pro';
update public.articles_referentiel set alias = array['jacket flexi', 'jaket', 'jakett', 'veste flexi'] where nom_officiel = 'Jacket Flexi Pro';
update public.articles_referentiel set alias = array['gilet double c', 'gillet double c', 'double c'] where nom_officiel = 'Gilet de travail double C';
update public.articles_referentiel set alias = array['pantalon industruil', 'pantalon indus'] where nom_officiel = 'Pantalon Industriel';
update public.articles_referentiel set alias = array['calot', 'calotte'] where nom_officiel = 'Calot de cuisine';
update public.articles_referentiel set alias = array['toque', 'toque pirate'] where nom_officiel = 'Toque Pirate';
update public.articles_referentiel set alias = array['veste it'] where nom_officiel = 'Veste chef IT';
update public.articles_referentiel set alias = array['veste chef prumiem', 'veste premium'] where nom_officiel = 'Veste chef Premium';
update public.articles_referentiel set alias = array['blouse basic', 'blouse basique'] where nom_officiel = 'Blouse Femme Basic';
update public.articles_referentiel set alias = array['sweet', 'swit', 'sweatshirt raglan'] where nom_officiel = 'Sweat-shirt avec manches raglan';
update public.articles_referentiel set alias = array['sweet', 'swit', 'sweat flexi'] where nom_officiel = 'Sweatshirt Flexi Pro';
update public.articles_referentiel set alias = array['bistro', 'tablier bistro'] where nom_officiel = 'Tablier Bistro';
update public.articles_referentiel set alias = array['demi tablier', 'demi femme service'] where nom_officiel = 'Demi-Tablier';
update public.articles_referentiel set alias = array['tabler devant 2en1', 'tablier devant 2en1'] where nom_officiel = 'Tablier serge 2en1';

-- 6. RPC : Annuler un lot complet de normalisation d'articles (100 % réversible)
create or replace function public.annuler_normalisation_lot(p_lot_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_count integer := 0;
begin
  if auth.uid() is not null and not public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]) then
    raise exception 'Action réservée à Ordo / Responsable / Admin';
  end if;

  for v_row in
    select * from public.article_normalisation_historique
    where lot_id = p_lot_id and statut = 'active'
  loop
    if v_row.table_cible = 'modeles' then
      update public.modeles
         set nom = v_row.ancien_nom,
             article_id = null
       where id = v_row.row_id;
    elsif v_row.table_cible = 'semi_fini_stock' then
      update public.semi_fini_stock
         set article = v_row.ancien_nom,
             article_id = null,
             type_sf = 'article'
       where id = v_row.row_id;
    elsif v_row.table_cible = 'commande_lignes' then
      update public.commande_lignes
         set article_id = null
       where id = v_row.row_id;
    end if;

    update public.article_normalisation_historique
       set statut = 'annulee', annulee_at = now()
     where id = v_row.id;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.annuler_normalisation_lot(uuid) from public, anon;
grant execute on function public.annuler_normalisation_lot(uuid) to authenticated;

-- 7. RPC : Appliquer uniquement les correspondances CERTAINES (en conservant article_texte_origine)
create or replace function public.appliquer_normalisation_certaine()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot_id uuid := gen_random_uuid();
  v_rec record;
  v_art_id uuid;
  v_nom_off text;
  v_type_sf text;
begin
  -- A. Correspondances certaines sur modeles (conserve le texte d'origine dans article_texte_origine)
  for v_rec in select id, nom, article_texte_origine from public.modeles where article_id is null
  loop
    v_nom_off := null;
    case lower(trim(v_rec.nom))
      when 'pantalon flexi pro', 'pantalon flexi pro gris' then v_nom_off := 'Pantalon Flexi Pro';
      when 'jacket flexi pro', 'jacket flexi pro bleu marine' then v_nom_off := 'Jacket Flexi Pro';
      when 'gilet double c bleu marine jaune citron' then v_nom_off := 'Gilet de travail double C';
      when 'pantalon industriel', 'pantalon industruil' then v_nom_off := 'Pantalon Industriel';
      when 'pantalon de chef', 'pantalon de chef noir', 'pantalon chef beige', 'pantalon chef marron', 'pantalon de chef tissu anti javel cogitex' then v_nom_off := 'Pantalon de chef';
      when 'pantalon medical noir tissu crepe' then v_nom_off := 'Pantalon Médicales';
      when 'veste chef premium', 'veste chef premium tissu anti javel cogitex' then v_nom_off := 'Veste chef Premium';
      when 'veste chef classique' then v_nom_off := 'Veste chef Classique';
      when 'veste chef souple noir- aubergine' then v_nom_off := 'Veste chef Souple';
      when 'noble blouse noir' then v_nom_off := 'Noble Blouse';
      when 'gilet industriel', 'gilet industriel bleu marine kmla' then v_nom_off := 'Gilet industriel';
      when 'gilet sans manche gris -rouge' then v_nom_off := 'Gilet sans manches';
      when 'doudoune sans manches', 'doudoune sans manches noir avec capuche' then v_nom_off := 'Doudoune Sans manches';
      when 'doudoune noir' then v_nom_off := 'Doudoune';
      when 'demi tablier baristo marron', 'demi tablier baristo beige' then v_nom_off := 'Demi-Tablier Baristo';
      when 'tablier baristo marron poche au milieu', 'tablier baristo vierge pm vert bouteille- beige' then v_nom_off := 'Tablier Baristo poche au milieu';
      when 'demi tablier', 'demi tablier noir —  beige', 'demi tablier  femme de service noir' then v_nom_off := 'Demi-Tablier';
      when 'tablier antijavel classique', 'tablier noir serge anti javel sans garniture' then v_nom_off := 'Tablier AntiJavel Classique';
      when 'tablier serge 2en1' then v_nom_off := 'Tablier serge 2en1';
      when 'tablier barista 2en1' then v_nom_off := 'Tablier Barista 2en1';
      when 'bistro noir' then v_nom_off := 'Tablier Bistro';
      when 'tablier barmen' then v_nom_off := 'Tablier Barmen';
      when 'tablier imperméable noir', 'tablier imperable noir', 'tablier imperméable blanc' then v_nom_off := 'Tablier imperméable';
      when 'calot', 'calot de cuisine' then v_nom_off := 'Calot de cuisine';
      when 'cape de coiffure noir/grège' then v_nom_off := 'CAPE DE COIFFURE';
      when 'casquette 5 panneau bleu marine- jaune fluo', 'casquettes 5panneau' then v_nom_off := 'Casquette 5 panneaux';
      when 'pull col chemise manches longues', 'pull manches longues' then v_nom_off := 'Pull';
      when 'chemise blanche slim fit', 'chemise noir slim fit noir' then v_nom_off := 'Chemise Slim Fit';
      when 'sweat-shirt avec manches raglan' then v_nom_off := 'Sweat-shirt avec manches raglan';
      when 'hoodie avec manches raglan' then v_nom_off := 'Hoodie avec manches raglan';
      when 'tenue casaque promed' then v_nom_off := 'Tenue Casaque ProMed';
      when 'pack tenue femme de service' then v_nom_off := 'Pack Tenue femme de service';
      when 'serviettes coiffure' then v_nom_off := 'Serviettes Coiffure';
      when 'salopette noir rouge' then v_nom_off := 'Salopette';
      when 'pantalon femme de service noir', 'pantalon femme de menage beige' then v_nom_off := 'Pantalon femme de service';
      else v_nom_off := null;
    end case;

    if v_nom_off is not null then
      select id into v_art_id from public.articles_referentiel where nom_officiel = v_nom_off limit 1;
      if v_art_id is not null then
        update public.modeles
           set article_texte_origine = coalesce(article_texte_origine, nom),
               article_id = v_art_id
         where id = v_rec.id;

        update public.commande_lignes
           set article_id = v_art_id,
               article_texte_origine = coalesce(article_texte_origine, v_rec.nom)
         where modele_id = v_rec.id and article_id is null;

        insert into public.article_normalisation_historique (lot_id, table_cible, row_id, ancien_nom, nouveau_nom, article_id)
        values (v_lot_id, 'modeles', v_rec.id, v_rec.nom, v_nom_off, v_art_id);
      end if;
    end if;
  end loop;

  -- B. Correspondances certaines sur semi_fini_stock (y compris Composants : Côte, Capuche, Doublure)
  for v_rec in select id, article, article_texte_origine from public.semi_fini_stock where article_id is null
  loop
    v_nom_off := null;
    v_type_sf := 'article';
    case lower(trim(v_rec.article))
      when 'gilet double c', 'gilet double c t1', 'gillet double c' then v_nom_off := 'Gilet de travail double C';
      when 'gilet sans manches' then v_nom_off := 'Gilet sans manches';
      when 'toque pirate' then v_nom_off := 'Toque Pirate';
      when 'veste it' then v_nom_off := 'Veste chef IT';
      when 'jacket flexi', 'jakett' then v_nom_off := 'Jacket Flexi Pro';
      when 'pantalon flexi' then v_nom_off := 'Pantalon Flexi Pro';
      when 'pantalon industriel' then v_nom_off := 'Pantalon Industriel';
      when 'pantalon de chef', 'pantalon chef', 'pantalon chef tissu crepp', 'pantalon chef capelo', 'pantalon chef / capelo', 'pantalon de chef noir - linda( suivi par yosr)' then v_nom_off := 'Pantalon de chef';
      when 'veste chef premium' then v_nom_off := 'Veste chef Premium';
      when 'veste chef classique tissu crêpe' then v_nom_off := 'Veste chef Classique';
      when 'veste souple chef -lynda', 'veste chef souple noir - aubergine/ linda (suivie par yoser ))' then v_nom_off := 'Veste chef Souple';
      when 'blouse optic', 'jet série blouse optic' then v_nom_off := 'Blouse Optic';
      when 'blouse basic', 'blouse basique', 'blouse basique t2' then v_nom_off := 'Blouse Femme Basic';
      when 'blouse homme premium' then v_nom_off := 'Blouse Homme premium';
      when 'calotte' then v_nom_off := 'Calot de cuisine';
      when 'demi paristo', 'tabler devant paristo' then v_nom_off := 'Demi-Tablier Baristo';
      when 'tablier devant paristo poche cote' then v_nom_off := 'Tablier Baristo poche au côté';
      when 'tablier devant paristo poche melieu', 'dvt tablier peuche melio' then v_nom_off := 'Tablier Baristo poche au milieu';
      when 'tabler devant  2en1', 'tablier devant 2en1' then v_nom_off := 'Tablier serge 2en1';
      when 'tabler vip crep', 'tablier devant vip tissu poulie coton' then v_nom_off := 'Tablier VIP';
      when 'devant tablier anti javel', 'tablier noir serge anti javel sans garniture - yessmine', 'harge tablier antijavel classique - khaled ( shawarma w nos )' then v_nom_off := 'Tablier AntiJavel Classique';
      when 'restaurant biban tabler inbermiblle', 'restaurant biben tabler imbrmibal' then v_nom_off := 'Tablier imperméable';
      when 'sweatshirt col chemise' then v_nom_off := 'Sweatshirt col chemise';
      when 'sweatshirt col chemise avec fermeture' then v_nom_off := 'Sweatshirt col chemise avec fermeture';
      when 'sweet shirt' then v_nom_off := 'Sweatshirt';
      when 'sweet shirt col rond' then v_nom_off := 'Sweatshirt col rond';
      when 'pantalon femme de service noir - linda( suivi par yosr)' then v_nom_off := 'Pantalon femme de service';
      when 'demi femme service', 'demi. femme service', 'demi tablier  femme de service noir - linda( suivi par yosr)' then v_nom_off := 'Demi-Tablier';
      when 'côte' then v_nom_off := 'Côte'; v_type_sf := 'composant';
      when 'capuche' then v_nom_off := 'Capuche'; v_type_sf := 'composant';
      when 'doublure doudoune' then v_nom_off := 'Doublure'; v_type_sf := 'composant';
      else v_nom_off := null;
    end case;

    if v_nom_off is not null then
      select id into v_art_id from public.articles_referentiel where nom_officiel = v_nom_off limit 1;
      if v_art_id is not null then
        update public.semi_fini_stock
           set article_texte_origine = coalesce(article_texte_origine, article),
               article_id = v_art_id,
               type_sf = v_type_sf
         where id = v_rec.id;

        insert into public.article_normalisation_historique (lot_id, table_cible, row_id, ancien_nom, nouveau_nom, article_id)
        values (v_lot_id, 'semi_fini_stock', v_rec.id, v_rec.article, v_nom_off, v_art_id);
      end if;
    end if;
  end loop;

  return v_lot_id;
end;
$$;

revoke all on function public.appliquer_normalisation_certaine() from public, anon;
grant execute on function public.appliquer_normalisation_certaine() to authenticated;
