-- =====================================================================
-- 083 – Finalisation Étape 1 :
--   1. Colonne reference officielle sur articles_referentiel
--   2. Synchronisation idempotente des 60 articles officiels + références
--   3. Table accessoires_referentiel (fournitures, mercerie & consommables)
--      avec familles, codes, unités et variantes concrètes
-- =====================================================================

-- 1. Colonne reference (non unique : ex. VC utilisé pour Veste 3/4 et Veste Chef Classique)
alter table public.articles_referentiel
  add column if not exists reference text not null default '';

create index if not exists idx_articles_ref_reference
  on public.articles_referentiel (lower(reference))
  where reference <> '';

-- 2. Synchronisation idempotente des articles officiels & références
do $$
declare
  v_item record;
  v_existing_id uuid;
  v_code text;
begin
  for v_item in
    select * from (values
      ('Blouse Allure',              'BLF03',    'catalogue', array['blouse allure']::text[]),
      ('Tunique Aura',               'TAura',    'catalogue', array['tunique aura', 'taura']::text[]),
      ('Blouse Basic',               'BLF01',    'catalogue', array['blouse basic', 'blouse femme basic', 'blouse basique']::text[]),
      ('Blouse Classic',             'BLF02',    'catalogue', array['blouse classic', 'blouse classique']::text[]),
      ('Blouse Comfort',             'BLF04',    'catalogue', array['blouse comfort', 'blouse confort']::text[]),
      ('Blouse Dentella',            '',         'catalogue', array['blouse dentella']::text[]),
      ('Blouse Elite',               'BLF07',    'catalogue', array['blouse elite', 'blouse élite']::text[]),
      ('Blouse Optique',             '',         'valide',    array['blouse optique', 'blouse optic', 'jet serie blouse optic']::text[]),
      ('Blouse Expert',              'BLH02',    'catalogue', array['blouse expert']::text[]),
      ('Blouse Femme de Ménage',     'BFM',      'valide',    array['blouse femme de menage', 'bfm']::text[]),
      ('Devant Femme de Service',    'D',        'valide',    array['devant femme de service']::text[]),
      ('Calot Femme de Service',     'CF',       'valide',    array['calot femme de service']::text[]),
      ('Blouse Femme de Service',    'TFS',      'valide',    array['blouse femme de service', 'tunique femme de service', 'tfs']::text[]),
      ('Blouse Medica',              'BLF06',    'catalogue', array['blouse medica', 'blouse médica']::text[]),
      ('Blouse Noble',               'BN',       'catalogue', array['blouse noble']::text[]),
      ('Blouse Premium',             'BLH01',    'catalogue', array['blouse premium']::text[]),
      ('Blouse Signature',           'BLF08',    'catalogue', array['blouse signature']::text[]),
      ('Calot Chef',                 'C',        'catalogue', array['calot chef', 'calot de cuisine', 'calot', 'calotte']::text[]),
      ('Devant Chef',                'DC',       'catalogue', array['devant chef']::text[]),
      ('Pantalon Chef',              'PC',       'catalogue', array['pantalon chef']::text[]),
      ('Toque Chef',                 'TP',       'catalogue', array['toque chef', 'toque pirate', 'toque']::text[]),
      ('Veste 3/4',                  'VC',       'catalogue', array['veste 3/4']::text[]),
      ('Veste Chef Classique',       'VC',       'catalogue', array['veste chef classique']::text[]),
      ('Veste Chef IT',              'IT',       'catalogue', array['veste chef it', 'veste it']::text[]),
      ('Veste Chef Prestige',        'VP',       'catalogue', array['veste chef prestige']::text[]),
      ('Pantalon Médical',           'PM',       'catalogue', array['pantalon medical', 'pantalon médical']::text[]),
      ('Set Casaque ComfyMed',       'CM',       'catalogue', array['set casaque comfymed', 'comfymed']::text[]),
      ('Veste Casaque Nova',         '',         'catalogue', array['veste casaque nova', 'casaque nova']::text[]),
      ('Set Casaque Promed',         '',         'catalogue', array['set casaque promed', 'promed']::text[]),
      ('Tablier AJ',                 'AJ',       'catalogue', array['tablier aj']::text[]),
      ('Tablier Barman',             '',         'valide',    array['tablier barman', 'tablier barmen', 'barmen']::text[]),
      ('Tablier Bistro',             'TBistro',  'catalogue', array['tablier bistro', 'bistro']::text[]),
      ('Tablier Barista 2en1',       'TBarista', 'catalogue', array['tablier barista 2en1', 'barista 2en1']::text[]),
      ('Tablier Imperméable',        '',         'valide',    array['tablier impermeable', 'tablier imperable', 'tabler inbermiblle']::text[]),
      ('Tablier Serge 2en1',         'TS',       'catalogue', array['tablier serge 2en1', 'tabler devant 2en1', 'tablier devant 2en1']::text[]),
      ('Tablier Serge Daim',         'TSD',      'catalogue', array['tablier serge daim', 'tsd']::text[]),
      ('Demi-Tablier',               'DT',       'catalogue', array['demi tablier', 'demi-tablier', 'demi femme service']::text[]),
      ('Gilet de Travail',           'GT',       'catalogue', array['gilet de travail', 'gillet de travail']::text[]),
      ('Gilet de Travail Double C',  'GCC',      'catalogue', array['gilet de travail double c', 'gilet double c', 'gillet double c', 'double c']::text[]),
      ('Pantalon Industriel',        'PI',       'catalogue', array['pantalon industriel', 'pantalon industruil', 'pantalon indus']::text[]),
      ('Doudoune',                   'DD',       'valide',    array['doudoune']::text[]),
      ('Hoodie',                     '',         'catalogue', array['hoodie']::text[]),
      ('Polo',                       '',         'tep',       array['polo']::text[]),
      ('Sweatshirt',                 '',         'tep',       array['sweatshirt', 'sweet', 'swit', 'sweat', 'sweet shirt']::text[]),
      ('Salopette',                  '',         'valide',    array['salopette']::text[]),
      ('TB',                         '',         'valide',    array['tb']::text[]),
      ('T-shirt',                    '',         'tep',       array['t-shirt', 'tshirt', 'tee shirt']::text[]),
      ('Chachia',                    '',         'valide',    array['chachia']::text[]),
      ('Arakia',                     '',         'valide',    array['arakia']::text[]),
      ('Pantalon VIP',               'P.VIP',    'valide',    array['pantalon vip', 'p.vip']::text[]),
      ('Tablier Maîtresse',          '',         'valide',    array['tablier maitresse', 'tablier maîtresse']::text[]),
      ('Tablier Enfants',            '',         'valide',    array['tablier enfants', 'tablier enfant']::text[]),
      ('Blouse Olivia',              'BOlivia',  'valide',    array['blouse olivia', 'bolivia']::text[]),
      ('Tablier Olivia',             'TOlivia',  'valide',    array['tablier olivia', 'tolivia']::text[]),
      ('Gilet Olivia',               'GOlivia',  'valide',    array['gilet olivia', 'golivia']::text[]),
      ('Salopette Olivia',           'SOlivia',  'valide',    array['salopette olivia', 'solivia']::text[]),
      ('Pantalon Olivia',            'POlivia',  'valide',    array['pantalon olivia', 'polivia']::text[]),
      ('Veste Dengri SM',            '',         'valide',    array['veste dengri sm', 'dengri sm']::text[]),
      ('Veste Dengri AM',            '',         'valide',    array['veste dengri am', 'dengri am']::text[]),
      ('Pantalon Dengri',            '',         'valide',    array['pantalon dengri', 'dengri']::text[])
    ) as t(nom, ref, cat, aliases)
  loop
    -- Rechercher une correspondance exacte (insensible à la casse) sur nom_officiel
    select id into v_existing_id
      from public.articles_referentiel
     where lower(trim(nom_officiel)) = lower(trim(v_item.nom))
     limit 1;

    if v_existing_id is not null then
      update public.articles_referentiel
         set reference = case when v_item.ref <> '' then v_item.ref else reference end,
             alias = (
               select array_agg(distinct a)
               from unnest(coalesce(alias, '{}'::text[]) || v_item.aliases) as a
               where trim(a) <> ''
             ),
             updated_at = now()
       where id = v_existing_id;
    else
      v_code := upper(regexp_replace(regexp_replace(v_item.nom, '[^a-zA-Z0-9]+', '-', 'g'), '^-|-$', '', 'g'))
                || '-' || substr(md5(v_item.nom), 1, 4);
      insert into public.articles_referentiel (code, reference, nom_officiel, categorie, alias)
      values (v_code, v_item.ref, v_item.nom, v_item.cat, v_item.aliases)
      on conflict (nom_officiel) do update
        set reference = case when excluded.reference <> '' then excluded.reference else articles_referentiel.reference end,
            updated_at = now();
    end if;
  end loop;
