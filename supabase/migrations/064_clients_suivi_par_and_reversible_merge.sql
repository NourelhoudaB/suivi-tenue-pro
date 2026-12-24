-- =====================================================================
-- 064 – Champ "Suivi par" & "Urgent" sur commandes, contact partagé sur clients,
--       et système de fusion / nettoyage clients 100 % annulable.
-- =====================================================================

-- 1. Colonnes dédiées sur commandes et clients
alter table public.commandes
  add column if not exists suivi_par text not null default '',
  add column if not exists est_urgent boolean not null default false;

alter table public.clients
  add column if not exists contact_partage_note text not null default '';

-- 2. Table d'historique des fusions / nettoyages clients (pour annulation complète)
create table if not exists public.client_fusions_historique (
  id uuid primary key default gen_random_uuid(),
  type_operation text not null check (type_operation in ('fusion', 'nettoyage')),
  source_client_id uuid not null,
  source_client_nom text not null,
  source_client_telephone text,
  target_client_id uuid not null references public.clients(id) on delete cascade,
  target_client_nom_avant text not null,
  target_client_nom_apres text not null,
  commandes_deplacees jsonb not null default '[]'::jsonb,
  commandes_modifiees jsonb not null default '[]'::jsonb,
  statut text not null default 'active' check (statut in ('active', 'annulee')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  annulee_by uuid references public.profiles(id) on delete set null,
  annulee_at timestamptz
);

alter table public.client_fusions_historique enable row level security;

drop policy if exists client_fusions_historique_select on public.client_fusions_historique;
create policy client_fusions_historique_select on public.client_fusions_historique
  for select to authenticated
  using (public.has_any_role(array['admin', 'responsable', 'ordo', 'commercial', 'graphiste']::app_role[]));

grant select on public.client_fusions_historique to authenticated;

-- 3. RPC : Fusionner deux fiches clients (sans jamais fusionner les commandes) de façon annulable
create or replace function public.fusionner_clients_reversible(
  p_source_client_id uuid,
  p_target_client_id uuid
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_src record;
  v_tgt record;
  v_cmd_ids jsonb;
  v_fusion_id uuid;
begin
  if auth.uid() is not null and not public.has_any_role(array['admin', 'responsable', 'ordo']::app_role[]) then
    raise exception 'Action réservée à Admin / Responsable / Ordo';
  end if;
  if p_source_client_id = p_target_client_id then
    raise exception 'Les deux clients doivent être différents';
  end if;

  select * into v_src from public.clients where id = p_source_client_id for update;
  select * into v_tgt from public.clients where id = p_target_client_id for update;
  if v_src.id is null or v_tgt.id is null then
    raise exception 'Fiche client introuvable';
  end if;

  select coalesce(jsonb_agg(id), '[]'::jsonb)
    into v_cmd_ids
    from public.commandes
   where client_id = p_source_client_id;

  -- Rattacher les commandes du client source vers le client conservé (les commandes restent séparées)
  update public.commandes
     set client_id = p_target_client_id
   where client_id = p_source_client_id;

  -- Conserver le téléphone si le client cible n'en avait pas
  if coalesce(trim(v_tgt.telephone), '') = '' and coalesce(trim(v_src.telephone), '') <> '' then
    update public.clients set telephone = v_src.telephone where id = p_target_client_id;
  end if;

  -- Enregistrer l'opération pour annulation éventuelle
  insert into public.client_fusions_historique (
    type_operation, source_client_id, source_client_nom, source_client_telephone,
    target_client_id, target_client_nom_avant, target_client_nom_apres,
    commandes_deplacees, created_by
  ) values (
    'fusion', v_src.id, v_src.nom, v_src.telephone,
    v_tgt.id, v_tgt.nom, v_tgt.nom,
    v_cmd_ids, auth.uid()
  ) returning id into v_fusion_id;

  -- Supprimer l'ancienne fiche en double (sauvegardée dans client_fusions_historique)
  delete from public.clients where id = p_source_client_id;

  return v_fusion_id;
end;
$$;

-- 4. RPC : Nettoyer un nom client annoté et déplacer suivi_par / est_urgent sur ses commandes (annulable)
create or replace function public.nettoyer_client_reversible(
  p_client_id uuid,
  p_nouveau_nom text,
  p_suivi_par text default null,
  p_est_urgent boolean default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cl record;
  v_mods jsonb;
  v_fusion_id uuid;
begin
  if auth.uid() is not null and not public.has_any_role(array['admin', 'responsable', 'ordo']::app_role[]) then
    raise exception 'Action réservée à Admin / Responsable / Ordo';
  end if;

  select * into v_cl from public.clients where id = p_client_id for update;
  if v_cl.id is null then
    raise exception 'Fiche client introuvable';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'commande_id', id,
    'ancien_suivi_par', suivi_par,
    'ancien_est_urgent', est_urgent
  )), '[]'::jsonb)
    into v_mods
    from public.commandes
   where client_id = p_client_id;

  update public.clients
     set nom = trim(p_nouveau_nom)
   where id = p_client_id;

  if p_suivi_par is not null then
    update public.commandes
       set suivi_par = trim(p_suivi_par)
     where client_id = p_client_id;
  end if;

  if p_est_urgent is not null then
    update public.commandes
       set est_urgent = p_est_urgent
     where client_id = p_client_id;
  end if;

  insert into public.client_fusions_historique (
    type_operation, source_client_id, source_client_nom, source_client_telephone,
    target_client_id, target_client_nom_avant, target_client_nom_apres,
    commandes_modifiees, created_by
  ) values (
    'nettoyage', v_cl.id, v_cl.nom, v_cl.telephone,
    v_cl.id, v_cl.nom, trim(p_nouveau_nom),
    v_mods, auth.uid()
  ) returning id into v_fusion_id;

  return v_fusion_id;
