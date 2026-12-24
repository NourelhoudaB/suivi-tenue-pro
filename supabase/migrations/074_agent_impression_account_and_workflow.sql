-- =====================================================================
-- 074 – Compte Agent Impression + RLS + Alertes automatiques Stock
--       Compte : agent-impression@tenuepro.tn / Tenue2026!
-- =====================================================================

-- 1. Créer le compte Agent Impression (idempotent)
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
  'a0000000-0000-0000-0000-000000000025'::uuid,
  'authenticated',
  'authenticated',
  'agent-impression@tenuepro.tn',
  extensions.crypt('Tenue2026!', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', 'Agent Impression'),
  false,
  false,
  '', '', '', '', '', '',
  now(),
  now()
where not exists (
  select 1 from auth.users
  where id = 'a0000000-0000-0000-0000-000000000025'::uuid
     or lower(email) = 'agent-impression@tenuepro.tn'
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
where lower(u.email) = 'agent-impression@tenuepro.tn'
  and not exists (select 1 from auth.identities i where i.user_id = u.id);

insert into public.profiles (id, full_name, role, actif, must_change_password)
select u.id, 'Agent Impression', 'agent_impression'::app_role, true, false
from auth.users u
where lower(u.email) = 'agent-impression@tenuepro.tn'
on conflict (id) do update set
  full_name = excluded.full_name,
  role = 'agent_impression'::app_role,
  actif = true,
  must_change_password = false;

insert into public.user_roles (user_id, role)
select u.id, 'agent_impression'::app_role
from auth.users u
where lower(u.email) = 'agent-impression@tenuepro.tn'
on conflict do nothing;

-- 2. Mettre à jour role_label_fr pour inclure agent_impression
create or replace function public.role_label_fr(r public.app_role)
returns text
language sql
immutable
set search_path = public
as $$
  select case r::text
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
    when 'magasin' then 'Magasin'
    when 'responsable_stock' then 'Responsable Stock'
    when 'responsable_impression' then 'Responsable Impression'
    when 'agent_impression' then 'Agent Impression'
    when 'responsable_picage' then 'Responsable Picage'
    when 'responsable_broderie' then 'Responsable Machine Broderie'
    when 'responsable_rd_express' then 'Responsable R&D / Chaîne Express'
    when 'chef_chaine_1' then 'Chef Chaîne 1'
    when 'chef_chaine_2' then 'Chef Chaîne 2'
    else r::text
  end;
$$;

-- 3. RLS : Responsable Impression peut envoyer une tâche vers Agent Impression (et lire ses tâches)
drop policy if exists taches_jour_resp_impression_to_agent_select on public.taches_jour;
create policy taches_jour_resp_impression_to_agent_select on public.taches_jour
  for select to authenticated
  using (
    public.has_role('responsable_impression'::app_role)
    and role_cible = 'agent_impression'::app_role
  );

drop policy if exists taches_jour_resp_impression_to_agent_insert on public.taches_jour;
create policy taches_jour_resp_impression_to_agent_insert on public.taches_jour
  for insert to authenticated
  with check (
    public.has_role('responsable_impression'::app_role)
    and role_cible = 'agent_impression'::app_role
  );

drop policy if exists tache_details_resp_impression_to_agent_insert on public.tache_details;
create policy tache_details_resp_impression_to_agent_insert on public.tache_details
  for insert to authenticated
  with check (
    public.has_role('responsable_impression'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = 'agent_impression'::app_role
    )
  );

drop policy if exists tache_details_resp_impression_to_agent_select on public.tache_details;
create policy tache_details_resp_impression_to_agent_select on public.tache_details
  for select to authenticated
  using (
    public.has_role('responsable_impression'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = 'agent_impression'::app_role
    )
  );

-- 4. Trigger notifications automatiques :
--    - Envoi vers Agent Impression -> alerte Agent Impression
--    - Fin par Agent Impression -> alerte Responsable Stock (pour préparer) + Ordo / Responsable
create or replace function public.trg_agent_impression_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cmd record;
  v_ref text;
  v_client text;
  v_qte int;
begin
  if new.role_cible <> 'agent_impression'::app_role then
    return new;
  end if;

  if new.commande_id is not null then
    select c.reference, cl.nom as client_nom
      into v_cmd
    from public.commandes c
    left join public.clients cl on cl.id = c.client_id
    where c.id = new.commande_id;
  end if;

  v_ref := coalesce(v_cmd.reference, new.titre, 'Commande');
  v_client := coalesce(v_cmd.client_nom, '');

  if tg_op = 'INSERT' then
    perform public.notifier_roles(
      array['agent_impression']::app_role[],
      'impression',
      '🖨 Nouvelle commande à imprimer · ' || v_ref,
      coalesce(nullif(v_client, '') || ' — ', '') || coalesce(new.titre, new.modele, 'Impression'),
      '/etape/agent-impression'
    );
  elsif tg_op = 'UPDATE' and old.statut <> 'termine' and new.statut = 'termine' then
    select coalesce(quantite_prevue, 0) into v_qte
    from public.tache_details
    where tache_id = new.id;

    perform public.notifier_roles(
      array['responsable_stock', 'ordo', 'responsable']::app_role[],
      'impression_terminee',
      '🖨 Impression terminée — À préparer : ' || v_ref,
      coalesce(nullif(v_client, '') || ' · ', '')
        || coalesce(new.titre, new.modele, 'Article')
        || case when coalesce(v_qte, 0) > 0 then ' (' || v_qte || ' pcs)' else '' end
        || ' — Impression finie par Agent Impression, prête à préparer au stock.',
      '/suivi-commandes'
    );

    perform public.record_last_update(
      new.commande_id,
      new.id,
      'Agent Impression : impression terminée → Responsable Stock alerté pour préparation'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_agent_impression_after on public.taches_jour;
create trigger trg_agent_impression_after
  after insert or update on public.taches_jour
  for each row execute function public.trg_agent_impression_notify();

revoke all on function public.trg_agent_impression_notify() from public, anon, authenticated;
