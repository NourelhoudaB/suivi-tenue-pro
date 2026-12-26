-- =====================================================================
-- 098 – Ordre d'étiquetage enrichi, arrivée perso après Traceur,
--       répartition Presses par responsable_impression, et
--       Alertes de changement (Commerciaux & Graphistes)
-- =====================================================================

-- 1. Point 1 : Étendre la contrainte etiquetage_perso_cible pour accepter 'les_deux'
alter table public.taches_jour drop constraint if exists taches_jour_etiquetage_perso_cible_check;
alter table public.taches_jour
  add constraint taches_jour_etiquetage_perso_cible_check
  check (etiquetage_perso_cible is null or etiquetage_perso_cible in ('aucune', 'broderie', 'dtf', 'les_deux'));

-- 2. Point 2 : Mettre à jour trg_traceur_termine_create_perso
--    - Broderie -> responsable_picage
--    - DTF -> responsable_impression (jamais agent_impression)
--    - Les deux -> 2 tâches séparées avec leurs articles/quantités respectifs
--    - Stocker date_livraison dans extras pour le tri par date de livraison la plus proche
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
  v_brod_type_ligne text := 'personnalise';
  v_dtf_modele text;
  v_dtf_couleurs text;
  v_dtf_qte int := 0;
  v_dtf_tailles jsonb := '[]'::jsonb;
  v_dtf_emp text := '';
  v_dtf_marq text := '';
  v_dtf_first_id uuid;
  v_dtf_type_ligne text := 'personnalise';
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
    (array_agg(cl.id order by cl.created_at asc))[1],
    case when bool_or(cl.type_ligne = 'personnalise') then 'personnalise' else 'standard' end
  into v_brod_modele, v_brod_couleurs, v_brod_qte, v_brod_tailles, v_brod_emp, v_brod_marq, v_brod_first_id, v_brod_type_ligne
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
        'type_ligne', v_brod_type_ligne,
        'type_marquage', v_brod_marq,
        'emplacements', v_brod_emp,
        'broderie_provenance', 'etiquetage',
        'date_livraison', case when v_cmd.date_livraison is not null then to_char(v_cmd.date_livraison, 'YYYY-MM-DD') else null end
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
    (array_agg(cl.id order by cl.created_at asc))[1],
    case when bool_or(cl.type_ligne = 'personnalise') then 'personnalise' else 'standard' end
  into v_dtf_modele, v_dtf_couleurs, v_dtf_qte, v_dtf_tailles, v_dtf_emp, v_dtf_marq, v_dtf_first_id, v_dtf_type_ligne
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
        'type_ligne', v_dtf_type_ligne,
        'type_marquage', v_dtf_marq,
        'emplacements', v_dtf_emp,
        'date_livraison', case when v_cmd.date_livraison is not null then to_char(v_cmd.date_livraison, 'YYYY-MM-DD') else null end
      ))
    ) on conflict (tache_id) do nothing;
  end if;

  return new;
end;
$$;

