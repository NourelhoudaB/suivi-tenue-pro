-- =====================================================================
-- 079 – Synchronisation automatique des tâches marquage (DTF / Broderie)
--       lorsqu'un Commercial, Graphiste ou Ordo modifie le type de
--       personnalisation d'une commande dans Suivi des commandes
-- =====================================================================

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
      and role_cible in ('responsable_impression', 'agent_impression')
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

  -- 3. Créer la tâche Picage si Broderie demandée et aucune tâche Picage/Broderie existante
  if v_needs_broderie and not exists (
    select 1 from public.taches_jour
    where commande_id = p_commande_id
      and role_cible in ('responsable_picage', 'responsable_broderie')
  ) then
    insert into public.taches_jour (
      date, role_cible, commande_id, modele, titre, instructions,
      priorite, statut, origine, origine_note, type_travail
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
      'fabrication'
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
        'emplacements', v_emp_summary
      ))
    )
    on conflict (tache_id) do nothing;

    v_created_picage := 1;
  end if;

  -- 4. Créer la tâche Impression si DTF demandé et aucune tâche Impression existante
  if v_needs_dtf and not exists (
    select 1 from public.taches_jour
    where commande_id = p_commande_id
      and role_cible in ('responsable_impression', 'agent_impression')
  ) then
    insert into public.taches_jour (
      date, role_cible, commande_id, modele, titre, instructions,
      priorite, statut, origine, origine_note, type_travail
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
      'fabrication'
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
        'emplacements', v_emp_summary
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
    'created_impression', v_created_impression
  );
end;
$$;

grant execute on function public.sync_commande_marquage_tasks(uuid) to authenticated;
