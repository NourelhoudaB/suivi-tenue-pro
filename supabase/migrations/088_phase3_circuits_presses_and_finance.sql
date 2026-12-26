-- =====================================================================
-- 088 – Phase 3 & Module Finance / Demandes d'achat :
--   1. Circuit B (Production) : création automatique des tâches Broderie (Picage)
--      et/ou DTF en statut 'a_venir' uniquement quand Traceur marque "Tracé terminé"
--      (avec 2 tâches séparées si Broderie + DTF, chacune avec ses articles et quantités)
--   2. RPC de notifications fiables pour fin personnalisation (même partielle),
--      écarts de réception et demandes d'achat
--   3. Colonnes Finance complètes sur demandes_achat + table budgets_services (TND)
-- =====================================================================

-- 1. Trigger Circuit B : Traceur terminé -> créer tâches personnalisation "À venir"
create or replace function public.trg_traceur_termine_create_perso()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cmd record;
  v_today date := (now() at time zone 'Africa/Tunis')::date;
  v_brod_modele text;
  v_brod_couleurs text;
  v_brod_qte int := 0;
  v_brod_tailles jsonb := '[]'::jsonb;
  v_brod_emp text := '';
  v_brod_marq text := '';
  v_brod_first_id uuid;
  v_dtf_modele text;
  v_dtf_couleurs text;
  v_dtf_qte int := 0;
  v_dtf_tailles jsonb := '[]'::jsonb;
  v_dtf_emp text := '';
  v_dtf_marq text := '';
  v_dtf_first_id uuid;
  v_new_id uuid;
