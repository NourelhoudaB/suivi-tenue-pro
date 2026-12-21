-- =====================================================================
-- 047 – États d'expédition détaillés (Prêt / Non prêt / Livrée tout / Quantité)
--       + Rôle R&D (rd@tenuepro.tn) & workflow itératif Nouvelle Collection
--       (Image Manager -> Tentative -> Tracé -> Chaîne R&D -> Validation Manager -> Tête de série)
-- =====================================================================

-- 1. Étendre role_label_fr pour inclure 'rd'
create or replace function role_label_fr(r app_role) returns text
language sql immutable as $$
  select case r
    when 'admin' then 'Administrateur'
    when 'responsable' then 'Responsable'
    when 'ordo' then 'Ordo'
    when 'commercial' then 'Commercial'
    when 'graphiste' then 'Graphiste'
    when 'rd' then 'R&D (Nouvelle Collection)'
    when 'modeliste' then 'Modéliste'
    when 'traceur' then 'Traceur'
    when 'matelassage' then 'Matelassage'
    when 'coupe' then 'Coupe'
    when 'etiquetage' then 'Étiquetage'
    when 'semi_fini' then 'Semi-fini'
    when 'responsable_stock' then 'Responsable Stock'
    when 'responsable_impression' then 'Responsable Impression'
    when 'responsable_picage' then 'Responsable Picage'
    when 'responsable_broderie' then 'Responsable Machine Broderie'
    when 'responsable_rd_express' then 'Responsable R&D / Chaîne Express'
    when 'chef_chaine_1' then 'Chef Chaîne 1'
    when 'chef_chaine_2' then 'Chef Chaîne 2'
    else r::text
  end
$$;

