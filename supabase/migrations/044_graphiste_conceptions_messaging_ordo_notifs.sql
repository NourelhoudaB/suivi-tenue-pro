-- =====================================================================
-- 044 – Compte & rôle Graphiste, table conceptions_logo (20+ logos/cmd),
--       Messagerie interne pour tous les comptes, et notifications
--       automatiques aux ouvriers lors de modification/suppression par Ordo
-- =====================================================================

-- 1. Étendre role_label_fr pour inclure 'graphiste'
create or replace function role_label_fr(r app_role) returns text
language sql immutable as $$
  select case r
    when 'admin' then 'Administrateur'
    when 'responsable' then 'Responsable'
    when 'ordo' then 'Ordo'
    when 'commercial' then 'Commercial'
    when 'graphiste' then 'Graphiste'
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

-- 2. Créer le compte Graphiste par défaut (mot de passe : Tenue2026!)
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
  'a0000000-0000-0000-0000-000000000016'::uuid,
  'authenticated',
  'authenticated',
  'graphiste@tenuepro.tn',
  extensions.crypt('Tenue2026!', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', 'Graphiste'),
  false, false, '', '', '', '', '', '', now(), now()
where not exists (
  select 1 from auth.users
  where id = 'a0000000-0000-0000-0000-000000000016'::uuid
     or lower(email) = 'graphiste@tenuepro.tn'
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
where u.id = 'a0000000-0000-0000-0000-000000000016'::uuid
  and not exists (select 1 from auth.identities i where i.user_id = u.id);

insert into public.profiles (id, full_name, role, actif)
values ('a0000000-0000-0000-0000-000000000016'::uuid, 'Graphiste', 'graphiste', true)
on conflict (id) do update set
  full_name = excluded.full_name,
  role = excluded.role,
  actif = true;

insert into public.user_roles (user_id, role)
values ('a0000000-0000-0000-0000-000000000016'::uuid, 'graphiste')
on conflict do nothing;

-- 3. Autoriser le Graphiste à créer des commandes et lignes (comme Commercial) et consulter les tâches liées
drop policy if exists commandes_ecriture on commandes;
create policy commandes_ecriture on commandes for insert to authenticated
  with check (has_any_role(array['commercial','graphiste']::app_role[]));

drop policy if exists lignes_ecriture on commande_lignes;
create policy lignes_ecriture on commande_lignes for insert to authenticated
  with check (has_any_role(array['commercial','graphiste']::app_role[]));

drop policy if exists clients_graphiste_insert on clients;
create policy clients_graphiste_insert on clients for insert to authenticated
  with check (has_role('graphiste'));

drop policy if exists modeles_graphiste_insert on modeles;
create policy modeles_graphiste_insert on modeles for insert to authenticated
  with check (has_role('graphiste'));

drop policy if exists taches_jour_graphiste_select on taches_jour;
create policy taches_jour_graphiste_select on taches_jour for select to authenticated
  using (has_role('graphiste'));

drop policy if exists tache_details_graphiste_select on tache_details;
create policy tache_details_graphiste_select on tache_details for select to authenticated
  using (has_role('graphiste'));

drop policy if exists task_images_graphiste_insert on task_images;
create policy task_images_graphiste_insert on task_images for insert to authenticated
  with check (has_role('graphiste'));

-- 4. Augmenter la taille max du bucket task-images à 50 Mo (fichiers .ai, .pdf, .svg, .psd, .png, .jpg)
update storage.buckets
   set allowed_mime_types = null,
       file_size_limit = 52428800
 where id = 'task-images';

-- 5. Table conceptions_logo : conceptions envoyées par l'équipe Graphiste
--    (supporte 20+ conceptions par commande, routées vers Broderie+Picage et/ou Impression DTF)
create table if not exists conceptions_logo (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references commandes(id) on delete cascade,
  titre text not null default '',
  emplacement text not null default '',
  notes text not null default '',
  destination text not null check (destination in ('broderie', 'impression', 'tous')),
  file_url text not null,
  file_name text not null,
  file_ext text not null default '',
  mime_type text not null default '',
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_by_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_conceptions_logo_commande on conceptions_logo(commande_id, created_at desc);
create index if not exists idx_conceptions_logo_dest on conceptions_logo(destination, created_at desc);

alter table conceptions_logo enable row level security;

drop policy if exists conceptions_logo_select on conceptions_logo;
create policy conceptions_logo_select on conceptions_logo for select to authenticated
  using (true);

drop policy if exists conceptions_logo_write on conceptions_logo;
create policy conceptions_logo_write on conceptions_logo for insert to authenticated
  with check (has_any_role(array['graphiste','ordo','responsable']::app_role[]));

drop policy if exists conceptions_logo_update on conceptions_logo;
create policy conceptions_logo_update on conceptions_logo for update to authenticated
  using (has_any_role(array['graphiste','ordo','responsable']::app_role[]))
  with check (has_any_role(array['graphiste','ordo','responsable']::app_role[]));

drop policy if exists conceptions_logo_delete on conceptions_logo;
create policy conceptions_logo_delete on conceptions_logo for delete to authenticated
  using (has_any_role(array['graphiste','ordo','responsable']::app_role[]));

grant select, insert, update, delete on conceptions_logo to authenticated;

do $$
begin
  alter publication supabase_realtime add table conceptions_logo;
exception when duplicate_object then null;
end $$;

-- RPC pour notifier en une fois Broderie+Picage et/ou Impression après un envoi de 1..N logos
create or replace function notifier_conceptions_logo(
  p_commande_id uuid,
  p_destination text,
  p_count int default 1
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ref text;
  v_client text;
  v_sender text;
  v_msg text;
begin
  if auth.uid() is null or not has_any_role(array['graphiste','ordo','responsable']::app_role[]) then
    raise exception 'Permission refusée';
  end if;

  select c.reference, cl.nom into v_ref, v_client
  from commandes c left join clients cl on cl.id = c.client_id
  where c.id = p_commande_id;

  select full_name into v_sender from profiles where id = auth.uid();

  v_msg := coalesce(p_count, 1)::text || ' conception(s) logo ajoutée(s) par '
    || coalesce(v_sender, 'Graphiste')
    || case when v_client is not null then ' · Client : ' || v_client else '' end;

  if p_destination in ('broderie', 'tous') then
    perform notifier_roles(
      array['responsable_broderie']::app_role[],
      'etape',
      '🎨 Conception logo reçue (Broderie) · ' || coalesce(v_ref, 'Commande'),
      v_msg,
      '/etape/broderie'
    );
    perform notifier_roles(
      array['responsable_picage']::app_role[],
      'etape',
      '🎨 Conception logo reçue (Picage) · ' || coalesce(v_ref, 'Commande'),
      v_msg,
      '/etape/picage'
    );
  end if;

  if p_destination in ('impression', 'tous') then
    perform notifier_roles(
      array['responsable_impression']::app_role[],
      'etape',
      '🎨 Conception logo reçue (Impression DTF) · ' || coalesce(v_ref, 'Commande'),
      v_msg,
      '/etape/impression'
    );
  end if;
end $$;

revoke all on function notifier_conceptions_logo(uuid, text, int) from public, anon;
grant execute on function notifier_conceptions_logo(uuid, text, int) to authenticated;

-- 6. Messagerie interne ouverte à TOUS les comptes actifs
create or replace function envoyer_message_interne(
  p_target_role text,
  p_message text
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_sender_name text;
  v_sender_role text;
  v_msg text := trim(coalesce(p_message, ''));
  v_uid uuid;
  v_count int := 0;
  v_target app_role;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise';
  end if;
  if not exists (select 1 from profiles where id = auth.uid() and actif = true) then
    raise exception 'Compte inactif';
  end if;
  if v_msg = '' then
    raise exception 'Saisissez un message';
  end if;

  select full_name, role_label_fr(role) into v_sender_name, v_sender_role
  from profiles where id = auth.uid();

  if p_target_role = 'all' then
    for v_uid in select id from profiles where actif = true and id <> auth.uid() loop
      perform notifier(
        v_uid,
        'message',
        '💬 Message interne · ' || coalesce(v_sender_role, 'Équipe') || ' (' || coalesce(v_sender_name, '') || ')',
        v_msg,
        '/alertes'
      );
      v_count := v_count + 1;
    end loop;
    return v_count;
  end if;

  v_target := p_target_role::app_role;
  for v_uid in
    select distinct p.id
    from profiles p
    left join user_roles ur on ur.user_id = p.id
    where p.actif = true
      and p.id <> auth.uid()
      and (p.role = v_target or ur.role = v_target)
  loop
    perform notifier(
      v_uid,
      'message',
      '💬 Message interne · ' || coalesce(v_sender_role, 'Équipe') || ' (' || coalesce(v_sender_name, '') || ')',
      v_msg,
      '/alertes'
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

revoke all on function envoyer_message_interne(text, text) from public, anon;
grant execute on function envoyer_message_interne(text, text) to authenticated;

-- 7. Notifications automatiques aux ouvriers lorsqu'Ordo / Responsable modifie ou supprime une tâche
create or replace function trg_taches_jour_ordo_change_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_actor_name text;
  v_actor_role text;
  v_msg text;
begin
  -- Uniquement lorsque l'action est effectuée par Ordo ou Responsable
  if auth.uid() is null or not has_any_role(array['ordo','responsable']::app_role[]) then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  select full_name, role_label_fr(role) into v_actor_name, v_actor_role
  from profiles where id = auth.uid();

  if tg_op = 'DELETE' then
    v_msg := 'Tâche supprimée par ' || coalesce(v_actor_role, 'Ordo')
      || case when v_actor_name is not null then ' (' || v_actor_name || ')' else '' end
      || ' · Plan du ' || to_char(old.date, 'DD/MM/YYYY');

    if old.assigne_a is not null and old.assigne_a <> auth.uid() then
      perform notifier(old.assigne_a, 'assignation', '🗑 Tâche supprimée : ' || old.titre, v_msg, '/ma-journee');
    else
      perform notifier_roles(array[old.role_cible], 'assignation', '🗑 Tâche supprimée : ' || old.titre, v_msg, '/ma-journee');
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    -- Ne notifier que si des champs significatifs de la tâche ont changé (pas juste ordre_affichage)
    if (
      new.titre is distinct from old.titre
      or new.modele is distinct from old.modele
      or new.instructions is distinct from old.instructions
      or new.date is distinct from old.date
      or new.priorite is distinct from old.priorite
      or new.role_cible is distinct from old.role_cible
      or new.assigne_a is distinct from old.assigne_a
      or new.echeance is distinct from old.echeance
    ) then
      v_msg := 'Tâche modifiée par ' || coalesce(v_actor_role, 'Ordo')
        || case when v_actor_name is not null then ' (' || v_actor_name || ')' else '' end
        || ' · Plan du ' || to_char(new.date, 'DD/MM/YYYY');

      if new.assigne_a is not null and new.assigne_a <> auth.uid() then
        perform notifier(new.assigne_a, 'assignation', '✏️ Tâche modifiée : ' || new.titre, v_msg, '/ma-journee');
      else
        perform notifier_roles(array[new.role_cible], 'assignation', '✏️ Tâche modifiée : ' || new.titre, v_msg, '/ma-journee');
      end if;

      -- Si réassignée depuis un autre ouvrier, prévenir aussi l'ancien ouvrier
      if old.assigne_a is not null and old.assigne_a is distinct from new.assigne_a and old.assigne_a <> auth.uid() then
        perform notifier(old.assigne_a, 'assignation', '🔄 Tâche réassignée : ' || old.titre, v_msg, '/ma-journee');
      end if;
    end if;
    return new;
  end if;

  return new;
end $$;

drop trigger if exists trg_taches_jour_ordo_update_notify on taches_jour;
create trigger trg_taches_jour_ordo_update_notify
  after update on taches_jour
  for each row execute function trg_taches_jour_ordo_change_notify();

drop trigger if exists trg_taches_jour_ordo_delete_notify on taches_jour;
create trigger trg_taches_jour_ordo_delete_notify
  before delete on taches_jour
  for each row execute function trg_taches_jour_ordo_change_notify();