-- 2b. Point 2 : sync_commande_marquage_tasks ne crée PAS de tâches en production avant Traceur = Terminé
create or replace function public.sync_commande_marquage_tasks(p_commande_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cmd record;
  v_client_nom text := '';
  v_needs_dtf boolean := false;
  v_needs_broderie boolean := false;
  v_deleted_dtf int := 0;
  v_deleted_broderie int := 0;
  v_created_picage int := 0;
  v_created_impression int := 0;
  v_marq_summary text := '';
  v_emp_summary text := '';
  v_modele_summary text := '';
  v_couleurs_summary text := '';
  v_total_qte int := 0;
  v_tailles jsonb := '[]'::jsonb;
  v_first_ligne_id uuid;
  v_new_tache_id uuid;
  v_today date := (now() at time zone 'Africa/Tunis')::date;
  v_traceur_termine boolean := false;
  v_is_stock_circuit boolean := false;
  v_can_create_perso boolean := false;
begin
  if p_commande_id is null then
    return jsonb_build_object('ok', false, 'reason', 'commande_id_null');
  end if;

  if auth.uid() is not null
     and not public.is_manager()
     and not public.commande_editable_by_commercial(p_commande_id) then
    raise exception 'Permission refusée pour synchroniser le marquage de cette commande';
  end if;

  select c.id, c.reference, c.date_livraison, c.est_urgent, c.commercial_nom, c.notes,
         coalesce(cl.nom, '') as client_nom
    into v_cmd
  from public.commandes c
  left join public.clients cl on cl.id = c.client_id
  where c.id = p_commande_id;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'commande_not_found');
  end if;

  v_client_nom := v_cmd.client_nom;

  select exists(
    select 1 from public.taches_jour
    where commande_id = p_commande_id
      and role_cible = 'traceur'
      and statut = 'termine'
  ) into v_traceur_termine;

  select exists(
    select 1 from public.taches_jour t
    left join public.tache_details td on td.tache_id = t.id
    where t.commande_id = p_commande_id
      and (t.circuit_perso = 'stock' or coalesce(td.extras->>'produit_fini', '') = '1')
  ) into v_is_stock_circuit;

  v_can_create_perso := v_traceur_termine or v_is_stock_circuit;

  select
    coalesce(bool_or(
      lower(coalesce(cl.specs->>'marquage', '')) like '%dtf%'
      or lower(coalesce(cl.specs->>'marquage', '')) like '%impression%'
    ), false),
    coalesce(bool_or(
      lower(coalesce(cl.specs->>'marquage', '')) like '%broderie%'
    ), false),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.specs->>'marquage', '')), ''), ' / '), ''),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.specs->>'emplacement', '')), ''), ', '), ''),
    coalesce(string_agg(distinct nullif(trim(coalesce(m.nom, '')), ''), ' + '), 'Article personnalisé'),
    coalesce(string_agg(distinct nullif(trim(coalesce(cl.couleur, '')), ''), ' / '), ''),
    coalesce(sum(cl.quantite), 0),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'taille', trim(coalesce(cl.taille, 'U')) || case when coalesce(trim(cl.couleur), '') <> '' then ' (' || trim(cl.couleur) || ')' else '' end,
          'quantite', cl.quantite
        )
      ),
      '[]'::jsonb
    ),
    (array_agg(cl.id order by cl.created_at asc))[1]
  into
    v_needs_dtf,
    v_needs_broderie,
    v_marq_summary,
    v_emp_summary,
    v_modele_summary,
    v_couleurs_summary,
    v_total_qte,
    v_tailles,
    v_first_ligne_id
  from public.commande_lignes cl
  left join public.modeles m on m.id = cl.modele_id
  where cl.commande_id = p_commande_id;

  -- 1. Supprimer les tâches DTF / Impression non démarrées si plus aucune ligne ne demande DTF
  if not v_needs_dtf then
    delete from public.taches_jour
    where commande_id = p_commande_id
      and role_cible in ('responsable_impression', 'presse_1', 'presse_2', 'presse_3')
      and statut = 'a_faire';
    get diagnostics v_deleted_dtf = row_count;
  end if;

  -- 2. Supprimer les tâches Picage / Broderie non démarrées si plus aucune ligne ne demande Broderie
  if not v_needs_broderie then
    delete from public.taches_jour
    where commande_id = p_commande_id
      and role_cible in ('responsable_picage', 'responsable_broderie')
      and statut = 'a_faire';
    get diagnostics v_deleted_broderie = row_count;
  end if;

  -- 3. Créer la tâche Picage uniquement si Traceur est terminé (ou circuit Stock)
  if v_can_create_perso and v_needs_broderie and not exists (
    select 1 from public.taches_jour
    where commande_id = p_commande_id
      and role_cible in ('responsable_picage', 'responsable_broderie')
  ) then
    insert into public.taches_jour (
      date, role_cible, commande_id, modele, titre, instructions,
      priorite, statut, origine, origine_note, type_travail,
      circuit_perso, etat_perso
    )
    values (
      v_today,
      'responsable_picage',
      p_commande_id,
      left(v_modele_summary, 180),
      left(v_modele_summary || case when v_client_nom <> '' then ' – ' || v_client_nom else '' end, 200),
      coalesce(v_cmd.notes, ''),
      case when coalesce(v_cmd.est_urgent, false) then 'haute'::priorite else 'normale'::priorite end,
      'a_faire',
      'automatique',
      'Personnalisation mise à jour → Broderie',
      'fabrication',
      case when v_is_stock_circuit then 'stock' else 'production' end,
      'a_venir'
    )
    returning id into v_new_tache_id;

    insert into public.tache_details (tache_id, tissu_couleur, tailles, quantite_prevue, extras)
    values (
      v_new_tache_id,
      v_couleurs_summary,
      v_tailles,
      v_total_qte,
      jsonb_strip_nulls(jsonb_build_object(
        'client_nom', v_client_nom,
        'commercial_nom', coalesce(v_cmd.commercial_nom, ''),
        'commande_ref', v_cmd.reference,
        'commande_ligne_id', v_first_ligne_id::text,
        'type_marquage', v_marq_summary,
        'emplacements', v_emp_summary,
        'date_livraison', case when v_cmd.date_livraison is not null then to_char(v_cmd.date_livraison, 'YYYY-MM-DD') else null end
      ))
    )
    on conflict (tache_id) do nothing;

    v_created_picage := 1;
  end if;

  -- 4. Créer la tâche Impression uniquement si Traceur est terminé (ou circuit Stock)
  if v_can_create_perso and v_needs_dtf and not exists (
    select 1 from public.taches_jour
    where commande_id = p_commande_id
      and role_cible in ('responsable_impression', 'agent_impression', 'presse_1', 'presse_2', 'presse_3')
  ) then
    insert into public.taches_jour (
      date, role_cible, commande_id, modele, titre, instructions,
      priorite, statut, origine, origine_note, type_travail,
      circuit_perso, etat_perso
    )
    values (
      v_today,
      'responsable_impression',
      p_commande_id,
      left(v_modele_summary, 180),
      left(v_modele_summary || case when v_client_nom <> '' then ' – ' || v_client_nom else '' end, 200),
      coalesce(v_cmd.notes, ''),
      case when coalesce(v_cmd.est_urgent, false) then 'haute'::priorite else 'normale'::priorite end,
      'a_faire',
      'automatique',
      'Personnalisation mise à jour → DTF',
      'fabrication',
      case when v_is_stock_circuit then 'stock' else 'production' end,
      'a_venir'
    )
    returning id into v_new_tache_id;

    insert into public.tache_details (tache_id, tissu_couleur, tailles, quantite_prevue, extras)
    values (
      v_new_tache_id,
      v_couleurs_summary,
      v_tailles,
      v_total_qte,
      jsonb_strip_nulls(jsonb_build_object(
        'client_nom', v_client_nom,
        'commercial_nom', coalesce(v_cmd.commercial_nom, ''),
        'commande_ref', v_cmd.reference,
        'commande_ligne_id', v_first_ligne_id::text,
        'type_marquage', v_marq_summary,
        'emplacements', v_emp_summary,
        'date_livraison', case when v_cmd.date_livraison is not null then to_char(v_cmd.date_livraison, 'YYYY-MM-DD') else null end
      ))
    )
    on conflict (tache_id) do nothing;

    v_created_impression := 1;
  end if;

  -- 5. Mettre à jour type_marquage / emplacements dans tache_details.extras des tâches actives restantes
  if v_marq_summary <> '' then
    update public.tache_details td
       set extras = coalesce(td.extras, '{}'::jsonb)
         || jsonb_build_object('type_marquage', v_marq_summary, 'emplacements', v_emp_summary)
      from public.taches_jour tj
     where td.tache_id = tj.id
       and tj.commande_id = p_commande_id
       and tj.statut <> 'termine';
  end if;

  return jsonb_build_object(
    'ok', true,
    'deleted_dtf', v_deleted_dtf,
    'deleted_broderie', v_deleted_broderie,
    'created_picage', v_created_picage,
    'created_impression', v_created_impression,
    'deferred_until_traceur_done', not v_can_create_perso
  );
