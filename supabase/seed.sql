-- =====================================================================
-- seed.sql – Données de démonstration (à exécuter dans le SQL Editor Supabase,
-- APRÈS les 3 migrations). Mot de passe de tous les comptes démo : Tenue2026!
-- ⚠️ Supprimez ces comptes avant la mise en production réelle.
-- =====================================================================

-- ---------- 8 utilisateurs (un par rôle) ----------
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

update profiles p set actif = true, role = v.role::app_role, phone = v.tel
from (values
  ('a0000000-0000-0000-0000-000000000001'::uuid, 'admin',              '+216 70 000 001'),
  ('a0000000-0000-0000-0000-000000000002'::uuid, 'responsable',        '+216 70 000 002'),
  ('a0000000-0000-0000-0000-000000000003'::uuid, 'commercial',         '+216 70 000 003'),
  ('a0000000-0000-0000-0000-000000000004'::uuid, 'matelassage',        '+216 70 000 004'),
  ('a0000000-0000-0000-0000-000000000005'::uuid, 'coupe',              '+216 70 000 005'),
  ('a0000000-0000-0000-0000-000000000006'::uuid, 'etiquetage',         '+216 70 000 006'),
  ('a0000000-0000-0000-0000-000000000007'::uuid, 'semi_fini',          '+216 70 000 007'),
  ('a0000000-0000-0000-0000-000000000008'::uuid, 'magasin_expedition', '+216 70 000 008')
) as v(id, role, tel) where p.id = v.id;

-- ---------- clients, modèles ----------
insert into clients(nom, telephone) values
  ('Hôtel Carthage Palace', '+216 71 111 111'),
  ('Clinique Les Oliviers', '+216 71 222 222'),
  ('Restaurant Dar El Jeld', '+216 71 333 333'),
  ('Banque du Sud', '+216 71 444 444'),
  ('Hôtel Gammarth Resort', '+216 71 555 555');

insert into modeles(code, nom) values
  ('POLO-HOM', 'Polo homme piqué'),
  ('VESTE-PRO', 'Veste de service'),
  ('CHEMISE-F', 'Chemise femme'),
  ('BLOUSE-M', 'Blouse médicale');

-- ---------- matières, stock, consommations ----------
insert into stock_matieres(nom, unite, stock_dispo, seuil_alerte) values
  ('Tissu piqué blanc',   'm',   180,  50),
  ('Tissu gabardine bleu','m',    90,  40),
  ('Tissu popeline',      'm',   400, 100),
  ('Fil à coudre',        'm', 50000, 10000),
  ('Boutons',             'pcs', 600, 200),
  ('Étiquettes',          'pcs',2000, 500),
  ('Fermeture éclair',    'pcs',  15,  30);

insert into besoins_matiere(modele_id, matiere_id, conso_par_piece, perte_pct)
select m.id, s.id, v.conso, v.perte
from (values
  ('POLO-HOM','Tissu piqué blanc',1.2,5), ('POLO-HOM','Fil à coudre',120,3), ('POLO-HOM','Boutons',3,2), ('POLO-HOM','Étiquettes',2,0),
  ('VESTE-PRO','Tissu gabardine bleu',2.1,7), ('VESTE-PRO','Fil à coudre',250,3), ('VESTE-PRO','Boutons',5,2),
  ('VESTE-PRO','Fermeture éclair',1,0), ('VESTE-PRO','Étiquettes',2,0),
  ('CHEMISE-F','Tissu popeline',1.6,6), ('CHEMISE-F','Fil à coudre',150,3), ('CHEMISE-F','Boutons',8,2), ('CHEMISE-F','Étiquettes',2,0),
  ('BLOUSE-M','Tissu popeline',1.9,6), ('BLOUSE-M','Fil à coudre',180,3), ('BLOUSE-M','Boutons',6,2), ('BLOUSE-M','Étiquettes',2,0)
) as v(code, matiere, conso, perte)
join modeles m on m.code = v.code
join stock_matieres s on s.nom = v.matiere;

