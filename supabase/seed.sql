-- =====================================================================
-- seed.sql – Données réelles de l'atelier (fiches papier)
-- À exécuter dans le SQL Editor Supabase APRÈS les migrations 001 à 010.
-- Mot de passe des comptes par rôle : Tenue2026!
-- =====================================================================

begin;

-- 1. Nettoyage complet des anciennes données de test (si présentes)
delete from notifications;
delete from historique;
delete from comptes_rendus;
delete from task_images;
delete from tache_details;
delete from taches_jour;
delete from tache_modeles;
delete from rapports_journaliers;
delete from reclamation_lignes;
delete from reclamations;
delete from sous_traitants;
delete from restes_stock;
delete from bundles;
delete from taches;
delete from ordres_production;
delete from besoin_overrides;
delete from besoins_matiere;
delete from commande_lignes;
delete from commandes;
delete from modeles;
delete from clients;
delete from stock_matieres;

alter sequence ordre_seq restart with 1;
alter sequence reclamation_seq restart with 1;

-- 2. Comptes utilisateurs par rôle (aucun nom personnel en dur)
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  crypt('Tenue2026!', gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('full_name', u.nom),
  now(), now(), '', '', '', ''
from (values
  ('a0000000-0000-0000-0000-000000000001'::uuid, 'admin@tenuepro.tn',       'Administrateur'),
  ('a0000000-0000-0000-0000-000000000002'::uuid, 'responsable@tenuepro.tn', 'Responsable'),
  ('a0000000-0000-0000-0000-000000000003'::uuid, 'commercial@tenuepro.tn',  'Commercial'),
  ('a0000000-0000-0000-0000-000000000009'::uuid, 'traceur@tenuepro.tn',     'Traceur'),
  ('a0000000-0000-0000-0000-000000000004'::uuid, 'matelassage@tenuepro.tn', 'Matelassage'),
  ('a0000000-0000-0000-0000-000000000005'::uuid, 'coupe@tenuepro.tn',       'Coupe'),
  ('a0000000-0000-0000-0000-000000000006'::uuid, 'etiquetage@tenuepro.tn',  'Étiquetage'),
  ('a0000000-0000-0000-0000-000000000007'::uuid, 'semi-fini@tenuepro.tn',   'Semi-fini'),
  ('a0000000-0000-0000-0000-000000000008'::uuid, 'magasin@tenuepro.tn',     'Magasin / Expédition')
) as u(id, email, nom)
on conflict (id) do nothing;

insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', u.id::text, now(), now(), now()
from auth.users u where u.email like '%@tenuepro.tn'
  and not exists (select 1 from auth.identities i where i.user_id = u.id);

update profiles p set actif = true, role = v.role::app_role, full_name = v.nom, phone = v.tel
from (values
  ('a0000000-0000-0000-0000-000000000001'::uuid, 'admin',              'Administrateur',       '+216 70 000 001'),
  ('a0000000-0000-0000-0000-000000000002'::uuid, 'responsable',        'Responsable',          '+216 70 000 002'),
  ('a0000000-0000-0000-0000-000000000003'::uuid, 'commercial',         'Commercial',           '+216 70 000 003'),
  ('a0000000-0000-0000-0000-000000000009'::uuid, 'traceur',            'Traceur',              '+216 70 000 009'),
  ('a0000000-0000-0000-0000-000000000004'::uuid, 'matelassage',        'Matelassage',          '+216 70 000 004'),
  ('a0000000-0000-0000-0000-000000000005'::uuid, 'coupe',              'Coupe',                '+216 70 000 005'),
  ('a0000000-0000-0000-0000-000000000006'::uuid, 'etiquetage',         'Étiquetage',           '+216 70 000 006'),
  ('a0000000-0000-0000-0000-000000000007'::uuid, 'semi_fini',          'Semi-fini',            '+216 70 000 007'),
  ('a0000000-0000-0000-0000-000000000008'::uuid, 'magasin_expedition', 'Magasin / Expédition', '+216 70 000 008')
) as v(id, role, nom, tel) where p.id = v.id;

-- Assignataires par défaut de la chaîne automatique (par rôle)
update regles_workflow set default_assignee = 'a0000000-0000-0000-0000-000000000004'::uuid where from_role = 'traceur';
update regles_workflow set default_assignee = 'a0000000-0000-0000-0000-000000000005'::uuid where from_role = 'matelassage';
update regles_workflow set default_assignee = 'a0000000-0000-0000-0000-000000000006'::uuid where from_role = 'coupe';
update regles_workflow set default_assignee = 'a0000000-0000-0000-0000-000000000007'::uuid where from_role = 'etiquetage';
update regles_workflow set default_assignee = 'a0000000-0000-0000-0000-000000000008'::uuid where from_role = 'semi_fini';

-- =====================================================================
-- 3. DONNÉES RÉELLES – Fiche de coupe du 09/12/2026 (43 lignes)
-- =====================================================================

insert into clients(nom, telephone) values
  ('Client 98401512',     '98 401 512 / 94 512 564'),
  ('Soula Ali - Sabrine', null),
  ('Capelo',              '28 840 265'),
  ('Vital Ascenseurs',    '50 955 917'),
  ('Rayen',               '26 153 189'),
  ('Mahdi Nasser',        '98 701 853'),
  ('Number One',          null),
  ('Hajer',               null),
  ('Ayoub Dammak',        '98 188 380'),
  ('Soula Ali',           '98 429 638'),
  ('Mahdi Turki',         null),
  ('Stock interne',       null);

insert into modeles(code, nom) values
  ('PANT-IND',        'Pantalon Industriel'),
  ('PANT-VIP',        'Pantalon VIP'),
  ('PANT-CHEF',       'Pantalon Chef'),
  ('GILET-SM',        'Gilet sans manche'),
  ('GILET-SP',        'Gilet sans poche'),
  ('DEVANT-SM',       'Devant sans manche'),
  ('ENS-PREM-CHEF',   'Veste Premium + Pantalon Chef'),
  ('DEVANT-2EN1-AJ',  'Devant 2en1 + Anti Javel'),
  ('HARJ-BL-TOQ',     'Harj Blouse Toque Pirate / Demi + Poche 2en1'),
  ('VESTE-CHEF-CUIS', 'Veste Chef Cuisine'),
  ('BLOUSE-BAS',      'Blouse Basique'),
  ('TABLIER',         'Tablier'),
  ('PANT-CASAQUE',    'Pantalon Casaque'),
  ('VESTE-IT',        'Veste IT'),
  ('VESTE-PREM',      'Veste Premium'),
  ('VESTE-CHEF',      'Veste Chef'),
  ('DEMI-TABLIER',    'Demi Tablier'),
  ('CALOT',           'Calot'),
  ('POCHE-PANT-IND',  'Poche Pantalon Industriel'),
  ('DOUBL-DOUD-FLEX', 'Reste Doublure Doudoune Flexi'),
  ('BLOUSE-F',        'Blouse Femme'),
  ('HARJ-BLOUSE-F',   'Harj Blouse Femme');

insert into commandes(reference, client_id, date_commande, date_livraison, statut, notes, created_by)
select v.ref, c.id, date '2026-12-09', null, 'en_cours'::statut, v.notes, 'a0000000-0000-0000-0000-000000000003'::uuid
from (values
  ('CMD-20261209-01',      'Client 98401512',     'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-02',      'Soula Ali - Sabrine', 'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-03',      'Capelo',              'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-04',      'Vital Ascenseurs',    'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-05',      'Rayen',               'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-06',      'Mahdi Nasser',        'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-07',      'Number One',          'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-08',      'Hajer',               'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-09',      'Ayoub Dammak',        'Fiche 09/12/2026 – Coupé'),
  ('CMD-20261209-10',      'Soula Ali',           'Fiche 09/12/2026 – État non précisé'),
  ('CMD-20261209-11',      'Mahdi Turki',         'Fiche 09/12/2026 – Coupé'),
  ('STK-20261209-COUPE',   'Stock interne',       'Fiche 09/12/2026 – Stock coupé (Poche Pantalon Industriel Noir : qté à confirmer)'),
  ('STK-20261209-COUTURE', 'Stock interne',       'Fiche 09/12/2026 – Prêt à couture (Semi-fini)'),
  ('STK-20261209-ENCOURS', 'Stock interne',       'Fiche 09/12/2026 – Reste Doublure Doudoune Flexi T1 (état non précisé)')
) as v(ref, client, notes)
join clients c on c.nom = v.client;

insert into commande_lignes(commande_id, modele_id, taille, couleur, quantite, expedie)
select c.id, m.id, v.taille, v.couleur, v.qte, false
from (values
  ('CMD-20261209-01',      'PANT-IND',        '2XL',               'Noir',              9),
  ('CMD-20261209-02',      'PANT-VIP',        '3XL',               'Noir',             10),
  ('CMD-20261209-03',      'PANT-CHEF',       'S + 2XL',           'ABS Beige',         1),
  ('CMD-20261209-04',      'GILET-SM',        'M + S',             'ABS Noir',          8),
  ('CMD-20261209-05',      'GILET-SP',        'M',                 'ABS Noir + Vert',   7),
  ('CMD-20261209-06',      'DEVANT-SM',       'L',                 'ABS Noir',          4),
  ('CMD-20261209-07',      'ENS-PREM-CHEF',   'XL',                'Cojitexe',          1),
  ('CMD-20261209-08',      'HARJ-BL-TOQ',     'L + XL + 2XL + 3XL','Rouge Bordeaux',   20),
  ('CMD-20261209-09',      'VESTE-CHEF-CUIS', 'M',                 'ABS Noir',        120),
  ('CMD-20261209-10',      'TABLIER',         'Standard',          'Crêpe Beige',      16),
  ('CMD-20261209-11',      'PANT-CHEF',       'XL',                'Gris',             10),

  ('STK-20261209-COUPE',   'DEVANT-2EN1-AJ',  'Standard',          'Noir',            312),
  ('STK-20261209-COUPE',   'BLOUSE-BAS',      '6',                 'ABS',              16),
  ('STK-20261209-COUPE',   'DEMI-TABLIER',    'U',                 'Blanc',            49),
  ('STK-20261209-COUPE',   'DEMI-TABLIER',    'U',                 'Beige',            27),
  ('STK-20261209-COUPE',   'DEMI-TABLIER',    'U',                 'Rouge',            27),
  ('STK-20261209-COUPE',   'DEMI-TABLIER',    'U',                 'Noir',              6),
  ('STK-20261209-COUPE',   'CALOT',           'U',                 'Blanc',           109),
  ('STK-20261209-COUPE',   'POCHE-PANT-IND',  'U',                 'Noir',              1),
  ('STK-20261209-COUPE',   'DOUBL-DOUD-FLEX', '2',                 'Noir',             60),
  ('STK-20261209-COUPE',   'DOUBL-DOUD-FLEX', '3',                 'Noir',             30),
  ('STK-20261209-COUPE',   'BLOUSE-F',        'M',                 'Noir',              3),
  ('STK-20261209-COUPE',   'BLOUSE-F',        'L',                 'Noir',              3),
  ('STK-20261209-COUPE',   'VESTE-CHEF',      'XL',                'Noir',             30),
  ('STK-20261209-COUPE',   'VESTE-CHEF',      '2XL',               'Noir',             30),
  ('STK-20261209-COUPE',   'HARJ-BLOUSE-F',   'L',                 'Rouge',            20),
  ('STK-20261209-COUPE',   'HARJ-BLOUSE-F',   'XL',                'Rouge',            20),
  ('STK-20261209-COUPE',   'HARJ-BLOUSE-F',   '2XL',               'Rouge',            20),
  ('STK-20261209-COUPE',   'HARJ-BLOUSE-F',   '3XL',               'Rouge',            20),

  ('STK-20261209-ENCOURS', 'DOUBL-DOUD-FLEX', '1',                 'Noir',             29),

  ('STK-20261209-COUTURE', 'PANT-CASAQUE',    'M',                 'Crêpe',            10),
  ('STK-20261209-COUTURE', 'PANT-CASAQUE',    'XL',                'Crêpe',            22),
  ('STK-20261209-COUTURE', 'BLOUSE-BAS',      'T2',                'Blanc',            20),
  ('STK-20261209-COUTURE', 'VESTE-IT',        'S-M-L-XL-2XL',      'Blanc',             7),
  ('STK-20261209-COUTURE', 'PANT-IND',        'M',                 'Bleu',             19),
  ('STK-20261209-COUTURE', 'PANT-IND',        'L',                 'Bleu',             15),
  ('STK-20261209-COUTURE', 'PANT-IND',        'L',                 'Gris',             10),
  ('STK-20261209-COUTURE', 'VESTE-PREM',      'L',                 'Bleu avec Beige',  20),
  ('STK-20261209-COUTURE', 'VESTE-PREM',      'L',                 'Rouge avec Beige',  8),
  ('STK-20261209-COUTURE', 'VESTE-PREM',      'XL',                'Blanc avec Noir',  20),
  ('STK-20261209-COUTURE', 'VESTE-PREM',      '2XL',               'Blanc avec Noir',  20),
  ('STK-20261209-COUTURE', 'VESTE-CHEF',      '3XL',               '',                 16),
  ('STK-20261209-COUTURE', 'GILET-SM',        '3',                 'Noir',             50)
) as v(ref, code, taille, couleur, qte)
join commandes c on c.reference = v.ref
join modeles m on m.code = v.code;

-- Ordres de production générés depuis les 43 lignes réelles
insert into ordres_production(commande_id, modele_id, quantite, stage, status, priority, assigned_to)
select
  l.commande_id,
  l.modele_id,
  sum(l.quantite)::int as quantite,
  case
    when c.reference in ('CMD-20261209-10', 'STK-20261209-ENCOURS') then 'coupe'::etape
    when c.reference = 'STK-20261209-COUTURE' then 'semi_fini'::etape
    else 'etiquetage'::etape
  end as stage,
  case
    when c.reference in ('CMD-20261209-10', 'STK-20261209-ENCOURS') then 'en_cours'::statut
    else 'a_faire'::statut
  end as status,
  case when c.reference like 'CMD-%' then 'haute'::priorite else 'normale'::priorite end as priority,
  case
    when c.reference in ('CMD-20261209-10', 'STK-20261209-ENCOURS') then 'a0000000-0000-0000-0000-000000000005'::uuid
    when c.reference = 'STK-20261209-COUTURE' then 'a0000000-0000-0000-0000-000000000007'::uuid
    else 'a0000000-0000-0000-0000-000000000006'::uuid
  end as assigned_to
from commande_lignes l
join commandes c on c.id = l.commande_id
join modeles m on m.id = l.modele_id
group by l.commande_id, l.modele_id, c.reference, m.code
order by c.reference, m.code;

-- Historique des étapes déjà réalisées (fiche du 09/12/2026)
insert into taches(ordre_id, stage, status, assigned_to, started_at, finished_at)
select o.id, 'matelassage'::etape, 'termine'::statut, 'a0000000-0000-0000-0000-000000000004'::uuid,
       timestamptz '2026-12-09 08:00:00+01', timestamptz '2026-12-09 10:00:00+01'
from ordres_production o where o.stage in ('coupe', 'etiquetage', 'semi_fini')
on conflict (ordre_id, stage) do nothing;

insert into taches(ordre_id, stage, status, assigned_to, started_at, finished_at)
select o.id, 'coupe'::etape, 'termine'::statut, 'a0000000-0000-0000-0000-000000000005'::uuid,
       timestamptz '2026-12-09 10:00:00+01', timestamptz '2026-12-09 13:00:00+01'
from ordres_production o where o.stage in ('etiquetage', 'semi_fini')
on conflict (ordre_id, stage) do nothing;

-- Bundles pour les ordres « Prêt à couture » (Semi-fini)
do $$
declare o record; r record; n int;
begin
  for o in select id, numero, commande_id, modele_id from ordres_production where stage = 'semi_fini' order by numero loop
    n := 0;
    for r in
      select taille, sum(quantite)::int as qte
      from commande_lignes where commande_id = o.commande_id and modele_id = o.modele_id
      group by taille order by taille
    loop
      n := n + 1;
      insert into bundles(ordre_id, numero, taille, quantite, sous_statut)
      values (o.id, o.numero || '-B' || lpad(n::text, 2, '0'), r.taille, r.qte, 'pret'::sous_statut_bundle);
    end loop;
  end loop;
end $$;

-- =====================================================================
-- 4. PLAN DU JOUR – Alimenté par les ordres réels de la fiche 09/12/2026
-- =====================================================================
do $$
declare
  r record;
  v_tid uuid;
  v_idx int := 0;
begin
  for r in
    select
      o.id as ordre_id, o.commande_id, o.quantite, o.stage, o.status, o.priority, o.assigned_to,
      c.reference, cl.nom as client_nom, m.nom as modele_nom,
      string_agg(distinct l.couleur, ' / ') filter (where l.couleur <> '') as couleurs,
      jsonb_agg(jsonb_build_object('taille', l.taille, 'quantite', l.quantite)) as tailles
    from ordres_production o
    join commandes c on c.id = o.commande_id
    join clients cl on cl.id = c.client_id
    join modeles m on m.id = o.modele_id
    join commande_lignes l on l.commande_id = o.commande_id and l.modele_id = o.modele_id
    group by o.id, o.commande_id, o.quantite, o.stage, o.status, o.priority, o.assigned_to, c.reference, cl.nom, m.nom
    order by o.numero
  loop
    v_idx := v_idx + 1;
    insert into taches_jour(
      date, role_cible, assigne_a, ordre_id, commande_id, modele, titre,
      instructions, priorite, ordre_affichage, statut, origine, type_travail, created_by
    ) values (
      today_tn(),
      r.stage::text::app_role,
      r.assigned_to,
      r.ordre_id,
      r.commande_id,
      r.modele_nom,
      r.modele_nom || case when r.client_nom <> 'Stock interne' then ' – ' || r.client_nom else ' (Stock)' end,
      coalesce('Fiche 09/12/2026 · ' || r.reference, ''),
      r.priority,
      v_idx,
      case when r.status = 'en_cours' then 'en_cours'::statut_tache_jour else 'a_faire'::statut_tache_jour end,
      'manuelle',
      'fabrication',
      'a0000000-0000-0000-0000-000000000002'::uuid
    ) returning id into v_tid;

    insert into tache_details(tache_id, tissu_couleur, tailles, quantite_prevue)
    values (v_tid, coalesce(r.couleurs, ''), r.tailles, r.quantite);
  end loop;
end $$;

-- =====================================================================
-- 5. STOCK RESTES RÉEL (fiche 09/12/2026 : rest doubler doudoune flexi)
-- =====================================================================
insert into restes_stock(article, couleur, taille, quantite, emplacement, remarque) values
  ('Reste Doublure Doudoune Flexi', 'Noir', '1', 29, '', 'Fiche 09/12/2026'),
  ('Reste Doublure Doudoune Flexi', 'Noir', '2', 60, '', 'Fiche 09/12/2026 – coupé'),
  ('Reste Doublure Doudoune Flexi', 'Noir', '3', 30, '', 'Fiche 09/12/2026 – coupé');

-- =====================================================================
-- 6. RÉCLAMATION SOUS-TRAITANT RÉELLE (fiche papier : 60 reçus / 60 restance)
-- =====================================================================
do $$
declare
  v_st uuid;
  v_rec uuid;
begin
  insert into sous_traitants(nom, telephone, remarque)
  values ('Sous-traitant 1', '', 'À renommer dans Réclamations → Sous-traitants')
  returning id into v_st;

  insert into reclamations(sous_traitant_id, client, date_reception, statut, remarque, created_by)
  values (
    v_st,
    '60 reçus / 60 restance',
    today_tn(),
    'signalee',
    'Pièces manquantes signalées sur fiche papier',
    'a0000000-0000-0000-0000-000000000006'::uuid
  ) returning id into v_rec;

  insert into reclamation_lignes(reclamation_id, article, couleur, quantite_manquante, motif) values
    (v_rec, 'Patte', 'Bleu marine', 4,    'manquant'),
    (v_rec, 'Patte', 'Noir',        4,    'manquant'),
    (v_rec, 'Patte', 'Marron',      8,    'manquant'),
    (v_rec, 'Patte', 'Vert',        4,    'manquant'),
    (v_rec, 'Patte', 'Burgundy',    9,    'manquant'),
    (v_rec, 'Patte', 'Beige',       null, 'manquant');
end $$;

-- =====================================================================
-- 7. FICHES RÉELLES TRACEUR & MATELASSAGE (photos fiches papier Tenue Pro)
-- =====================================================================
do $$
declare
  v_tid uuid;
begin
  -- Fiche Traceur réelle #1 : Haythem (52909907) – Hoodie MR Marron Beige
  insert into taches_jour(
    date, role_cible, assigne_a, modele, titre, instructions,
    priorite, ordre_affichage, statut, origine, type_travail, created_by
  ) values (
    today_tn(), 'traceur', 'a0000000-0000-0000-0000-000000000009'::uuid,
    'Hoodie MR Marron Beige',
    'Hoodie MR Marron Beige – Haythem',
    'Impression · Date maximale 14 décembre si non mt3dihech',
    'haute', 1, 'a_faire', 'manuelle', 'fabrication',
    'a0000000-0000-0000-0000-000000000002'::uuid
  ) returning id into v_tid;

  insert into tache_details(tache_id, tissu_couleur, tailles, quantite_prevue, extras) values (
    v_tid, 'Marron Beige',
    '[{"taille":"T1","quantite":5},{"taille":"T2","quantite":2},{"taille":"T3","quantite":2},{"taille":"4XL","quantite":1}]'::jsonb,
    10,
    '{"client_nom":"Haythem","client_tel":"52909907","type_marquage":"Impression","date_max":"Date maximale 14 décembre si non mt3dihech"}'::jsonb
  );

  -- Fiche Traceur réelle #2 : Number One (54341494) – Veste premium
  insert into taches_jour(
    date, role_cible, assigne_a, modele, titre, instructions,
    priorite, ordre_affichage, statut, origine, type_travail, created_by
  ) values (
    today_tn(), 'traceur', 'a0000000-0000-0000-0000-000000000009'::uuid,
    'Veste premium',
    'Veste premium – Number One',
    'Impression · 23/11/2026',
    'normale', 2, 'a_faire', 'manuelle', 'fabrication',
    'a0000000-0000-0000-0000-000000000002'::uuid
  ) returning id into v_tid;

  insert into tache_details(tache_id, tissu_couleur, tailles, quantite_prevue, extras) values (
    v_tid, 'Noir / Bleu marine',
    '[{"taille":"M (noir)","quantite":2},{"taille":"XL (noir)","quantite":1},{"taille":"L (bleu marine)","quantite":2}]'::jsonb,
    5,
    '{"client_nom":"Number One","client_tel":"54341494","type_marquage":"Impression","date_max":"23/11/2026"}'::jsonb
  );

  -- Fiche Matelassage réelle : Haythem + Stock – Capuche B Couleur (tableau exact)
  insert into taches_jour(
    date, role_cible, assigne_a, modele, titre, instructions,
    priorite, ordre_affichage, statut, origine, type_travail, created_by
  ) values (
    today_tn(), 'matelassage', 'a0000000-0000-0000-0000-000000000004'::uuid,
    'Capuche B Couleur',
    'Capuche B Couleur – Haythem + Stock',
    'Fiche matelassage papier',
    'haute', 1, 'en_cours', 'manuelle', 'fabrication',
    'a0000000-0000-0000-0000-000000000002'::uuid
  ) returning id into v_tid;

  insert into tache_details(tache_id, tissu_couleur, nb_plis, quantite_prevue, extras) values (
    v_tid, 'Marron / Vert / Beige', 24, 24,
    jsonb_build_object(
      'client_nom', 'Haythem + Stock',
      'fiche_lignes', jsonb_build_array(
        jsonb_build_object('taille','1/4','couleur','Marron','n_rolo','','metrage','','n_plis','6','rester','','imp_bro',''),
        jsonb_build_object('taille','1/2/3','couleur','Marron','n_rolo','','metrage','','n_plis','12','rester','1','imp_bro',''),
        jsonb_build_object('taille','1/2/3','couleur','Vert','n_rolo','','metrage','','n_plis','3','rester','2','imp_bro',''),
        jsonb_build_object('taille','1/2/3','couleur','Beige','n_rolo','','metrage','','n_plis','3','rester','','imp_bro','')
      )::text
    )
  );
end $$;

commit;