end;
$$;

-- 5. RPC : Annuler une fusion ou un nettoyage client (restauration intégrale)
create or replace function public.annuler_fusion_client(
  p_fusion_id uuid
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_h record;
  v_cmd_id uuid;
  v_mod jsonb;
begin
  if auth.uid() is not null and not public.has_any_role(array['admin', 'responsable', 'ordo']::app_role[]) then
    raise exception 'Action réservée à Admin / Responsable / Ordo';
  end if;

  select * into v_h from public.client_fusions_historique where id = p_fusion_id for update;
  if v_h.id is null then
    raise exception 'Opération introuvable';
  end if;
  if v_h.statut <> 'active' then
    raise exception 'Cette opération a déjà été annulée';
  end if;

  if v_h.type_operation = 'fusion' then
    -- Recréer la fiche client d'origine avec le même UUID
    insert into public.clients (id, nom, telephone)
    values (v_h.source_client_id, v_h.source_client_nom, v_h.source_client_telephone)
    on conflict (id) do update set nom = excluded.nom, telephone = excluded.telephone;

    -- Rattacher les commandes déplacées à leur fiche d'origine
    for v_cmd_id in select (value #>> '{}')::uuid from jsonb_array_elements(v_h.commandes_deplacees)
    loop
      update public.commandes set client_id = v_h.source_client_id where id = v_cmd_id;
    end loop;
  elsif v_h.type_operation = 'nettoyage' then
    update public.clients
       set nom = v_h.target_client_nom_avant
     where id = v_h.target_client_id;

    for v_mod in select value from jsonb_array_elements(v_h.commandes_modifiees)
    loop
      update public.commandes
         set suivi_par = coalesce(v_mod->>'ancien_suivi_par', ''),
             est_urgent = coalesce((v_mod->>'ancien_est_urgent')::boolean, false)
       where id = (v_mod->>'commande_id')::uuid;
    end loop;
  end if;

  update public.client_fusions_historique
     set statut = 'annulee',
         annulee_by = auth.uid(),
         annulee_at = now()
   where id = p_fusion_id;

  return true;
end;
$$;

revoke all on function public.fusionner_clients_reversible(uuid, uuid) from public, anon;
revoke all on function public.nettoyer_client_reversible(uuid, text, text, boolean) from public, anon;
revoke all on function public.annuler_fusion_client(uuid) from public, anon;
grant execute on function public.fusionner_clients_reversible(uuid, uuid) to authenticated;
grant execute on function public.nettoyer_client_reversible(uuid, text, text, boolean) to authenticated;
grant execute on function public.annuler_fusion_client(uuid) to authenticated;

-- 6. Exécution des décisions validées A, B et C (idempotent & annulable)
do $$
begin
  -- DÉCISION A : Fusionner capelo -> CAPELLO (28840265)
  if exists (select 1 from public.clients where id = 'fa2a91d8-0486-4d4c-ac1f-a2094ea31be2')
     and exists (select 1 from public.clients where id = '88ab4ac5-44de-4087-8dab-c9d7f130007f') then
    perform public.fusionner_clients_reversible(
      'fa2a91d8-0486-4d4c-ac1f-a2094ea31be2'::uuid,
      '88ab4ac5-44de-4087-8dab-c9d7f130007f'::uuid
    );
  end if;

  -- DÉCISION B : Nettoyage des 5 noms annotés -> suivi_par / est_urgent
  if exists (select 1 from public.clients where id = '4ef364f6-0385-4cac-9413-772dc5dce473' and nom = 'LINDA( suivi par yosr)') then
    perform public.nettoyer_client_reversible('4ef364f6-0385-4cac-9413-772dc5dce473'::uuid, 'LINDA', 'Yosr', null);
  end if;

  if exists (select 1 from public.clients where id = '4dda3572-3929-4bfc-823a-208c99aa8e2f' and nom = 'ibrahim ghariani(suivi par yosr)') then
    perform public.nettoyer_client_reversible('4dda3572-3929-4bfc-823a-208c99aa8e2f'::uuid, 'Ibrahim Ghariani', 'Yosr', null);
  end if;

  if exists (select 1 from public.clients where id = '7eee9c39-e5cf-4548-bad4-b84f5a973899' and nom = 'Nadhem ben Salem (suivi yosr)') then
    perform public.nettoyer_client_reversible('7eee9c39-e5cf-4548-bad4-b84f5a973899'::uuid, 'Nadhem ben Salem', 'Yosr', null);
  end if;

  if exists (select 1 from public.clients where id = 'a3625722-bbf3-400a-8db1-ba234b3bcea7' and nom = 'Lunchette (suivi marwa )') then
    perform public.nettoyer_client_reversible('a3625722-bbf3-400a-8db1-ba234b3bcea7'::uuid, 'Lunchette', 'Marwa', null);
  end if;

  if exists (select 1 from public.clients where id = '22ed995b-0f8f-4bdf-8c7e-7504e0226c1f' and nom = 'Khazri Elkhazri (urgent)') then
    perform public.nettoyer_client_reversible('22ed995b-0f8f-4bdf-8c7e-7504e0226c1f'::uuid, 'Khazri Elkhazri', null, true);
  end if;

  -- DÉCISION C : Garder ABDRAZEK, SMS TECH et SOCIETE HAYET séparés, en indiquant le contact partagé (22981809)
  update public.clients
     set contact_partage_note = 'Même contact (22981809) partagé avec ABDRAZEK, SMS TECH et SOCIETE HAYET (fiches distinctes)'
   where id in (
     '99ede3b6-c66c-4446-bec4-1ae16a98d4f1'::uuid,
     'ae967a9d-4f1d-4106-af0f-6591f8f99528'::uuid,
     'f18e25ae-e128-4643-b039-815cb629cf39'::uuid
   );

  -- DÉCISION D : MARIEM et Mariem Kallel restent séparées et intactes.
end $$;