end $$;

-- 3. Table référentiel des accessoires, fournitures & consommables
create table if not exists public.accessoires_referentiel (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  nom text not null,
  famille text not null,
  unite text not null default 'pièce',
  variante_de_code text null,
  actif boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_accessoires_ref_famille
  on public.accessoires_referentiel (famille)
  where actif = true;

alter table public.accessoires_referentiel enable row level security;

drop policy if exists accessoires_ref_select on public.accessoires_referentiel;
create policy accessoires_ref_select on public.accessoires_referentiel
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists accessoires_ref_write on public.accessoires_referentiel;
create policy accessoires_ref_write on public.accessoires_referentiel
  for all to authenticated
  using (public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]))
  with check (public.has_any_role(array['ordo', 'responsable', 'admin']::app_role[]));

grant select, insert, update, delete on public.accessoires_referentiel to authenticated;

-- 4. Peuplement idempotent des accessoires, fournitures & variantes concrètes
insert into public.accessoires_referentiel (code, nom, famille, unite, variante_de_code) values
  -- Fermetures & attaches
  ('BTN', 'Boutons', 'Fermetures & attaches', 'pièce', null),
  ('PRS', 'Pressions', 'Fermetures & attaches', 'pièce', null),
  ('ZIP', 'Zips / glissières', 'Fermetures & attaches', 'pièce', null),
  ('VEL', 'Velcro / scratch', 'Fermetures & attaches', 'mètre', null),
  ('CRO', 'Crochets & agrafes', 'Fermetures & attaches', 'pièce', null),
  ('OEI', 'Œillets', 'Fermetures & attaches', 'pièce', null),
  ('RIV', 'Rivets', 'Fermetures & attaches', 'pièce', null),
  ('BCL', 'Boucles & passants', 'Fermetures & attaches', 'pièce', null),
  -- Variantes concrètes Fermetures & attaches
  ('ZIP-SPIRALE-15', 'Fermeture Spirale 15', 'Fermetures & attaches', 'pièce', 'ZIP'),
  ('ZIP-SPIRALE-55', 'Fermeture Spirale 55', 'Fermetures & attaches', 'pièce', 'ZIP'),
  ('ZIP-SPIRALE-60', 'Fermeture Spirale 60', 'Fermetures & attaches', 'pièce', 'ZIP'),
  ('ZIP-SPIRALE-65', 'Fermeture Spirale 65', 'Fermetures & attaches', 'pièce', 'ZIP'),
  ('PRS-NOIR', 'Boutons Pression Noir', 'Fermetures & attaches', 'pièce', 'PRS'),
  ('PRS-BLANC', 'Boutons Pression Blanc', 'Fermetures & attaches', 'pièce', 'PRS'),
  ('BTN-TRANSPARENT', 'Boutons Boutonnière Transparent', 'Fermetures & attaches', 'pièce', 'BTN'),
  ('BTN-BLEU', 'Boutons Boutonnière Bleu', 'Fermetures & attaches', 'pièce', 'BTN'),
  ('BCL-PASSOIR-D-DORE', 'Passoir D doré', 'Fermetures & attaches', 'pièce', 'BCL'),
  ('BCL-PASSOIR-RECT-DORE', 'Passoir Rectangle doré', 'Fermetures & attaches', 'pièce', 'BCL'),
  ('VEL-SCRATCH', 'Scratch', 'Fermetures & attaches', 'mètre', 'VEL'),

  -- Fils
  ('FIL', 'Fil à coudre', 'Fils', 'bobine', null),
  ('SUR', 'Fil surjet / overlock', 'Fils', 'cône', null),
  ('BRO', 'Fil de broderie', 'Fils', 'bobine', null),
  ('GUI', 'Fil guipé / élastique', 'Fils', 'bobine', null),

  -- Rubans & élastiques
  ('ELA', 'Élastique', 'Rubans & élastiques', 'mètre', null),
  ('ELA-25', 'Élastique 2,5cm', 'Rubans & élastiques', 'mètre', 'ELA'),
  ('ELA-30', 'Élastique 3cm', 'Rubans & élastiques', 'mètre', 'ELA'),
  ('ELA-40', 'Élastique 4cm', 'Rubans & élastiques', 'mètre', 'ELA'),
  ('ELA-50', 'Élastique 5cm', 'Rubans & élastiques', 'mètre', 'ELA'),
  ('BIA', 'Biais', 'Rubans & élastiques', 'mètre', null),
  ('RUB', 'Ruban / galon', 'Rubans & élastiques', 'mètre', null),
  ('COR', 'Cordon / lacet', 'Rubans & élastiques', 'mètre', null),
  ('PSP', 'Passepoil', 'Rubans & élastiques', 'mètre', null),
  ('SAN', 'Sangle', 'Rubans & élastiques', 'mètre', null),
  ('REF', 'Bande réfléchissante', 'Rubans & élastiques', 'mètre', null),

  -- Renforts & doublures
  ('DBL', 'Doublure', 'Renforts & doublures', 'mètre', null),
  ('ENT', 'Entoilage thermocollant', 'Renforts & doublures', 'mètre', null),
  ('MOL', 'Molleton / ouatine', 'Renforts & doublures', 'mètre', null),

  -- Étiquetage & marquage
  ('ETQ', 'Étiquette tissée (marque)', 'Étiquetage & marquage', 'pièce', null),
  ('ECO', 'Étiquette composition / entretien', 'Étiquetage & marquage', 'pièce', null),
  ('ETL', 'Étiquette taille', 'Étiquetage & marquage', 'pièce', null),
  ('HTG', 'Hangtag / étiquette carton', 'Étiquetage & marquage', 'pièce', null),

  -- Personnalisation (consommables)
  ('DTF', 'Film DTF', 'Personnalisation (consommables)', 'mètre', null),
  ('ENC', 'Encre DTF', 'Personnalisation (consommables)', 'litre', null),
  ('PDR', 'Poudre DTF', 'Personnalisation (consommables)', 'kg', null),
  ('TRF', 'Transfert / flex / flock', 'Personnalisation (consommables)', 'mètre', null),
  ('STB', 'Stabilisateur broderie', 'Personnalisation (consommables)', 'mètre', null),
  ('SUB', 'Papier sublimation', 'Personnalisation (consommables)', 'mètre', null),

  -- Conditionnement
  ('SAC', 'Sachet / pochette', 'Conditionnement', 'pièce', null),
  ('CTR', 'Cintre', 'Conditionnement', 'pièce', null),
  ('CAR', 'Carton', 'Conditionnement', 'pièce', null),
  ('PST', 'Papier de soie', 'Conditionnement', 'feuille', null),
  ('ADH', 'Adhésif / ruban colis', 'Conditionnement', 'rouleau', null)
on conflict (code) do update set
  nom = excluded.nom,
  famille = excluded.famille,
  unite = excluded.unite,
  variante_de_code = excluded.variante_de_code,
  updated_at = now();