-- 2. Créer le compte R&D par défaut (rd@tenuepro.tn / Tenue2026!)
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  is_sso_user, is_anonymous,
  confirmation_token, recovery_token, email_change,
  email_change_token_new, email_change_token_current, reauthentication_token,
  created_at, updated_at
)
select
  '00000000-0000-0000-0000-000000000000',
  'a0000000-0000-0000-0000-000000000017'::uuid,
  'authenticated',
  'authenticated',
  'rd@tenuepro.tn',
  extensions.crypt('Tenue2026!', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', 'Responsable R&D'),
  false, false, '', '', '', '', '', '', now(), now()
where not exists (
  select 1 from auth.users
  where id = 'a0000000-0000-0000-0000-000000000017'::uuid
     or lower(email) = 'rd@tenuepro.tn'
);

insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(),
  u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  'email',
  u.id::text,
  now(), now(), now()
from auth.users u
where u.id = 'a0000000-0000-0000-0000-000000000017'::uuid
  and not exists (select 1 from auth.identities i where i.user_id = u.id);

insert into public.profiles (id, full_name, role, actif)
values ('a0000000-0000-0000-0000-000000000017'::uuid, 'Responsable R&D', 'rd', true)
on conflict (id) do update set
  full_name = excluded.full_name,
  role = excluded.role,
  actif = true;

insert into public.user_roles (user_id, role)
values ('a0000000-0000-0000-0000-000000000017'::uuid, 'rd')
on conflict do nothing;

-- 3. Colonnes etat_expedition & qte_livree sur commande_lignes (non destructif)
alter table commande_lignes
  add column if not exists etat_expedition text not null default 'non_pret'
    check (etat_expedition in ('non_pret', 'pret', 'livree_tout', 'livree_partiel')),
  add column if not exists qte_livree integer not null default 0
    check (qte_livree >= 0);

update commande_lignes
   set etat_expedition = 'livree_tout',
       qte_livree = quantite
 where expedie = true
   and etat_expedition = 'non_pret';

-- Mettre à jour la vue a_expedier pour exposer type_ligne, etat_expedition, qte_livree et notes commande
create or replace view a_expedier with (security_invoker = true) as
select l.id, l.commande_id, c.reference, cl.nom as client, c.date_livraison,
       m.code as modele_code, m.nom as modele_nom, l.taille, l.couleur, l.quantite,
       coalesce(c.date_livraison < today_tn(), false) as en_retard,
       l.type_ligne, l.etat_expedition, l.qte_livree, c.notes as commande_notes
from commande_lignes l
join commandes c on c.id = l.commande_id
join clients cl on cl.id = c.client_id
join modeles m on m.id = l.modele_id
where not l.expedie;

-- 4. Tables R&D Nouvelle Collection (itérations V1, V2, V3... jusqu'à accord Manager Tête de série)
create table if not exists rd_collections (
  id uuid primary key default gen_random_uuid(),
  titre text not null,
  description text not null default '',
  image_url text not null default '',
  statut text not null default 'a_faire'
    check (statut in ('a_faire', 'en_cours', 'tete_de_serie')),
  current_version integer not null default 0,
  validated_at timestamptz,
  validated_by uuid references auth.users(id) on delete set null,
  validated_by_name text not null default '',
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists rd_collection_versions (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references rd_collections(id) on delete cascade,
  version_num integer not null,
  etape text not null default 'tentative'
    check (etape in ('tentative', 'trace', 'chaine_rd', 'en_attente_validation', 'valide_tete_serie', 'refuse')),
  notes_rd text not null default '',
  photo_echantillon_url text not null default '',
  remarque_manager text not null default '',
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(collection_id, version_num)
);

create index if not exists idx_rd_collections_statut on rd_collections(statut, created_at desc);
create index if not exists idx_rd_versions_collection on rd_collection_versions(collection_id, version_num desc);

alter table rd_collections enable row level security;
alter table rd_collection_versions enable row level security;

drop policy if exists rd_collections_select on rd_collections;
create policy rd_collections_select on rd_collections for select to authenticated
  using (has_any_role(array['rd','responsable','ordo','admin','traceur','responsable_rd_express']::app_role[]));

drop policy if exists rd_collections_insert on rd_collections;
create policy rd_collections_insert on rd_collections for insert to authenticated
  with check (has_any_role(array['responsable','ordo','admin','rd']::app_role[]));

drop policy if exists rd_collections_update on rd_collections;
create policy rd_collections_update on rd_collections for update to authenticated
  using (has_any_role(array['responsable','ordo','admin','rd']::app_role[]))
  with check (has_any_role(array['responsable','ordo','admin','rd']::app_role[]));

drop policy if exists rd_collections_delete on rd_collections;
create policy rd_collections_delete on rd_collections for delete to authenticated
  using (has_any_role(array['responsable','ordo']::app_role[]));

drop policy if exists rd_versions_select on rd_collection_versions;
create policy rd_versions_select on rd_collection_versions for select to authenticated
  using (has_any_role(array['rd','responsable','ordo','admin','traceur','responsable_rd_express']::app_role[]));

drop policy if exists rd_versions_write on rd_collection_versions;
create policy rd_versions_write on rd_collection_versions for all to authenticated
  using (has_any_role(array['rd','responsable','ordo','admin']::app_role[]))
  with check (has_any_role(array['rd','responsable','ordo','admin']::app_role[]));

grant select, insert, update, delete on rd_collections to authenticated;
grant select, insert, update, delete on rd_collection_versions to authenticated;

do $$
begin
  alter publication supabase_realtime add table rd_collections;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table rd_collection_versions;
exception when duplicate_object then null;
end $$;

-- RPC de notification pour le cycle R&D Nouvelle Collection
create or replace function notifier_rd_collection(
  p_action text,
  p_titre text,
  p_message text default ''
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise';
  end if;

  if p_action = 'nouvelle_collection' then
    perform notifier_roles(
      array['rd','responsable_rd_express']::app_role[],
      'etape',
      '✨ Nouvelle collection R&D : ' || coalesce(p_titre, ''),
      coalesce(p_message, 'Nouvelle demande de création de collection par le Manager'),
      '/rd-collections'
    );
  elsif p_action = 'vers_trace' then
    perform notifier_roles(
      array['traceur']::app_role[],
      'etape',
      '📐 Tracé R&D demandé : ' || coalesce(p_titre, ''),
      coalesce(p_message, 'Tentative R&D passée en création de tracé'),
      '/rd-collections'
    );
  elsif p_action = 'demande_validation' then
    perform notifier_roles(
      array['responsable','ordo','admin']::app_role[],
      'etape',
      '🧪 Échantillon R&D prêt à valider : ' || coalesce(p_titre, ''),
      coalesce(p_message, 'Validation Manager requise pour accord tête de série'),
      '/rd-collections'
    );
  elsif p_action = 'valide_tete_serie' then
    perform notifier_roles(
      array['rd','responsable_rd_express']::app_role[],
      'etape',
      '✔ Accord Manager → Tête de série : ' || coalesce(p_titre, ''),
      coalesce(p_message, 'Échantillon validé par le Manager'),
      '/rd-collections'
    );
  elsif p_action = 'refuse' then
    perform notifier_roles(
      array['rd','responsable_rd_express']::app_role[],
      'blocage',
      '🔁 Échantillon R&D à reprendre : ' || coalesce(p_titre, ''),
      coalesce(p_message, 'Le Manager demande une nouvelle version'),
      '/rd-collections'
    );
  end if;
end $$;

revoke all on function notifier_rd_collection(text, text, text) from public, anon;
grant execute on function notifier_rd_collection(text, text, text) to authenticated;
