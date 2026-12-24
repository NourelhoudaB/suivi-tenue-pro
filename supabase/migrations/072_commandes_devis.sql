-- =====================================================================
-- 072 – Devis Commercial par commande (SOCIETE TENUE PRO SK)
--   - 1 devis persisté et éditable par commande (commandes_devis)
--   - Colonnes exactes : Produits, Qté, PU HT, Total HT, PU HT remisé,
--     Total remisé HT, Fodec 1%, TVA 19%, Droit de timbre, Livraison, TTC
--   - RLS : Commercial / Ordo / Responsable (création & édition),
--     Admin & Graphiste (lecture seule)
-- =====================================================================

create table if not exists public.commandes_devis (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null unique references public.commandes(id) on delete cascade,
  numero text not null default '',
  date_devis date not null default public.today_tn(),
  client_nom text not null default '',
  client_info text not null default '',
  lignes jsonb not null default '[]'::jsonb,
  fodec_pct numeric(6,3) not null default 1.000 check (fodec_pct >= 0),
  tva_pct numeric(6,3) not null default 19.000 check (tva_pct >= 0),
  droit_timbre numeric(12,3) not null default 1.000 check (droit_timbre >= 0),
  livraison numeric(12,3) not null default 0.000 check (livraison >= 0),
  total_ht numeric(14,3) not null default 0.000,
  total_ht_remise numeric(14,3) not null default 0.000,
  montant_fodec numeric(14,3) not null default 0.000,
  montant_tva numeric(14,3) not null default 0.000,
  total_ttc numeric(14,3) not null default 1.000,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_commandes_devis_commande
  on public.commandes_devis (commande_id);

alter table public.commandes_devis enable row level security;

drop policy if exists commandes_devis_select on public.commandes_devis;
create policy commandes_devis_select on public.commandes_devis
  for select to authenticated
  using (
    public.has_any_role(array['commercial', 'graphiste', 'ordo', 'responsable', 'admin']::app_role[])
  );

drop policy if exists commandes_devis_insert on public.commandes_devis;
create policy commandes_devis_insert on public.commandes_devis
  for insert to authenticated
  with check (
    public.has_any_role(array['commercial', 'ordo', 'responsable']::app_role[])
  );

drop policy if exists commandes_devis_update on public.commandes_devis;
create policy commandes_devis_update on public.commandes_devis
  for update to authenticated
  using (
    public.has_any_role(array['commercial', 'ordo', 'responsable']::app_role[])
  )
  with check (
    public.has_any_role(array['commercial', 'ordo', 'responsable']::app_role[])
  );

grant select, insert, update on public.commandes_devis to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'commandes_devis'
    ) then
      alter publication supabase_realtime add table public.commandes_devis;
    end if;
  end if;
end $$;
