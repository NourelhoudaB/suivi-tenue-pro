-- =====================================================================
-- 110 – Inventaire journalier Magasin spécifique Matières Premières
--   - Référentiel des 114 matières premières (Tissu, Mercerie, Emballage)
--   - Table inventaire_magasin_mp (saisie journalière Initial / Entrées / Sorties / Final)
--   - Table inventaire_magasin_mp_historique (traçabilité créations & corrections)
--   - RPC transactionnelle enregistrer_inventaire_magasin_mp
-- =====================================================================

-- 1. Référentiel Matières premières
create table if not exists public.referentiel_matieres_premieres (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  nom text not null,
  categorie text not null check (categorie in ('Tissu', 'Mercerie', 'Emballage')),
  type text not null default '',
  composition text not null default '',
  caracteristiques text not null default '',
  unite text not null default 'm',
  cout_unitaire numeric(10,3) not null default 0,
  stock_actuel numeric(12,2) not null default 0,
  seuil_alerte numeric(12,2) not null default 0,
  actif boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ref_mp_categorie on public.referentiel_matieres_premieres (categorie, nom);

-- 2. Inventaire journalier Magasin (Matières premières)
create table if not exists public.inventaire_magasin_mp (
  id uuid primary key default gen_random_uuid(),
  date_inventaire date not null default current_date,
  matiere_id uuid not null references public.referentiel_matieres_premieres(id) on delete cascade,
  ref text not null,
  nom text not null,
  categorie text not null,
  unite text not null default 'm',
  stock_initial numeric(12,2) not null default 0,
  entrees numeric(12,2) not null default 0 check (entrees >= 0),
  sorties numeric(12,2) not null default 0 check (sorties >= 0),
  stock_final numeric(12,2) generated always as (stock_initial + entrees - sorties) stored,
  remarque text not null default '',
  auteur_id uuid references public.profiles(id) on delete set null,
  auteur_nom text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_inventaire_magasin_mp_date_mat
  on public.inventaire_magasin_mp (date_inventaire, matiere_id);

create index if not exists idx_inventaire_magasin_mp_date
  on public.inventaire_magasin_mp (date_inventaire desc, categorie);

-- 3. Historique des créations et corrections tracées
create table if not exists public.inventaire_magasin_mp_historique (
  id uuid primary key default gen_random_uuid(),
  inventaire_id uuid references public.inventaire_magasin_mp(id) on delete set null,
  date_inventaire date not null,
  matiere_id uuid references public.referentiel_matieres_premieres(id) on delete set null,
  ref text not null,
  nom text not null,
  unite text not null default 'm',
  action text not null check (action in ('creation', 'correction')),
  ancien_stock_initial numeric(12,2),
  nouveau_stock_initial numeric(12,2),
  anciennes_entrees numeric(12,2),
  nouvelles_entrees numeric(12,2),
  anciennes_sorties numeric(12,2),
  nouvelles_sorties numeric(12,2),
  ancien_stock_final numeric(12,2),
  nouveau_stock_final numeric(12,2),
  motif text not null default '',
  auteur_id uuid references public.profiles(id) on delete set null,
  auteur_nom text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_inventaire_magasin_mp_histo_date
  on public.inventaire_magasin_mp_historique (date_inventaire desc, created_at desc);

-- 4. RLS & Privilèges
alter table public.referentiel_matieres_premieres enable row level security;
alter table public.inventaire_magasin_mp enable row level security;
alter table public.inventaire_magasin_mp_historique enable row level security;

drop policy if exists ref_mp_select on public.referentiel_matieres_premieres;
create policy ref_mp_select on public.referentiel_matieres_premieres
  for select to authenticated
  using (public.my_role() is not null);

drop policy if exists ref_mp_write on public.referentiel_matieres_premieres;
create policy ref_mp_write on public.referentiel_matieres_premieres
  for all to authenticated
  using (public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin']::public.app_role[]))
  with check (public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin']::public.app_role[]));

drop policy if exists inv_mp_select on public.inventaire_magasin_mp;
create policy inv_mp_select on public.inventaire_magasin_mp
  for select to authenticated
  using (public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin', 'finance', 'traceur']::public.app_role[]));

drop policy if exists inv_mp_histo_select on public.inventaire_magasin_mp_historique;
create policy inv_mp_histo_select on public.inventaire_magasin_mp_historique
  for select to authenticated
  using (public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin', 'finance', 'traceur']::public.app_role[]));

grant select, insert, update on public.referentiel_matieres_premieres to authenticated;
grant select on public.inventaire_magasin_mp to authenticated;
grant select on public.inventaire_magasin_mp_historique to authenticated;

-- 5. RPC transactionnelle pour enregistrer / corriger une ligne d'inventaire journalier MP
create or replace function public.enregistrer_inventaire_magasin_mp(
  p_date date,
  p_matiere_id uuid,
  p_stock_initial numeric default 0,
  p_entrees numeric default 0,
  p_sorties numeric default 0,
  p_remarque text default '',
  p_motif text default ''
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mp record;
  v_existing record;
  v_inv_id uuid;
  v_auteur_nom text;
  v_init numeric(12,2) := greatest(0, coalesce(p_stock_initial, 0));
  v_in numeric(12,2) := greatest(0, coalesce(p_entrees, 0));
  v_out numeric(12,2) := greatest(0, coalesce(p_sorties, 0));
  v_new_final numeric(12,2);
  v_rem text := trim(coalesce(p_remarque, ''));
  v_motif text := trim(coalesce(p_motif, ''));
begin
  if auth.uid() is null or not public.has_any_role(array['magasin', 'ordo', 'responsable', 'admin']::public.app_role[]) then
    raise exception 'La saisie de l''inventaire Matières Premières est réservée au Magasin / Direction';
  end if;

  select * into v_mp from public.referentiel_matieres_premieres where id = p_matiere_id;
  if not found then
    raise exception 'Matière première introuvable';
  end if;

  v_new_final := v_init + v_in - v_out;
  if v_new_final < 0 then
    raise exception 'Le stock final ne peut pas être négatif (% + % - % = %)', v_init, v_in, v_out, v_new_final;
  end if;

  select coalesce(full_name, 'Magasin') into v_auteur_nom
  from public.profiles where id = auth.uid();

  select * into v_existing
  from public.inventaire_magasin_mp
  where date_inventaire = p_date and matiere_id = p_matiere_id;

  if found then
    if v_motif = '' then
      raise exception 'Veuillez indiquer un motif pour corriger cette ligne d''inventaire';
    end if;

    update public.inventaire_magasin_mp
       set stock_initial = v_init,
           entrees = v_in,
           sorties = v_out,
           remarque = v_rem,
           auteur_id = auth.uid(),
           auteur_nom = v_auteur_nom,
           updated_at = now()
     where id = v_existing.id
     returning id into v_inv_id;

    insert into public.inventaire_magasin_mp_historique (
      inventaire_id, date_inventaire, matiere_id, ref, nom, unite, action,
      ancien_stock_initial, nouveau_stock_initial,
      anciennes_entrees, nouvelles_entrees,
      anciennes_sorties, nouvelles_sorties,
      ancien_stock_final, nouveau_stock_final,
      motif, auteur_id, auteur_nom
    ) values (
      v_inv_id, p_date, p_matiere_id, v_mp.ref, v_mp.nom, v_mp.unite, 'correction',
      v_existing.stock_initial, v_init,
      v_existing.entrees, v_in,
      v_existing.sorties, v_out,
      v_existing.stock_final, v_new_final,
      v_motif, auth.uid(), v_auteur_nom
    );
  else
    insert into public.inventaire_magasin_mp (
      date_inventaire, matiere_id, ref, nom, categorie, unite,
      stock_initial, entrees, sorties, remarque, auteur_id, auteur_nom
    ) values (
      p_date, p_matiere_id, v_mp.ref, v_mp.nom, v_mp.categorie, v_mp.unite,
      v_init, v_in, v_out, v_rem, auth.uid(), v_auteur_nom
    ) returning id into v_inv_id;

    insert into public.inventaire_magasin_mp_historique (
      inventaire_id, date_inventaire, matiere_id, ref, nom, unite, action,
      nouveau_stock_initial, nouvelles_entrees, nouvelles_sorties, nouveau_stock_final,
      motif, auteur_id, auteur_nom
    ) values (
      v_inv_id, p_date, p_matiere_id, v_mp.ref, v_mp.nom, v_mp.unite, 'creation',
      v_init, v_in, v_out, v_new_final,
      coalesce(nullif(v_rem, ''), 'Saisie inventaire journalier'), auth.uid(), v_auteur_nom
    );
  end if;

  -- Mettre à jour le stock disponible actuel sur le référentiel
  update public.referentiel_matieres_premieres
     set stock_actuel = v_new_final,
         updated_at = now()
   where id = p_matiere_id;

  return v_inv_id;
end;
$$;

revoke all on function public.enregistrer_inventaire_magasin_mp(date, uuid, numeric, numeric, numeric, text, text) from public, anon;
grant execute on function public.enregistrer_inventaire_magasin_mp(date, uuid, numeric, numeric, numeric, text, text) to authenticated;

-- 6. Realtime
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'referentiel_matieres_premieres'
    ) then
      alter publication supabase_realtime add table public.referentiel_matieres_premieres;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'inventaire_magasin_mp'
    ) then
      alter publication supabase_realtime add table public.inventaire_magasin_mp;
    end if;
  end if;
end $$;

-- 7. Seed des 114 matières premières officielles (Référentiel TENUPRO · ERP)
insert into public.referentiel_matieres_premieres (ref, nom, categorie, type, composition, caracteristiques, unite, cout_unitaire)
values
  -- Page 1 (27)
  ('FS-45', 'fermeture spirale 45 cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 45 cm', 'u', 0),
  ('nœud', 'nœud', 'Mercerie', 'Nœud', '', '', 'u', 0),
  ('MOUS-C', 'Mousse Coton', 'Mercerie', 'Mousse coton', '', '', 'kg', 0),
  ('SKY-029', 'Sky', 'Tissu', 'Sky', '', '140 cm · Aubergine', 'lot', 11.5),
  ('SKY-024', 'Sky', 'Tissu', 'Sky', '', '140 cm · Rouge Vif', 'lot', 11.49),
  ('SKY-018', 'sky', 'Tissu', 'Sky', '', '140 cm · Rouge Bordeaux', 'lot', 11.5),
  ('SKY-001', 'Sky', 'Tissu', 'Sky', '', '140 cm · Noir', 'lot', 11.5),
  ('PAM-029', 'Polyamide CGT', 'Tissu', 'Polyamide', '', '149 cm · Jaune Moutarde', 'lot', 11.5),
  ('PAM-024', 'Polyamide CGT', 'Tissu', 'Polyamide', '', '149 cm · Rouge Vif', 'lot', 11.5),
  ('PAM-025', 'Polyamide CGT', 'Tissu', 'Polyamide', '', '149 cm · Rose Bébé', 'lot', 11.5),
  ('PAM-009', 'Polyamide CGT', 'Tissu', 'Polyamide', '', '149 cm · Bleu Marine', 'lot', 11.5),
  ('PAM-001', 'Polyamide CGT', 'Tissu', 'Polyamide', '', '149 cm · Noir', 'lot', 11.5),
  ('TRN-005', 'Trench', 'Tissu', 'Trench', '', '210 g/m² · 157 cm · Vert Militaire', 'lot', 8.5),
  ('TRN-027', 'Trench', 'Tissu', 'Trench', '', '210 g/m² · 157 cm · Marron', 'lot', 8.5),
  ('TRN-022', 'Trench', 'Tissu', 'Trench', '', '210 g/m² · 157 cm · Beige', 'lot', 8.5),
  ('TRN-009', 'Trench', 'Tissu', 'Trench', '', '210 g/m² · 160 cm · Bleu Marine', 'lot', 8.5),
  ('TRN-001', 'Trench', 'Tissu', 'Trench', '', '210 g/m² · 157 cm · Noir', 'lot', 8.5),
  ('BIS-016', 'Bi stretch', 'Tissu', 'Bistretch', '', '300 g/m² · 147 cm · Blanc', 'lot', 7.5),
  ('BIS-012', 'Bi stretch', 'Tissu', 'Bistretch', '', '300 g/m² · 147 cm · Bleu Ciel', 'lot', 7.5),
  ('BIS-009', 'Bi stretch', 'Tissu', 'Bistretch', '', '300 g/m² · 147 cm · Bleu Marine', 'lot', 7.5),
  ('BIS-018', 'Bi stretch', 'Tissu', 'Bistretch', '', '300 g/m² · 147 cm · Rouge Bordeaux', 'lot', 7.5),
  ('BIS-001', 'Bi stretch', 'Tissu', 'Bistretch', '', '300 g/m² · 147 cm · Noir', 'lot', 7.5),
  ('PTY', 'Polytery CGT', 'Tissu', 'Polytery', '', '147 cm', 'lot', 7.5),
  ('VIS-C022', 'carreaux viscose tunisietextile', 'Tissu', 'Viscose', '', '150 g/m² · 151 cm · Beige', 'lot', 0),
  ('VIS-C018', 'carreaux viscose tunisietextile', 'Tissu', 'Viscose', '', '150 g/m² · 151 cm · Rose Fuchsia', 'lot', 0),
  ('SGPV-016', 'serge polyviscose tunisietextile', 'Tissu', 'Serge', '', '210 cm · Blanc', 'lot', 8.5),
  ('SGPV-018', 'serge polyviscose tunisietextile', 'Tissu', 'Serge', '', '210 g/m² · Rouge Bordeaux', 'lot', 8.5),
  -- Page 2 (28)
  ('SGPV-024', 'serge polyviscose tunisietextile', 'Tissu', 'Serge', '', '210 g/m² · Rouge Vif', 'lot', 8.5),
  ('SGPV-011', 'serge polyviscose tunisietextile', 'Tissu', 'Serge', '', '210 g/m² · Turquoise', 'lot', 8.5),
  ('SGPV-009', 'serge polyviscose tunisietextile', 'Tissu', 'Serge', '', '210 g/m² · Bleu Marine', 'lot', 8.5),
  ('SGPV-001', 'serge polyviscose tunisietextile', 'Tissu', 'Serge', '', '210 g/m² · Noir', 'lot', 7.5),
  ('SGL-001', 'serge light tunisietextile', 'Tissu', 'Serge light', '', '170 g/m² · 151 cm · Noir', 'lot', 5.5),
  ('SGC-019', 'serge cogitex', 'Tissu', 'Serge', '', '166 cm · Orange', 'lot', 8.8),
  ('SGC-024', 'serge cogitex', 'Tissu', 'Serge', '', '166 cm · Rouge Vif', 'lot', 8.8),
  ('SGC-021', 'serge cogitex', 'Tissu', 'Serge', '', '165 cm · Rose Fuchsia', 'lot', 8.8),
  ('SGC-009', 'serge cogitex', 'Tissu', 'Serge', '', '166 cm · Bleu Marine', 'lot', 8.8),
  ('SGC-027', 'serge cogitex', 'Tissu', 'Serge', '', '166 cm · Marron', 'lot', 0),
  ('SGC-022', 'serge cogitex', 'Tissu', 'Serge', '', '166 cm · Beige', 'lot', 8.8),
  ('SGC-001', 'serge cogitex', 'Tissu', 'Serge', '', '166 cm · Noir', 'lot', 0),
  ('SGAJ-005', 'serge Amenitex anti javel', 'Tissu', 'Serge', 'antijavel', '200 g/m² · 146 cm · Vert Militaire', 'lot', 8),
  ('SGI200-016', 'serge ITS', 'Tissu', 'Serge', '', '200 g/m² · Blanc', 'lot', 0),
  ('SGI170-016', 'serge ITS', 'Tissu', 'Serge', '', '170 g/m² · Blanc', 'lot', 6.5),
  ('SG35-016', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 145 cm · Blanc', 'lot', 0),
  ('SG35-034', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 145 cm · Bleu Dengri', 'lot', 0),
  ('SG35-007', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 144 cm · Vert Gazon', 'lot', 0),
  ('SG35-010', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 145 cm · Bleu roi', 'lot', 0),
  ('SG35-045', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 145 cm · Bleu Vitalait', 'lot', 0),
  ('SG35-018', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 145 cm · Rouge Bordeaux', 'lot', 0),
  ('SG35-009', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 145 cm · Bleu Marine', 'lot', 0),
  ('SG35-044', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 145 cm · Vert Beauté', 'lot', 0),
  ('SG35-024', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 145 cm · Rouge Vif', 'lot', 0),
  ('SG35-001', 'serge ABS', 'Tissu', 'Serge', '35%coton 65%polyester', '210 g/m² · 143 cm · Noir', 'lot', 0),
  ('SG20-016', 'serge ABS', 'Tissu', 'Serge', '20% coton 80% polyester', '200 g/m² · 145 cm · Blanc', 'lot', 0),
  ('SG20-034', 'serge ABS', 'Tissu', 'Serge', '20% coton 80% polyester', '200 g/m² · 145 cm · Bleu Dengri', 'lot', 0),
  ('SG20-007', 'serge ABS', 'Tissu', 'Serge', '20% coton 80% polyester', '200 g/m² · 145 cm · Vert Gazon', 'lot', 0),
  -- Page 3 (30)
  ('SG20-010', 'serge ABS', 'Tissu', 'Serge', '20% coton 80% polyester', '200 g/m² · 145 cm · Bleu roi', 'lot', 0),
  ('SG20-045', 'serge ABS', 'Tissu', 'Serge', '20% coton 80% polyester', '200 g/m² · 145 cm · Bleu Vitalait', 'lot', 0),
  ('SG20-018', 'Serge ABS', 'Tissu', 'Serge', '20% coton 80%polyester', '200 g/m² · 145 cm · Rouge Bordeaux', 'lot', 0),
  ('SG20-009', 'Serge ABS', 'Tissu', 'Serge', '20% coton 80% polyester', '200 g/m² · 145 cm · Bleu Marine', 'lot', 0),
  ('SG20-044', 'serge ABS', 'Tissu', 'Serge', '20% coton 80%polyester', '200 g/m² · 145 cm · Vert Beauté', 'lot', 0),
  ('SG20-024', 'serge rouge vif', 'Tissu', 'Serge', '20% coton 80% polyester', '200 g/m² · 145 cm · Rouge Vif', 'lot', 0),
  ('SG20-001', 'serge noir ABS', 'Tissu', 'Serge', '20% coton 80% polyester', '200 g/m² · 145 cm · Noir', 'lot', 0),
  ('BR-03', 'Bande reflichissante 3CM', 'Mercerie', 'Bande', '', '', 'm', 0),
  ('CMPC-022', 'cot molleton polycoton', 'Tissu', 'Molleton', '', '', 'lot', 25),
  ('MPC-022', 'molleton polycoton', 'Tissu', 'Molleton', '', '', 'lot', 25),
  ('CMST-027', 'cot molleton stonic', 'Tissu', 'Molleton', '', 'Marron', 'lot', 18.5),
  ('CMST-009', 'cot molleton stonic', 'Tissu', 'Molleton', '', 'Bleu Marine', 'lot', 18.5),
  ('CMST-001', 'cot molleton stonic', 'Tissu', 'Molleton', '', 'Noir', 'lot', 18.5),
  ('CMST-006', 'cot molleton stonic', 'Tissu', 'Molleton', '', 'Vert Bouteille', 'lot', 18.5),
  ('MST-027', 'molleton stonic', 'Tissu', 'Molleton', '100% polyester', 'Marron', 'lot', 18.5),
  ('MST-009', 'molleton stonic', 'Tissu', 'Molleton', '100% polyester', 'Bleu Marine', 'lot', 18.5),
  ('MST-001', 'molleton stonic', 'Tissu', 'Molleton', '100% polyester', 'Noir', 'lot', 18.5),
  ('MST-006', 'molleton stonic', 'Tissu', 'Molleton', '100% polyester', 'Vert Bouteille', 'lot', 18.5),
  ('FE20', 'fermuture ettanche 20cm', 'Mercerie', 'Fermeture éclair', '', '', 'boîte', 0),
  ('FE50', 'fermuture ettanche 50CM', 'Mercerie', 'Fermeture éclair', '', '', 'boîte', 0),
  ('BB-MC', 'bouton boutoniere', 'Mercerie', 'Bouton', '', '', 'boîte', 0),
  ('SAC-TR', 'sacs transparents', 'Emballage', 'Sachet', '', '', 'u', 0),
  ('TY-023', 'tissu yoga', 'Tissu', 'Yoga', '', 'greige', 'm', 0),
  ('TY-005', 'tissu yoga', 'Tissu', 'Yoga', '', 'vert militaire', 'm', 0),
  ('TY-031', 'tissu yoga', 'Tissu', 'Yoga', '', 'vert pastel', 'm', 0),
  ('TY-038', 'tissu yoga', 'Tissu', 'Yoga', '', 'saumon', 'm', 0),
  ('TY-029', 'tissu yoga', 'Tissu', 'Yoga', '', 'caramel', 'm', 0),
  ('TY-018', 'tissu yoga', 'Tissu', 'Yoga', '', 'burgundy', 'm', 0),
  ('TY-009', 'tissu yoga', 'Tissu', 'Yoga', '', 'bleu marine', 'm', 0),
  ('TB-009', 'tissu barbie', 'Tissu', 'Barbie', '', 'bleu marine', 'm', 0),
  -- Page 4 (29)
  ('TB-012', 'tissu barbie', 'Tissu', 'Barbie', '', 'bleu ciel', 'm', 0),
  ('TB-025', 'tissu barbie', 'Tissu', 'Barbie', '', 'rose', 'm', 0),
  ('TB-031', 'tissu barbie', 'Tissu', 'Barbie', '', 'vert pastel', 'm', 0),
  ('TB-037', 'tissu barbie', 'Tissu', 'Barbie', '', 'vert medical', 'm', 0),
  ('TB-001', 'tissu barbie', 'Tissu', 'Barbie', '', 'noir', 'm', 0),
  ('TB-018', 'tissu barbie', 'Tissu', 'Barbie', '', 'rouge bordeaux', 'm', 0),
  ('BOB', 'bobine', 'Mercerie', 'Bobine', '', 'boîte de 60', 'boîte', 0),
  ('BOB02-C', 'bobine cordon 2mm', 'Mercerie', 'Bobine', '', '0.2 cm', 'm', 0),
  ('EL05-016', 'elastique 5cm', 'Mercerie', 'Elastique', '', 'Blanc', 'm', 0),
  ('EL04-016', 'elastique 4cm', 'Mercerie', 'Elastique', '', 'Blanc', 'm', 0),
  ('EL03-016', 'elastique 3cm', 'Mercerie', 'Élastique', '', 'Blanc', 'm', 0),
  ('EL02-016', 'elastique 2cm', 'Mercerie', 'Élastique', '', 'Blanc', 'm', 0),
  ('EL01-016', 'elastique 1cm blanc', 'Mercerie', 'Élastique', '', '2500 cm · Blanc', 'm', 0),
  ('EL01', 'elastique 1cm', 'Mercerie', 'Élastique', '', '2500 cm', 'm', 0),
  ('CP120-001', 'Cordon de pantalon 120cm', 'Mercerie', 'Cordon', '', '120 cm · Noir · boîte de 100', 'boîte', 0),
  ('PAS-D', 'passoirs D', 'Mercerie', 'Passoir', '', '', 'u', 0),
  ('PAS-REC', 'passoirs rectangulaires', 'Mercerie', 'Passoir', '', '', 'u', 0),
  ('BP148-001', 'boutons pression 14.8', 'Mercerie', 'Bouton pression', '', '14.8 cm · Noir · boîte de 100', 'boîte', 0),
  ('FM18-001', 'fermeture metale 18 cm', 'Mercerie', 'Fermeture éclair', '', 'Métallique · 18 cm · Noir · boîte de 100', 'boîte', 0),
  ('FI50-009', 'fermeture injectee 50cm', 'Mercerie', 'Fermeture éclair', '', 'Injectée · 50 cm · Bleu Marine · boîte de 50', 'boîte', 0),
  ('FI50-001', 'fermeture injectee 50cm', 'Mercerie', 'Fermeture éclair', '', 'Injectée · 50 cm · Noir · boîte de 46', 'boîte', 0),
  ('FI60-009', 'fermeture injectee 60cm', 'Mercerie', 'Fermeture éclair', '', 'Injectée · 60 cm · Bleu Marine · boîte de 50', 'boîte', 0),
  ('FS20-018', 'fermeture spirale 20cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 20 cm · Rouge Bordeaux · boîte de 20', 'boîte', 0),
  ('FS50-009', 'fermeture spirale 50cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 50 cm · Bleu Marine · boîte de 50', 'boîte', 0),
  ('FS50-001', 'fermeture spirale 50cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 50 cm · Noir · boîte de 50', 'boîte', 0),
  ('FS55-009', 'fermeture spirale 55cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 55 cm · Bleu Marine · boîte de 50', 'boîte', 0),
  ('FS55-001', 'fermeture spirale 55cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 55 cm · Noir · boîte de 100', 'boîte', 0),
  ('FS60-001', 'fermeture spirale 60 cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 60 cm · Noir · boîte de 50', 'boîte', 0),
  ('FS65-009', 'fermeture spirale 65 cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 65 cm · Bleu Marine · boîte de 100', 'boîte', 0),
  ('FS65-001', 'fermeture spirale 65 cm', 'Mercerie', 'Fermeture éclair', '', 'Spirale · 65 cm · Noir · boîte de 100', 'boîte', 0)
on conflict (ref) do update set
  nom = excluded.nom,
  categorie = excluded.categorie,
  type = excluded.type,
  composition = excluded.composition,
  caracteristiques = excluded.caracteristiques,
  unite = excluded.unite,
  cout_unitaire = excluded.cout_unitaire;
