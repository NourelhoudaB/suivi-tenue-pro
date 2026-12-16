-- =====================================================================
-- 020 – Suppression du compte semi-fini et fusion du contenu dans Étiquetage
-- =====================================================================

-- 1. Supprimer le compte semi-fini@tenuepro.tn (si présent)
delete from user_roles where user_id = 'a0000000-0000-0000-0000-000000000007'::uuid;
delete from profiles where id = 'a0000000-0000-0000-0000-000000000007'::uuid;
delete from auth.identities where user_id = 'a0000000-0000-0000-0000-000000000007'::uuid;
delete from auth.users where id = 'a0000000-0000-0000-0000-000000000007'::uuid;

-- 2. Autoriser le rôle etiquetage à mettre à jour les bundles (contenu semi-fini fusionné dans étiquetage)
drop policy if exists bundles_semi_fini on bundles;
create policy bundles_semi_fini on bundles for update to authenticated
  using (has_any_role(array['etiquetage', 'semi_fini']::app_role[]))
  with check (has_any_role(array['etiquetage', 'semi_fini']::app_role[]));

-- 3. Clôturer ordres_production lors de etiquetage -> magasin_expedition
create or replace function public.taches_jour_after()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  regle regles_workflow;
  det tache_details;
  cmd_ref text;
  note_orig text;
  next_id uuid;
  o ordres_production;