-- ---------- 5 commandes ----------
insert into commandes(reference, client_id, date_commande, date_livraison, statut, created_by)
select v.ref, c.id, today_tn() - 14, today_tn() + v.liv, v.st::statut, 'a0000000-0000-0000-0000-000000000003'
from (values
  ('CMD-2026-001','Hôtel Carthage Palace',  10, 'a_faire'),
  ('CMD-2026-002','Clinique Les Oliviers',   5, 'en_cours'),
  ('CMD-2026-003','Restaurant Dar El Jeld', -3, 'en_cours'),
  ('CMD-2026-004','Banque du Sud',           2, 'en_cours'),
  ('CMD-2026-005','Hôtel Gammarth Resort',  -1, 'en_cours')
) as v(ref, client, liv, st)
join clients c on c.nom = v.client;

insert into commande_lignes(commande_id, modele_id, taille, couleur, quantite, expedie)
select c.id, m.id, v.taille, v.couleur, v.qte, v.exp
from (values
  ('CMD-2026-001','POLO-HOM','M','Blanc',40,false), ('CMD-2026-001','POLO-HOM','L','Blanc',60,false),
  ('CMD-2026-001','POLO-HOM','XL','Blanc',30,false), ('CMD-2026-001','VESTE-PRO','M','Bleu',20,false),
  ('CMD-2026-002','BLOUSE-M','S','Blanc',25,false), ('CMD-2026-002','BLOUSE-M','M','Blanc',50,false),
  ('CMD-2026-002','BLOUSE-M','L','Blanc',40,false), ('CMD-2026-002','BLOUSE-M','XL','Blanc',15,false),
  ('CMD-2026-002','CHEMISE-F','M','Blanc',30,false), ('CMD-2026-002','CHEMISE-F','L','Blanc',20,false),
  ('CMD-2026-003','POLO-HOM','L','Noir',35,false), ('CMD-2026-003','POLO-HOM','XL','Noir',25,false),
  ('CMD-2026-003','VESTE-PRO','L','Bleu',15,false),
  ('CMD-2026-004','CHEMISE-F','S','Bleu ciel',20,true), ('CMD-2026-004','CHEMISE-F','M','Bleu ciel',45,false),
  ('CMD-2026-004','CHEMISE-F','L','Bleu ciel',30,false), ('CMD-2026-004','BLOUSE-M','M','Blanc',12,false),
  ('CMD-2026-005','POLO-HOM','M','Blanc',30,true), ('CMD-2026-005','POLO-HOM','L','Blanc',30,true),
  ('CMD-2026-005','VESTE-PRO','L','Bleu',10,false)
) as v(ref, code, taille, couleur, qte, exp)
join commandes c on c.reference = v.ref
join modeles m on m.code = v.code;

