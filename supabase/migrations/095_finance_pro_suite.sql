-- ============================================================
-- 095 : Suite Finance complète (100% additive, zéro perte de données)
-- 1. Répertoire Fournisseurs (public.fournisseurs)
-- 2. Journal d'audit financier (public.finance_audit_log)
-- 3. Pièces jointes Devis/Factures/BL (public.demande_achat_pieces + bucket finance-docs)
-- 4. Colonnes optionnelles sur demandes_achat : date_echeance, fournisseur_id
-- ============================================================

-- 1. Répertoire Fournisseurs
create table if not exists public.fournisseurs (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  telephone text not null default '',
  email text not null default '',
  matricule_fiscal text not null default '',
  delai_livraison_jours int,
  conditions_paiement text not null default 'Comptant',
  notes text not null default '',
  actif boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_fournisseurs_nom on public.fournisseurs (lower(nom));

alter table public.fournisseurs enable row level security;

drop policy if exists fournisseurs_select on public.fournisseurs;
create policy fournisseurs_select on public.fournisseurs
  for select to authenticated
  using (public.has_any_role(array['admin'::app_role, 'responsable'::app_role, 'finance'::app_role, 'ordo'::app_role]));

drop policy if exists fournisseurs_write on public.fournisseurs;
create policy fournisseurs_write on public.fournisseurs
  for all to authenticated
  using (public.has_any_role(array['admin'::app_role, 'finance'::app_role]))
  with check (public.has_any_role(array['admin'::app_role, 'finance'::app_role]));

-- 2. Colonnes optionnelles sur demandes_achat
alter table public.demandes_achat
  add column if not exists date_echeance date,
  add column if not exists fournisseur_id uuid references public.fournisseurs(id) on delete set null;

create index if not exists idx_demandes_achat_echeance on public.demandes_achat (date_echeance) where date_echeance is not null;

-- 3. Journal d'audit financier (append-only)
create table if not exists public.finance_audit_log (
  id uuid primary key default gen_random_uuid(),
  demande_id uuid references public.demandes_achat(id) on delete set null,
  bon_commande_ref text not null default '',
  action text not null,
  details text not null default '',
  ancienne_valeur text not null default '',
  nouvelle_valeur text not null default '',
  auteur_id uuid references public.profiles(id) on delete set null,
  auteur_nom text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_finance_audit_created on public.finance_audit_log (created_at desc);
create index if not exists idx_finance_audit_demande on public.finance_audit_log (demande_id);

alter table public.finance_audit_log enable row level security;

drop policy if exists finance_audit_select on public.finance_audit_log;
create policy finance_audit_select on public.finance_audit_log
  for select to authenticated
  using (public.has_any_role(array['admin'::app_role, 'responsable'::app_role, 'finance'::app_role]));

drop policy if exists finance_audit_insert on public.finance_audit_log;
create policy finance_audit_insert on public.finance_audit_log
  for insert to authenticated
  with check (public.has_any_role(array['admin'::app_role, 'responsable'::app_role, 'finance'::app_role, 'ordo'::app_role]));

-- 4. Pièces jointes (Devis / Factures / BL)
create table if not exists public.demande_achat_pieces (
  id uuid primary key default gen_random_uuid(),
  demande_id uuid references public.demandes_achat(id) on delete cascade,
  bon_commande_ref text not null default '',
  type_piece text not null default 'devis' check (type_piece in ('devis', 'facture', 'bl', 'autre')),
  nom_fichier text not null,
  url text not null,
  uploaded_by uuid references public.profiles(id) on delete set null,
  uploaded_by_nom text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_demande_achat_pieces_demande on public.demande_achat_pieces (demande_id);
create index if not exists idx_demande_achat_pieces_bc on public.demande_achat_pieces (bon_commande_ref) where bon_commande_ref <> '';

alter table public.demande_achat_pieces enable row level security;

drop policy if exists demande_achat_pieces_select on public.demande_achat_pieces;
create policy demande_achat_pieces_select on public.demande_achat_pieces
  for select to authenticated
  using (public.has_any_role(array['admin'::app_role, 'responsable'::app_role, 'finance'::app_role, 'ordo'::app_role]));

drop policy if exists demande_achat_pieces_insert on public.demande_achat_pieces;
create policy demande_achat_pieces_insert on public.demande_achat_pieces
  for insert to authenticated
  with check (public.has_any_role(array['admin'::app_role, 'responsable'::app_role, 'finance'::app_role, 'ordo'::app_role]));

-- 5. Bucket Storage finance-docs (jamais d'écrasement ni de suppression)
insert into storage.buckets (id, name, public)
values ('finance-docs', 'finance-docs', true)
on conflict (id) do nothing;

drop policy if exists finance_docs_read on storage.objects;
create policy finance_docs_read on storage.objects
  for select to authenticated
  using (bucket_id = 'finance-docs');

drop policy if exists finance_docs_insert on storage.objects;
create policy finance_docs_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'finance-docs'
    and public.has_any_role(array['admin'::app_role, 'responsable'::app_role, 'finance'::app_role, 'ordo'::app_role])
  );