end;
$$;

-- 3. Point 3 : RLS pour responsable_impression sur Presse 1, 2, 3 (charge + affectation/réaffectation)
--    (agent_impression n'est PAS modifié)
drop policy if exists taches_jour_resp_impression_presses_select on public.taches_jour;
create policy taches_jour_resp_impression_presses_select on public.taches_jour
  for select to authenticated
  using (
    public.has_role('responsable_impression'::app_role)
    and (
      role_cible in ('responsable_impression'::app_role, 'presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
      or presse_assignee in ('presse_1', 'presse_2', 'presse_3')
    )
  );

drop policy if exists taches_jour_resp_impression_presses_update on public.taches_jour;
create policy taches_jour_resp_impression_presses_update on public.taches_jour
  for update to authenticated
  using (
    public.has_role('responsable_impression'::app_role)
    and (
      role_cible in ('responsable_impression'::app_role, 'presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
      or presse_assignee in ('presse_1', 'presse_2', 'presse_3')
    )
  )
  with check (
    public.has_role('responsable_impression'::app_role)
    and (
      role_cible in ('responsable_impression'::app_role, 'presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
      or presse_assignee in ('presse_1', 'presse_2', 'presse_3')
    )
  );

drop policy if exists tache_details_resp_impression_presses_select on public.tache_details;
create policy tache_details_resp_impression_presses_select on public.tache_details
  for select to authenticated
  using (
    public.has_role('responsable_impression'::app_role)
    and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and (
          t.role_cible in ('responsable_impression'::app_role, 'presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
          or t.presse_assignee in ('presse_1', 'presse_2', 'presse_3')
        )
    )
  );

-- 4. Point 5 : Table commande_alertes_changement (Commerciaux & Graphistes -> Responsable Impression + Presse en charge)
create table if not exists public.commande_alertes_changement (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references public.commandes(id) on delete cascade,
  commande_ref text not null default '',
  types_changement text[] not null default '{}',
  message text not null check (length(trim(message)) > 0),
  image_url text null,
  auteur_id uuid null references public.profiles(id) on delete set null default auth.uid(),
  auteur_nom text not null default '',
  auteur_role text not null default '',
  presse_cible text null check (presse_cible is null or presse_cible in ('presse_1', 'presse_2', 'presse_3')),
  vu_responsable_at timestamptz null,
  vu_responsable_by uuid null references public.profiles(id) on delete set null,
  vu_responsable_nom text not null default '',
  vu_presse_at timestamptz null,
  vu_presse_by uuid null references public.profiles(id) on delete set null,
  vu_presse_nom text not null default '',
  vu_presse_role text null check (vu_presse_role is null or vu_presse_role in ('presse_1', 'presse_2', 'presse_3')),
  vu_historique jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_cmd_alertes_changement_cmd
  on public.commande_alertes_changement (commande_id, created_at desc);

create index if not exists idx_cmd_alertes_changement_presse
  on public.commande_alertes_changement (presse_cible)
  where presse_cible is not null;

alter table public.commande_alertes_changement enable row level security;

-- Lecture : commerciaux, graphistes, responsable_impression, ordo, responsable, admin + chaque presse uniquement sur ses commandes
drop policy if exists cmd_alertes_changement_select on public.commande_alertes_changement;
create policy cmd_alertes_changement_select on public.commande_alertes_changement
  for select to authenticated
  using (
    public.has_any_role(array[
      'admin', 'responsable', 'ordo', 'commercial', 'graphiste', 'responsable_impression'
    ]::app_role[])
    or (
      public.has_role('presse_1'::app_role)
      and (
        presse_cible = 'presse_1'
        or exists (
          select 1 from public.taches_jour t
          where t.commande_id = commande_alertes_changement.commande_id
            and (t.role_cible = 'presse_1'::app_role or t.presse_assignee = 'presse_1')
        )
      )
    )
    or (
      public.has_role('presse_2'::app_role)
      and (
        presse_cible = 'presse_2'
        or exists (
          select 1 from public.taches_jour t
          where t.commande_id = commande_alertes_changement.commande_id
            and (t.role_cible = 'presse_2'::app_role or t.presse_assignee = 'presse_2')
        )
      )
    )
    or (
      public.has_role('presse_3'::app_role)
      and (
        presse_cible = 'presse_3'
        or exists (
          select 1 from public.taches_jour t
          where t.commande_id = commande_alertes_changement.commande_id
            and (t.role_cible = 'presse_3'::app_role or t.presse_assignee = 'presse_3')
        )
      )
    )
  );

-- Insertion : uniquement commerciaux et graphistes
drop policy if exists cmd_alertes_changement_insert on public.commande_alertes_changement;
create policy cmd_alertes_changement_insert on public.commande_alertes_changement
  for insert to authenticated
  with check (
    public.has_any_role(array['commercial', 'graphiste']::app_role[])
    and (auteur_id is null or auteur_id = (select auth.uid()))
  );

grant select, insert on public.commande_alertes_changement to authenticated;

-- RPC dédiée pour confirmer "Vu" (séparé responsable_impression / presse en charge)
create or replace function public.confirmer_vu_alerte_changement(p_alerte_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile record;
  v_alerte record;
  v_is_resp boolean := false;
  v_presse_role text := null;
  v_entry jsonb;
begin
  if v_uid is null then
    raise exception 'Authentification requise';
  end if;

  select id, full_name, role::text as role_txt
    into v_profile
  from public.profiles
  where id = v_uid;

  if not found then
    raise exception 'Profil introuvable';
  end if;

  select * into v_alerte
  from public.commande_alertes_changement
  where id = p_alerte_id;

  if not found then
    raise exception 'Alerte introuvable';
  end if;

  v_is_resp := public.has_role('responsable_impression'::app_role);
  if public.has_role('presse_1'::app_role) then
    v_presse_role := 'presse_1';
  elsif public.has_role('presse_2'::app_role) then
    v_presse_role := 'presse_2';
  elsif public.has_role('presse_3'::app_role) then
    v_presse_role := 'presse_3';
  end if;

  if not v_is_resp and v_presse_role is null then
    raise exception 'Seul Responsable Impression ou la Presse en charge peut confirmer Vu';
  end if;

  if v_is_resp then
    v_entry := jsonb_build_object(
      'role', 'responsable_impression',
      'user_id', v_uid,
      'nom', coalesce(nullif(v_profile.full_name, ''), 'Responsable Impression'),
      'at', now()
    );
    update public.commande_alertes_changement
       set vu_responsable_at = now(),
           vu_responsable_by = v_uid,
           vu_responsable_nom = coalesce(nullif(v_profile.full_name, ''), 'Responsable Impression'),
           vu_historique = coalesce(vu_historique, '[]'::jsonb) || v_entry
     where id = p_alerte_id;
    return jsonb_build_object('ok', true, 'scope', 'responsable_impression');
  end if;

  -- Vérifier que cette presse est bien en charge de la commande / alerte
  if v_alerte.presse_cible is not null and v_alerte.presse_cible <> v_presse_role then
    if not exists (
      select 1 from public.taches_jour t
      where t.commande_id = v_alerte.commande_id
        and (t.role_cible::text = v_presse_role or t.presse_assignee = v_presse_role)
    ) then
      raise exception 'Cette alerte est affectée à une autre presse';
    end if;
  end if;

  v_entry := jsonb_build_object(
    'role', v_presse_role,
    'user_id', v_uid,
    'nom', coalesce(nullif(v_profile.full_name, ''), public.role_label_fr(v_presse_role::app_role)),
    'at', now()
  );

  update public.commande_alertes_changement
     set presse_cible = coalesce(presse_cible, v_presse_role),
         vu_presse_at = now(),
         vu_presse_by = v_uid,
         vu_presse_nom = coalesce(nullif(v_profile.full_name, ''), public.role_label_fr(v_presse_role::app_role)),
         vu_presse_role = v_presse_role,
         vu_historique = coalesce(vu_historique, '[]'::jsonb) || v_entry
   where id = p_alerte_id;

  return jsonb_build_object('ok', true, 'scope', v_presse_role);
end;
$$;

revoke all on function public.confirmer_vu_alerte_changement(uuid) from public, anon;
grant execute on function public.confirmer_vu_alerte_changement(uuid) to authenticated;

-- Trigger AFTER INSERT sur commande_alertes_changement :
-- détecte la presse déjà en charge (le cas échéant) et notifie responsable_impression + presse en charge
create or replace function public.trg_alerte_changement_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_presse text := new.presse_cible;
  v_types_txt text := array_to_string(coalesce(new.types_changement, '{}'), ', ');
  v_ref text := coalesce(nullif(new.commande_ref, ''), 'Commande');
  v_body text;
begin
  if v_presse is null then
    select coalesce(
      nullif(t.presse_assignee, ''),
      case when t.role_cible in ('presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
           then t.role_cible::text else null end
    )
      into v_presse
    from public.taches_jour t
    where t.commande_id = new.commande_id
      and (
        t.role_cible in ('presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
        or t.presse_assignee in ('presse_1', 'presse_2', 'presse_3')
      )
    order by t.updated_at desc nulls last, t.created_at desc
    limit 1;

    if v_presse is not null then
      update public.commande_alertes_changement
         set presse_cible = v_presse
       where id = new.id;
    end if;
  end if;

  v_body := coalesce(nullif(v_types_txt, '') || ' — ', '')
    || left(new.message, 220)
    || case when coalesce(new.auteur_nom, '') <> '' then ' (par ' || new.auteur_nom || ')' else '' end;

  perform public.notifier_roles(
    array['responsable_impression']::app_role[],
    'blocage',
    '⚠ Changement commande ' || v_ref,
    v_body,
    '/etape/impression'
  );

  if v_presse is not null then
    perform public.notifier_roles(
      array[v_presse::app_role],
      'blocage',
      '⚠ Changement commande ' || v_ref,
      v_body,
      '/etape/agent-impression'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_alerte_changement_after_insert on public.commande_alertes_changement;
create trigger trg_alerte_changement_after_insert
  after insert on public.commande_alertes_changement
  for each row
  execute function public.trg_alerte_changement_after_insert();

-- Trigger AFTER UPDATE sur taches_jour :
-- Si une presse est affectée après l'alerte OU réaffectée vers une nouvelle presse :
-- 1. Met à jour presse_cible sur les alertes de cette commande
-- 2. En cas de réaffectation, réinitialise vu_presse_* (la nouvelle presse doit confirmer son propre "Vu")
-- 3. Notifie la nouvelle presse des alertes actives
create or replace function public.trg_presse_affectee_sync_alertes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_presse text;
  v_new_presse text;
  v_alerte record;
  v_types_txt text;
  v_ref text;
begin
  if new.commande_id is null then
    return new;
  end if;

  v_old_presse := coalesce(
    nullif(old.presse_assignee, ''),
    case when old.role_cible in ('presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
         then old.role_cible::text else null end
  );
  v_new_presse := coalesce(
    nullif(new.presse_assignee, ''),
    case when new.role_cible in ('presse_1'::app_role, 'presse_2'::app_role, 'presse_3'::app_role)
         then new.role_cible::text else null end
  );

  if v_new_presse is null or v_new_presse = v_old_presse then
    return new;
  end if;

  for v_alerte in
    select *
    from public.commande_alertes_changement
    where commande_id = new.commande_id
    order by created_at asc
  loop
    -- Si nouvelle presse différente de celle déjà enregistrée (ou première affectation)
    if v_alerte.presse_cible is distinct from v_new_presse then
      update public.commande_alertes_changement
         set presse_cible = v_new_presse,
             vu_presse_at = case when vu_presse_role is distinct from v_new_presse then null else vu_presse_at end,
             vu_presse_by = case when vu_presse_role is distinct from v_new_presse then null else vu_presse_by end,
             vu_presse_nom = case when vu_presse_role is distinct from v_new_presse then '' else vu_presse_nom end,
             vu_presse_role = case when vu_presse_role is distinct from v_new_presse then null else vu_presse_role end
       where id = v_alerte.id;

      v_types_txt := array_to_string(coalesce(v_alerte.types_changement, '{}'), ', ');
      v_ref := coalesce(nullif(v_alerte.commande_ref, ''), 'Commande');

      perform public.notifier_roles(
        array[v_new_presse::app_role],
        'blocage',
        '⚠ Changement commande ' || v_ref || ' (à confirmer Vu)',
        coalesce(nullif(v_types_txt, '') || ' — ', '')
          || left(v_alerte.message, 220)
          || case when coalesce(v_alerte.auteur_nom, '') <> '' then ' (par ' || v_alerte.auteur_nom || ')' else '' end,
        '/etape/agent-impression'
      );
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists trg_presse_affectee_sync_alertes on public.taches_jour;
create trigger trg_presse_affectee_sync_alertes
  after update of role_cible, presse_assignee on public.taches_jour
  for each row
  execute function public.trg_presse_affectee_sync_alertes();

revoke all on function public.trg_alerte_changement_after_insert() from public, anon, authenticated;
revoke all on function public.trg_presse_affectee_sync_alertes() from public, anon, authenticated;