begin
  if new.role_cible <> 'traceur' or new.statut <> 'termine' or old.statut = 'termine' then
    return new;
  end if;
  if new.commande_id is null then
    return new;
  end if;

  select c.id, c.reference, c.date_livraison, c.est_urgent, c.commercial_nom, c.notes,
         coalesce(cl.nom, '') as client_nom
    into v_cmd
  from public.commandes c
  left join public.clients cl on cl.id = c.client_id
  where c.id = new.commande_id;

  if not found then
    return new;
  end if;

  -- Agréger uniquement les lignes Broderie
  select
    coalesce(string_agg(distinct nullif(trim(coalesce(m.nom, '')), ''), ' + '), ''),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.couleur, '')), ''), ' / '), ''),
    coalesce(sum(cl.quantite), 0),
    coalesce(
      jsonb_agg(jsonb_build_object(
        'taille', trim(coalesce(cl.taille, 'U')) || case when coalesce(trim(cl.couleur), '') <> '' then ' (' || trim(cl.couleur) || ')' else '' end,
        'quantite', cl.quantite
      )),
      '[]'::jsonb
    ),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.specs->>'emplacement', '')), ''), ', '), ''),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.specs->>'marquage', '')), ''), ' / '), 'Broderie'),
    (array_agg(cl.id order by cl.created_at asc))[1]
  into v_brod_modele, v_brod_couleurs, v_brod_qte, v_brod_tailles, v_brod_emp, v_brod_marq, v_brod_first_id
  from public.commande_lignes cl
  left join public.modeles m on m.id = cl.modele_id
  where cl.commande_id = new.commande_id
    and lower(coalesce(cl.specs->>'marquage', '')) like '%broderie%';

  if v_brod_qte > 0 and not exists (
    select 1 from public.taches_jour
    where commande_id = new.commande_id
      and role_cible in ('responsable_picage', 'responsable_broderie')
  ) then
    insert into public.taches_jour (
      date, role_cible, commande_id, modele, titre, instructions,
      priorite, statut, origine, origine_note, type_travail,
      circuit_perso, etat_perso
    ) values (
      v_today,
      'responsable_picage',
      new.commande_id,
      left(coalesce(nullif(v_brod_modele, ''), new.modele, 'Article broderie'), 180),
      left(coalesce(nullif(v_brod_modele, ''), new.modele, 'Broderie') || case when v_cmd.client_nom <> '' then ' – ' || v_cmd.client_nom else '' end, 200),
      coalesce(v_cmd.notes, ''),
      case when coalesce(v_cmd.est_urgent, false) then 'haute'::priorite else 'normale'::priorite end,
      'a_faire',
      'automatique',
      'Tracé terminé → Broderie (À venir)',
      'fabrication',
      'production',
      'a_venir'
    ) returning id into v_new_id;

    insert into public.tache_details (tache_id, tissu_couleur, tailles, quantite_prevue, extras)
    values (
      v_new_id,
      v_brod_couleurs,
      v_brod_tailles,
      v_brod_qte,
      jsonb_strip_nulls(jsonb_build_object(
        'client_nom', v_cmd.client_nom,
        'commercial_nom', coalesce(v_cmd.commercial_nom, ''),
        'commande_ref', v_cmd.reference,
        'commande_ligne_id', v_brod_first_id::text,
        'type_marquage', v_brod_marq,
        'emplacements', v_brod_emp,
        'broderie_provenance', 'etiquetage'
      ))
    ) on conflict (tache_id) do nothing;
  end if;

  -- Agréger uniquement les lignes DTF / Impression
  select
    coalesce(string_agg(distinct nullif(trim(coalesce(m.nom, '')), ''), ' + '), ''),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.couleur, '')), ''), ' / '), ''),
    coalesce(sum(cl.quantite), 0),
    coalesce(
      jsonb_agg(jsonb_build_object(
        'taille', trim(coalesce(cl.taille, 'U')) || case when coalesce(trim(cl.couleur), '') <> '' then ' (' || trim(cl.couleur) || ')' else '' end,
        'quantite', cl.quantite
      )),
      '[]'::jsonb
    ),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.specs->>'emplacement', '')), ''), ', '), ''),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.specs->>'marquage', '')), ''), ' / '), 'DTF'),
    (array_agg(cl.id order by cl.created_at asc))[1]
  into v_dtf_modele, v_dtf_couleurs, v_dtf_qte, v_dtf_tailles, v_dtf_emp, v_dtf_marq, v_dtf_first_id
  from public.commande_lignes cl
  left join public.modeles m on m.id = cl.modele_id
  where cl.commande_id = new.commande_id
    and (
      lower(coalesce(cl.specs->>'marquage', '')) like '%dtf%'
      or lower(coalesce(cl.specs->>'marquage', '')) like '%impression%'
    );

  if v_dtf_qte > 0 and not exists (
    select 1 from public.taches_jour
    where commande_id = new.commande_id
      and role_cible in ('responsable_impression', 'agent_impression', 'presse_1', 'presse_2', 'presse_3')
  ) then
    insert into public.taches_jour (
      date, role_cible, commande_id, modele, titre, instructions,
      priorite, statut, origine, origine_note, type_travail,
      circuit_perso, etat_perso
    ) values (
      v_today,
      'responsable_impression',
      new.commande_id,
      left(coalesce(nullif(v_dtf_modele, ''), new.modele, 'Article DTF'), 180),
      left(coalesce(nullif(v_dtf_modele, ''), new.modele, 'DTF') || case when v_cmd.client_nom <> '' then ' – ' || v_cmd.client_nom else '' end, 200),
      coalesce(v_cmd.notes, ''),
      case when coalesce(v_cmd.est_urgent, false) then 'haute'::priorite else 'normale'::priorite end,
      'a_faire',
      'automatique',
      'Tracé terminé → DTF (À venir — à affecter à une Presse)',
      'fabrication',
      'production',
      'a_venir'
    ) returning id into v_new_id;

    insert into public.tache_details (tache_id, tissu_couleur, tailles, quantite_prevue, extras)
    values (
      v_new_id,
      v_dtf_couleurs,
      v_dtf_tailles,
      v_dtf_qte,
      jsonb_strip_nulls(jsonb_build_object(
        'client_nom', v_cmd.client_nom,
        'commercial_nom', coalesce(v_cmd.commercial_nom, ''),
        'commande_ref', v_cmd.reference,
        'commande_ligne_id', v_dtf_first_id::text,
        'type_marquage', v_dtf_marq,
        'emplacements', v_dtf_emp
      ))
    ) on conflict (tache_id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_traceur_termine_create_perso on public.taches_jour;
create trigger trg_traceur_termine_create_perso
  after update on public.taches_jour
  for each row
  execute function public.trg_traceur_termine_create_perso();

-- 2. RPC utilitaire pour alerter plusieurs rôles (fin perso, écart réception, achat)
create or replace function public.notifier_roles_app(
  p_roles public.app_role[],
  p_type text,
  p_titre text,
  p_corps text,
  p_lien text default '/'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise';
  end if;
  perform public.notifier_roles(p_roles, p_type, p_titre, p_corps, p_lien);
end;
$$;

grant execute on function public.notifier_roles_app(public.app_role[], text, text, text, text) to authenticated;

-- 3. Colonnes Finance enrichies sur demandes_achat (100% additif)
alter table public.demandes_achat
  add column if not exists prix_unitaire numeric(12,3) null,
  add column if not exists fournisseur text not null default '',
  add column if not exists montant_reel numeric(12,3) null,
  add column if not exists statut_paiement text not null default 'non_paye',
  add column if not exists facture_ref text not null default '',
  add column if not exists date_paiement date null,
  add column if not exists mode_paiement text not null default '',
  add column if not exists notes_finance text not null default '';

alter table public.demandes_achat drop constraint if exists demandes_achat_statut_paiement_check;
alter table public.demandes_achat
  add constraint demandes_achat_statut_paiement_check
  check (statut_paiement in ('non_paye', 'partiel', 'paye'));

-- Autoriser Admin/Finance à ajouter aussi des services ou articles dans achat_catalogue_services
drop policy if exists achat_cat_admin_write on public.achat_catalogue_services;
create policy achat_cat_admin_write on public.achat_catalogue_services
  for all to authenticated
  using (public.has_any_role(array['admin', 'finance']::app_role[]))
  with check (public.has_any_role(array['admin', 'finance']::app_role[]));

-- 4. Table budgets_services (Budget mensuel par service en TND pour le contrôle financier)
create table if not exists public.budgets_services (
  id uuid primary key default gen_random_uuid(),
  mois text not null,
  service text not null check (service in (
    'traceur', 'matelassage', 'coupe', 'broderie',
    'dtf_presses', 'etiquetage', 'chaine', 'finition', 'autre'
  )),
  budget_tnd numeric(12,3) not null default 0 check (budget_tnd >= 0),
  note text not null default '',
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (mois, service)
);

alter table public.budgets_services enable row level security;

drop policy if exists budgets_services_select on public.budgets_services;
create policy budgets_services_select on public.budgets_services
  for select to authenticated
  using (public.has_any_role(array['admin', 'responsable', 'ordo', 'finance']::app_role[]));

drop policy if exists budgets_services_write on public.budgets_services;
create policy budgets_services_write on public.budgets_services
  for all to authenticated
  using (public.has_any_role(array['admin', 'finance']::app_role[]))
  with check (public.has_any_role(array['admin', 'finance']::app_role[]));

grant select, insert, update, delete on public.budgets_services to authenticated;