begin
  if tg_op = 'INSERT' then
    perform log_histo('tache_jour', new.id, new.ordre_id, 'creation', 'role/statut', null, new.role_cible || ' / ' || new.statut);
    if new.assigne_a is not null then
      perform notifier(
        new.assigne_a,
        case when new.origine = 'automatique' then 'auto_tache' else 'assignation' end,
        case when new.origine = 'automatique' then 'Nouvelle tâche auto : ' || new.titre else 'Tâche assignée : ' || new.titre end,
        coalesce(nullif(new.origine_note, ''), 'Plan du ' || to_char(new.date, 'DD/MM/YYYY')),
        case
          when new.role_cible = 'modeliste' then '/etape/modeliste'
          when new.role_cible = 'traceur' then '/etape/traceur'
          when new.role_cible = 'matelassage' then '/etape/matelassage'
          when new.role_cible = 'coupe' then '/etape/coupe'
          when new.role_cible = 'etiquetage' then '/etape/etiquetage'
          when new.role_cible = 'semi_fini' then '/etape/etiquetage'
          else '/ma-journee'
        end
      );
    else
      perform notifier_roles(
        array[new.role_cible],
        case when new.origine = 'automatique' then 'auto_tache' else 'etape' end,
        case when new.origine = 'automatique' then 'Nouvelle tâche auto (' || role_label_fr(new.role_cible) || ')' else 'Nouvelle tâche à prendre' end,
        new.titre || case when new.origine_note <> '' then ' · ' || new.origine_note else '' end,
        case
          when new.role_cible = 'modeliste' then '/etape/modeliste'
          when new.role_cible = 'traceur' then '/etape/traceur'
          when new.role_cible = 'matelassage' then '/etape/matelassage'
          when new.role_cible = 'coupe' then '/etape/coupe'
          when new.role_cible = 'etiquetage' then '/etape/etiquetage'
          when new.role_cible = 'semi_fini' then '/etape/etiquetage'
          else '/ma-journee'
        end
      );
    end if;
    return new;
  end if;

  if new.statut is distinct from old.statut then
    perform log_histo('tache_jour', new.id, new.ordre_id, 'statut', 'statut', old.statut::text, new.statut::text);
  end if;
  if new.assigne_a is distinct from old.assigne_a then
    perform log_histo('tache_jour', new.id, new.ordre_id, 'assignation', 'assigne_a', old.assigne_a::text, new.assigne_a::text);
    if new.assigne_a is not null then
      perform notifier(new.assigne_a, 'assignation', 'Tâche assignée : ' || new.titre,
        'Plan du ' || to_char(new.date, 'DD/MM/YYYY'), '/ma-journee');
    end if;
  end if;

  if new.statut in ('bloque', 'non_fait') and old.statut is distinct from new.statut then
    perform notifier_roles(
      array['admin','responsable']::app_role[],
      'blocage',
      case when new.statut = 'bloque' then 'Tâche bloquée : ' else 'Tâche non faite : ' end || new.titre,
      role_label_fr(new.role_cible) || ' · Plan du ' || to_char(new.date, 'DD/MM/YYYY'),
      '/bilan?date=' || new.date::text
    );
    return new;
  end if;

  if new.statut = 'termine' and old.statut is distinct from 'termine' then
    select * into regle from regles_workflow where from_role = new.role_cible and actif = true;
    if found and not exists (select 1 from taches_jour where tache_parent_id = new.id) then
      if new.commande_id is not null then
        select reference into cmd_ref from commandes where id = new.commande_id;
      end if;
      note_orig := 'Créée après ' || role_label_fr(new.role_cible)
        || case when cmd_ref is not null then ' de la commande ' || cmd_ref else '' end;

      select * into det from tache_details where tache_id = new.id;

      insert into taches_jour(
        date, role_cible, assigne_a, ordre_id, commande_id, modele,
        titre, instructions, priorite, ordre_affichage, statut,
        origine, origine_note, tache_parent_id, echeance, created_by
      ) values (
        greatest(new.date, today_tn()),
        regle.to_role,
        regle.default_assignee,
        new.ordre_id,
        new.commande_id,
        new.modele,
        new.titre,
        new.instructions,
        new.priorite,
        -100,
        'a_faire',
        'automatique',
        note_orig,
        new.id,
        new.echeance,
        new.created_by
      ) returning id into next_id;

      if det.tache_id is not null then
        insert into tache_details(
          tache_id, tissu_ref, tissu_couleur, tissu_dispo_m, laize_cm,
          nb_plis, fournisseur, longueur_matelas, lot, tailles,
          quantite_prevue, extras
        ) values (
          next_id, det.tissu_ref, det.tissu_couleur, det.tissu_dispo_m, det.laize_cm,
          det.nb_plis, det.fournisseur, det.longueur_matelas, det.lot, det.tailles,
          det.quantite_prevue,
          case
            when new.role_cible = 'modeliste' then
              coalesce(det.extras, '{}'::jsonb) || jsonb_build_object('ref_modeliste_tache_id', new.id::text, 'ref_modeliste_titre', new.titre)
            when new.role_cible = 'traceur' then
              coalesce(det.extras, '{}'::jsonb) || jsonb_build_object('ref_trace_tache_id', new.id::text, 'ref_trace_titre', new.titre)
            else coalesce(det.extras, '{}'::jsonb)
          end
        );
      end if;

      insert into task_images(tache_id, modele_id, commande_id, source, url, titre, produit_url)
      select next_id, modele_id, commande_id, source, url, titre, produit_url
      from task_images where tache_id = new.id;

      if new.ordre_id is not null then
        select * into o from ordres_production where id = new.ordre_id;
        if found then
          perform set_config('app.advancing', '1', true);
          if regle.to_role = 'coupe' and o.stage = 'matelassage' then
            update ordres_production
               set nb_plis = coalesce(det.nb_plis, nb_plis),
                   stage = 'coupe',
                   status = 'a_faire',
                   assigned_to = regle.default_assignee
             where id = o.id;
          elsif regle.to_role = 'etiquetage' and o.stage = 'coupe' then
            update ordres_production
               set stage = 'etiquetage',
                   status = 'a_faire',
                   assigned_to = regle.default_assignee
             where id = o.id;
          elsif regle.to_role = 'semi_fini' and o.stage in ('coupe', 'etiquetage') then
            update ordres_production
               set stage = 'semi_fini',
                   status = 'a_faire',
                   assigned_to = regle.default_assignee
             where id = o.id;
          elsif regle.to_role = 'magasin_expedition' and o.stage in ('etiquetage', 'semi_fini') then
            update bundles set sous_statut = 'termine' where ordre_id = o.id and sous_statut <> 'termine';
            update ordres_production set status = 'termine' where id = o.id;
          end if;
          perform set_config('app.advancing', '', true);
        end if;
      end if;

      if regle.to_role = 'magasin_expedition' then
        perform notifier_roles(
          array['magasin_expedition']::app_role[],
          'etape',
          'Lot prêt à expédier : ' || new.titre,
          note_orig,
          '/a-expedier'
        );
      end if;
    end if;
  end if;

  return new;
end $function$;
