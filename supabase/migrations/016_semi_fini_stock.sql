-- =====================================================================
-- 016 – Stock Semi-fini (état actuel + sorties chaîne multiples)
--       Pré-rempli avec la fiche réelle du 09/12/2026 (43 lignes)
-- =====================================================================

create table if not exists semi_fini_stock (
  id uuid primary key default gen_random_uuid(),
  date_entree date not null default today_tn(),
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  qte_coupe_initial integer check (qte_coupe_initial is null or qte_coupe_initial >= 0),
  etat text not null default 'coupé',
  remarque text not null default '',
  sorties jsonb not null default '[]'::jsonb,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_semi_fini_stock_date on semi_fini_stock(date_entree desc, created_at asc);
create index if not exists idx_semi_fini_stock_etat on semi_fini_stock(etat);

drop trigger if exists trg_semi_fini_stock_updated on semi_fini_stock;
create trigger trg_semi_fini_stock_updated before update on semi_fini_stock
  for each row execute function set_updated_at();

alter table semi_fini_stock enable row level security;

drop policy if exists semi_fini_stock_select on semi_fini_stock;
create policy semi_fini_stock_select on semi_fini_stock for select to authenticated
  using (my_role() is not null);

drop policy if exists semi_fini_stock_write on semi_fini_stock;
create policy semi_fini_stock_write on semi_fini_stock for all to authenticated
  using (has_any_role(array['admin','responsable','semi_fini','coupe','etiquetage','magasin_expedition']::app_role[]))
  with check (has_any_role(array['admin','responsable','semi_fini','coupe','etiquetage','magasin_expedition']::app_role[]));

grant select, insert, update, delete on semi_fini_stock to authenticated;

do $$ begin
  alter publication supabase_realtime add table semi_fini_stock;
exception when duplicate_object then null;
end $$;

-- Pré-remplissage idempotent avec les 43 lignes réelles du 09/12/2026
insert into semi_fini_stock(date_entree, article, couleur, taille, qte_coupe_initial, etat, remarque)
select v.dt, v.article, v.couleur, v.taille, v.qte, v.etat, v.remarque
from (values
  (date '2026-12-09', 'PANTALON INDUSTRIEL 98 401512_94512564',                  'noir',             '2XL',                 9,    'coupé',          ''),
  (date '2026-12-09', 'Pantalon VIP - Soula Ali - Sabrine',                      'noir',             '3XL',                 10,   'coupé',          ''),
  (date '2026-12-09', 'Pantalon Chef Capelo 28840265',                           'ABS beige',        'S + 2XL',             1,    'coupé',          ''),
  (date '2026-12-09', 'Gilet sans manche - Vital ASCENSEURS 50955917',           'ABS Noir',         'M + S',               8,    'coupé',          ''),
  (date '2026-12-09', 'Gilet Sans poche - Rayen 26153189',                       'ABS noir + vert',  'M',                   7,    'coupé',          ''),
  (date '2026-12-09', 'Devant sans manche - Mahdi Nasser 98701853',              'ABS Noir',         'L',                   4,    'coupé',          ''),
  (date '2026-12-09', 'Veste Premium + Pantalon Chef - Number One',              'Cojitexe',         'XL',                  1,    'coupé',          ''),
  (date '2026-12-09', 'Devant 2en1 + Anti Javel standard',                       'noir',             'standard',            312,  'coupé',          ''),
  (date '2026-12-09', 'Harj blouse toque pirate / Demi + poche 2en1 - Hajer',    'Rouge bordeaux',   'L + XL + 2XL + 3XL',  20,   'coupé',          ''),
  (date '2026-12-09', 'Veste chef cuisine - Ayoub Dammak 98188380',              'ABS Noir',         'M',                   120,  'coupé',          ''),
  (date '2026-12-09', 'Blouse Basique - Stock',                                  'ABS',              '6',                   16,   'coupé',          ''),
  (date '2026-12-09', 'Tablier - Soula Ali 98429638',                            'Crêpe Beige',      'standard',            16,   '',               ''),
  (date '2026-12-09', 'Pantalon casaque',                                        'crêpe',            'M',                   10,   'pret a couture', ''),
  (date '2026-12-09', 'Pantalon casaque',                                        'crêpe',            'XL',                  22,   'pret a couture', ''),
  (date '2026-12-09', 'Blouse Basique blanc',                                    '',                 'T2',                  20,   'pret a couture', ''),
  (date '2026-12-09', 'Veste blanc IT',                                          '',                 'S - M - L - XL - 2XL',7,    'pret a couture', ''),
  (date '2026-12-09', 'Pantalon industriel',                                     'Bleu',             'M',                   19,   'pret a couture', ''),
  (date '2026-12-09', 'Pantalon industriel',                                     'Bleu',             'L',                   15,   'pret a couture', ''),
  (date '2026-12-09', 'Pantalon industriel',                                     'Gris',             'L',                   10,   'pret a couture', ''),
  (date '2026-12-09', 'Veste Premium',                                           'Bleu avec Beige',  'L',                   20,   'pret a couture', ''),
  (date '2026-12-09', 'Veste Premium',                                           'Rouge avec Beige', 'L',                   8,    'pret a couture', ''),
  (date '2026-12-09', 'Veste Premium',                                           'blanc avec noir',  'XL',                  20,   'pret a couture', ''),
  (date '2026-12-09', 'Veste Premium',                                           'blanc avec noir',  '2XL',                 20,   'pret a couture', ''),
  (date '2026-12-09', 'Veste Chef',                                              '',                 '3XL',                 16,   'pret a couture', ''),
  (date '2026-12-09', 'Demi tablier',                                            'blanc',            '',                    49,   'coupé',          ''),
  (date '2026-12-09', 'Demi tablier',                                            'beige',            '',                    27,   'coupé',          ''),
  (date '2026-12-09', 'Demi tablier',                                            'rouge',            '',                    27,   'coupé',          ''),
  (date '2026-12-09', 'Calot',                                                   'blanc',            '',                    109,  'coupé',          ''),
  (date '2026-12-09', 'Demi tablier',                                            'noir',             '',                    6,    'coupé',          'atwel men demi la3di'),
  (date '2026-12-09', 'Poche pantalon industriel',                               'noir',             '',                    null, 'coupé',          ''),
  (date '2026-12-09', 'Rest doubler doudoune flexi',                             'noir',             '1',                   29,   '',               ''),
  (date '2026-12-09', 'Rest doubler doudoune flexi',                             'noir',             '2',                   60,   'coupé',          ''),
  (date '2026-12-09', 'Rest doubler doudoune flexi',                             'noir',             '3',                   30,   'coupé',          ''),
  (date '2026-12-09', 'Blouse femme',                                            'noir',             'M',                   3,    'coupé',          ''),
  (date '2026-12-09', 'Blouse femme',                                            'noir',             'L',                   3,    'coupé',          ''),
  (date '2026-12-09', 'Veste chef',                                              'noir',             'XL',                  30,   'coupé',          ''),
  (date '2026-12-09', 'Veste chef',                                              'noir',             '2XL',                 30,   'coupé',          ''),
  (date '2026-12-09', 'Harj blouse femme',                                       'rouge',            'L',                   20,   'coupé',          ''),
  (date '2026-12-09', 'Harj blouse femme',                                       'rouge',            'XL',                  20,   'coupé',          ''),
  (date '2026-12-09', 'Harj blouse femme',                                       'rouge',            '2XL',                 20,   'coupé',          ''),
  (date '2026-12-09', 'Harj blouse femme',                                       'rouge',            '3XL',                 20,   'coupé',          ''),
  (date '2026-12-09', 'Gilet sans manche',                                       'Noir',             '3',                   50,   'pret a couture', ''),
  (date '2026-12-09', 'Pantalon Chef / clients Mahdi turki',                     'gris',             'XL',                  10,   'coupé',          '')
) as v(dt, article, couleur, taille, qte, etat, remarque)
where not exists (select 1 from semi_fini_stock);