-- ---------- 10 ordres de production à divers stades ----------
insert into ordres_production(numero, commande_id, modele_id, quantite, stage, status, priority, rang, nb_plis, assigned_to, due_date)
select v.num, c.id, m.id, v.qte, v.stage::etape, v.st::statut, v.prio::priorite, v.rang, v.plis, v.who, today_tn() + v.due
from (values
  ('OP-0001','CMD-2026-001','POLO-HOM', 130,'matelassage','a_faire', 'normale',null::int,null::int,'a0000000-0000-0000-0000-000000000004'::uuid, 8),
  ('OP-0002','CMD-2026-001','VESTE-PRO', 20,'matelassage','en_cours','haute',  null,      0,       'a0000000-0000-0000-0000-000000000004'::uuid, 6),
  ('OP-0003','CMD-2026-002','BLOUSE-M', 130,'coupe',      'a_faire', 'haute',  1,         24,      'a0000000-0000-0000-0000-000000000005'::uuid, 1),
  ('OP-0004','CMD-2026-002','CHEMISE-F', 50,'coupe',      'en_cours','normale',2,         12,      'a0000000-0000-0000-0000-000000000005'::uuid, 3),
  ('OP-0005','CMD-2026-003','POLO-HOM',  60,'coupe',      'a_faire', 'basse',  3,         16,      'a0000000-0000-0000-0000-000000000006'::uuid, -2),
  ('OP-0006','CMD-2026-003','VESTE-PRO', 15,'etiquetage', 'a_faire', 'haute',  null,      6,       'a0000000-0000-0000-0000-000000000006'::uuid, -1),
  ('OP-0007','CMD-2026-004','CHEMISE-F', 95,'etiquetage', 'en_cours','normale',null,      20,      'a0000000-0000-0000-0000-000000000006'::uuid, 2),
  ('OP-0008','CMD-2026-004','BLOUSE-M',  12,'etiquetage', 'bloque',  'normale',null,      4,       'a0000000-0000-0000-0000-000000000006'::uuid, 3),
  ('OP-0009','CMD-2026-005','POLO-HOM',  60,'semi_fini',  'en_cours','normale',null,      14,      'a0000000-0000-0000-0000-000000000007'::uuid, 0),
  ('OP-0010','CMD-2026-005','VESTE-PRO', 10,'semi_fini',  'a_faire', 'haute',  null,      5,       'a0000000-0000-0000-0000-000000000006'::uuid, 1)
) as v(num, ref, code, qte, stage, st, prio, rang, plis, who, due)
join commandes c on c.reference = v.ref
join modeles m on m.code = v.code;
select setval('ordre_seq', 10);

-- Historique des étapes déjà terminées (alimente « Mes tâches » et le débit par étape)
insert into taches(ordre_id, stage, status, assigned_to, started_at, finished_at)
select o.id, 'matelassage', 'termine',
       case when o.numero in ('OP-0006','OP-0007') then 'a0000000-0000-0000-0000-000000000006'::uuid
            else 'a0000000-0000-0000-0000-000000000004'::uuid end,
       now() - (row_number() over (order by o.numero)) * interval '14 hours',
       now() - (row_number() over (order by o.numero)) * interval '12 hours'
from ordres_production o where o.stage in ('coupe','etiquetage','semi_fini')
on conflict do nothing;

insert into taches(ordre_id, stage, status, assigned_to, started_at, finished_at)
select o.id, 'coupe', 'termine', 'a0000000-0000-0000-0000-000000000005'::uuid,
       now() - (row_number() over (order by o.numero)) * interval '9 hours',
       now() - (row_number() over (order by o.numero)) * interval '6 hours'
from ordres_production o where o.stage in ('etiquetage','semi_fini')
on conflict do nothing;

-- Bundles des ordres en semi-fini
insert into bundles(ordre_id, numero, taille, quantite, sous_statut)
select o.id, v.num, v.taille, v.qte, v.ss::sous_statut_bundle
from (values
  ('OP-0009','OP-0009-B01','M', 30,'termine'),
  ('OP-0009','OP-0009-B02','L', 30,'en_sous_assemblage'),
  ('OP-0010','OP-0010-B01','L', 10,'pret')
) as v(ordre, num, taille, qte, ss)
join ordres_production o on o.numero = v.ordre;

-- Bundles d'un ordre en étiquetage (tickets déjà générés)
insert into bundles(ordre_id, numero, taille, quantite, sous_statut)
select o.id, v.num, v.taille, v.qte, 'pret'
from (values
  ('OP-0007','OP-0007-B01','L',20), ('OP-0007','OP-0007-B02','L',10),
  ('OP-0007','OP-0007-B03','M',20), ('OP-0007','OP-0007-B04','M',20), ('OP-0007','OP-0007-B05','M',5),
  ('OP-0007','OP-0007-B06','S',20)
) as v(ordre, num, taille, qte)
join ordres_production o on o.numero = v.ordre;
