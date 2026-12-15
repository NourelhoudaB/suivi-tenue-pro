-- =====================================================================
-- 014 – Workflow Modéliste -> Traceur, bucket .plt, fix RLS Démarrer/Terminer,
--       et RLS Commercial pour nouvelle commande
-- =====================================================================

-- 1. Mettre à jour les libellés FR des rôles
create or replace function role_label_fr(r app_role) returns text language sql immutable as $$
  select case r
    when 'modeliste' then 'Modéliste'
    when 'traceur' then 'Traçage'
    when 'matelassage' then 'Matelassage'
    when 'coupe' then 'Coupe'
    when 'etiquetage' then 'Étiquetage'
    when 'semi_fini' then 'Semi-fini'
    when 'magasin_expedition' then 'Magasin / Expédition'
    when 'commercial' then 'Commercial'
    when 'responsable' then 'Responsable'
    when 'admin' then 'Administrateur'
  end
$$;

-- 2. Règle d'enchaînement : Modéliste -> Traceur (en tête de chaîne)
update regles_workflow set ordre_etape = ordre_etape + 1
where from_role <> 'modeliste'
  and not exists (select 1 from regles_workflow where from_role = 'modeliste');

insert into regles_workflow(from_role, to_role, actif, ordre_etape)
values ('modeliste', 'traceur', true, 1)
on conflict (from_role) do nothing;

-- 3. Trigger BEFORE taches_jour : supporter le multi-rôle (has_role) pour Démarrer / Terminer
create or replace function taches_jour_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.statut = 'en_cours' and new.started_at is null then
      new.started_at := now();
    elsif new.statut = 'termine' then
      new.started_at := coalesce(new.started_at, now());
      new.finished_at := coalesce(new.finished_at, now());
    end if;
    return new;
  end if;

  if new.role_cible is distinct from old.role_cible and old.statut <> 'a_faire' then
    raise exception 'Impossible de changer le poste cible une fois la tâche démarrée (pas de saut d''étape)';
  end if;

  if auth.uid() is not null and not is_manager() then
    if (new.date, new.role_cible, new.ordre_id, new.commande_id, new.modele,
        new.titre, new.instructions, new.priorite, new.ordre_affichage,
        new.origine, new.tache_parent_id, new.reporte_depuis, new.echeance)
       is distinct from
       (old.date, old.role_cible, old.ordre_id, old.commande_id, old.modele,
        old.titre, old.instructions, old.priorite, old.ordre_affichage,
        old.origine, old.tache_parent_id, old.reporte_depuis, old.echeance) then
      raise exception 'Vous pouvez seulement mettre à jour le statut de votre tâche';
    end if;
    if new.assigne_a is distinct from old.assigne_a then
      if not (old.assigne_a is null and new.assigne_a = auth.uid() and has_role(old.role_cible)) then
        raise exception 'Vous ne pouvez pas réassigner cette tâche';
      end if;
    end if;
  end if;

  if new.statut is distinct from old.statut then
    if new.statut = 'en_cours' and new.started_at is null then
      new.started_at := now();
    elsif new.statut = 'termine' then
      new.started_at := coalesce(new.started_at, now());
      new.finished_at := now();
    elsif new.statut in ('a_faire', 'bloque', 'non_fait') then
      new.finished_at := null;
    end if;
  end if;

  return new;
end $$;

-- 4. Trigger AFTER taches_jour : propager ref_modeliste et fichier .plt vers Traceur
create or replace function taches_jour_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  regle regles_workflow;
  det tache_details;
  cmd_ref text;
  note_orig text;
  next_id uuid;
  o ordres_production;
  r_taille record;
  n_b int;
  reste int;
  q int;
begin
  if tg_op = 'INSERT' then
    perform log_histo('tache_jour', new.id, new.ordre_id, 'creation', 'role/statut', null, new.role_cible || ' / ' || new.statut);
    if new.assigne_a is not null then
      perform notifier(
        new.assigne_a,
        case when new.origine = 'automatique' then 'auto_tache' else 'assignation' end,
        case when new.origine = 'automatique' then 'Nouvelle tâche auto : ' || new.titre else 'Tâche assignée : ' || new.titre end,
        coalesce(nullif(new.origine_note, ''), 'Plan du ' || to_char(new.date, 'DD/MM/YYYY')),
        case when new.role_cible = 'traceur' then '/etape/traceur' when new.role_cible = 'modeliste' then '/etape/modeliste' else '/ma-journee' end
      );
    else
      perform notifier_roles(
        array[new.role_cible],
        case when new.origine = 'automatique' then 'auto_tache' else 'etape' end,
        case when new.origine = 'automatique' then 'Nouvelle tâche auto (' || role_label_fr(new.role_cible) || ')' else 'Nouvelle tâche à prendre' end,
        new.titre || case when new.origine_note <> '' then ' · ' || new.origine_note else '' end,
        case when new.role_cible = 'traceur' then '/etape/traceur' when new.role_cible = 'modeliste' then '/etape/modeliste' else '/ma-journee' end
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
            if not exists (select 1 from bundles where ordre_id = o.id) then
              n_b := 0;
              for r_taille in
                select taille, sum(quantite)::int as qte
                from commande_lignes
                where commande_id = o.commande_id and modele_id = o.modele_id
                group by taille order by taille
              loop
                reste := r_taille.qte;
                while reste > 0 loop
                  q := least(reste, 20);
                  n_b := n_b + 1;
                  insert into bundles(ordre_id, numero, taille, quantite)
                  values (o.id, o.numero || '-B' || lpad(n_b::text, 2, '0'), r_taille.taille, q);
                  reste := reste - q;
                end loop;
              end loop;
            end if;
          elsif regle.to_role = 'semi_fini' and o.stage = 'etiquetage' then
            update ordres_production
               set stage = 'semi_fini',
                   status = 'a_faire',
                   assigned_to = regle.default_assignee
             where id = o.id;
          elsif regle.to_role = 'magasin_expedition' and o.stage = 'semi_fini' then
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
end $$;

-- 5. Trigger BEFORE ordres_production : permettre de prendre un ordre non assigné de son étape
create or replace function ordres_before() returns trigger language plpgsql security definer set search_path = public as $$
declare
  advancing boolean := coalesce(current_setting('app.advancing', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    if new.stage = 'coupe' and new.rang is null then
      select coalesce(max(rang), 0) + 1 into new.rang from ordres_production where stage = 'coupe';
    end if;
    return new;
  end if;

  if advancing then
    if new.stage is distinct from old.stage and new.stage = 'coupe' then
      select coalesce(max(rang), 0) + 1 into new.rang from ordres_production where stage = 'coupe';
    end if;
    return new;
  end if;

  if new.stage is distinct from old.stage then
    raise exception 'L''étape ne peut pas être modifiée manuellement (passage automatique à la fin de l''étape)';
  end if;

  if auth.uid() is not null and not is_manager() then
    if (new.commande_id, new.modele_id, new.priority, new.rang, new.due_date, new.quantite)
       is distinct from (old.commande_id, old.modele_id, old.priority, old.rang, old.due_date, old.quantite) then
      raise exception 'Vous pouvez seulement changer le statut (et les plis)';
    end if;
    if new.assigned_to is distinct from old.assigned_to then
      if not (old.assigned_to is null and new.assigned_to = auth.uid() and has_role(stage_role(old.stage))) then
        raise exception 'Vous ne pouvez pas réassigner cet ordre';
      end if;
    end if;
    if new.nb_plis is distinct from old.nb_plis and new.stage <> 'matelassage' then
      raise exception 'Les plis ne se saisissent qu''au matelassage';
    end if;
  end if;

  if new.status is distinct from old.status then
    if not ((old.status, new.status) in (
         ('a_faire','en_cours'), ('en_cours','termine'),
         ('a_faire','bloque'), ('en_cours','bloque'),
         ('bloque','en_cours'), ('bloque','a_faire'), ('en_cours','a_faire'))) then
      raise exception 'Transition interdite : % → %', old.status, new.status;
    end if;
    if new.status = 'termine' then
      if new.stage = 'matelassage' and coalesce(new.nb_plis, 0) <= 0 then
        raise exception 'Indiquez le nombre de plis avant de terminer';
      end if;
      if new.stage = 'etiquetage' and not exists (select 1 from bundles where ordre_id = new.id) then
        raise exception 'Générez les tickets (bundles) avant de terminer l''étiquetage';
      end if;
      if new.stage = 'semi_fini' and exists (select 1 from bundles where ordre_id = new.id and sous_statut <> 'termine') then
        raise exception 'Tous les bundles doivent être terminés';
      end if;
    end if;
  end if;
  return new;
end $$;

-- 6. FIX RLS taches_jour & tache_details (cause principale des boutons Démarrer / Terminer bloqués)
--    a) Workers peuvent SELECT / UPDATE sur leurs tâches ou pool de leur(s) rôle(s) via has_role()
--    b) Workers peuvent INSERT dans tache_details (requis pour UPSERT !)
drop policy if exists taches_jour_worker_select on taches_jour;
create policy taches_jour_worker_select on taches_jour for select to authenticated
  using (
    my_role() is not null and (
      assigne_a = (select auth.uid())
      or (assigne_a is null and has_role(role_cible))
      or (has_role('modeliste') and role_cible = 'modeliste')
      or (has_role('traceur') and role_cible = 'traceur')
    )
  );

drop policy if exists taches_jour_worker_update on taches_jour;
create policy taches_jour_worker_update on taches_jour for update to authenticated
  using (
    my_role() is not null and (
      assigne_a = (select auth.uid())
      or (assigne_a is null and has_role(role_cible))
    )
  )
  with check (
    my_role() is not null and (
      assigne_a = (select auth.uid())
      or (assigne_a is null and has_role(role_cible))
    )
  );

drop policy if exists tache_details_worker_select on tache_details;
create policy tache_details_worker_select on tache_details for select to authenticated
  using (exists (
    select 1 from taches_jour t
    where t.id = tache_details.tache_id
      and (
        t.assigne_a = (select auth.uid())
        or (t.assigne_a is null and has_role(t.role_cible))
        or (has_role('modeliste') and t.role_cible = 'modeliste')
        or (has_role('traceur') and t.role_cible = 'traceur')
      )
  ));

drop policy if exists tache_details_worker_insert on tache_details;
create policy tache_details_worker_insert on tache_details for insert to authenticated
  with check (exists (
    select 1 from taches_jour t
    where t.id = tache_details.tache_id
      and (t.assigne_a = (select auth.uid()) or (t.assigne_a is null and has_role(t.role_cible)))
  ));

drop policy if exists tache_details_worker_update on tache_details;
create policy tache_details_worker_update on tache_details for update to authenticated
  using (exists (
    select 1 from taches_jour t
    where t.id = tache_details.tache_id
      and (t.assigne_a = (select auth.uid()) or (t.assigne_a is null and has_role(t.role_cible)))
  ))
  with check (exists (
    select 1 from taches_jour t
    where t.id = tache_details.tache_id
      and (t.assigne_a = (select auth.uid()) or (t.assigne_a is null and has_role(t.role_cible)))
  ));

drop policy if exists task_images_worker_insert on task_images;
create policy task_images_worker_insert on task_images for insert to authenticated
  with check (
    my_role() is not null
    and tache_id is not null
    and exists (
      select 1 from taches_jour t
      where t.id = task_images.tache_id
        and (t.assigne_a = (select auth.uid()) or (t.assigne_a is null and has_role(t.role_cible)))
    )
  );

drop policy if exists comptes_rendus_worker_select on comptes_rendus;
create policy comptes_rendus_worker_select on comptes_rendus for select to authenticated
  using (exists (
    select 1 from taches_jour t
    where t.id = comptes_rendus.tache_id
      and (t.assigne_a = (select auth.uid()) or (t.assigne_a is null and has_role(t.role_cible)))
  ));

drop policy if exists comptes_rendus_worker_insert on comptes_rendus;
create policy comptes_rendus_worker_insert on comptes_rendus for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and exists (
      select 1 from taches_jour t
      where t.id = comptes_rendus.tache_id
        and (t.assigne_a = (select auth.uid()) or (t.assigne_a is null and has_role(t.role_cible)))
    )
  );

-- ordres_production : multi-rôle + ordres non assignés de son étape
drop policy if exists ordres_ouvrier_maj on ordres_production;
create policy ordres_ouvrier_maj on ordres_production for update to authenticated
  using (has_role(stage_role(stage)) and (assigned_to = (select auth.uid()) or assigned_to is null))
  with check (has_role(stage_role(stage)) and (assigned_to = (select auth.uid()) or assigned_to is null));

-- 7. Droits Commercial (multi-rôle + création commande et tâche initiale Modéliste ou Traceur)
drop policy if exists clients_ecriture on clients;
create policy clients_ecriture on clients for insert to authenticated
  with check (has_any_role(array['admin','responsable','commercial']::app_role[]));

drop policy if exists clients_maj on clients;
create policy clients_maj on clients for update to authenticated
  using (has_any_role(array['admin','responsable','commercial']::app_role[]))
  with check (has_any_role(array['admin','responsable','commercial']::app_role[]));

drop policy if exists modeles_ecriture on modeles;
create policy modeles_ecriture on modeles for insert to authenticated
  with check (has_any_role(array['admin','responsable','commercial']::app_role[]));

drop policy if exists commandes_ecriture on commandes;
create policy commandes_ecriture on commandes for insert to authenticated
  with check (has_any_role(array['admin','responsable','commercial']::app_role[]));

drop policy if exists commandes_maj on commandes;
create policy commandes_maj on commandes for update to authenticated
  using (has_any_role(array['admin','responsable','commercial']::app_role[]))
  with check (has_any_role(array['admin','responsable','commercial']::app_role[]));

drop policy if exists lignes_ecriture on commande_lignes;
create policy lignes_ecriture on commande_lignes for insert to authenticated
  with check (has_any_role(array['admin','responsable','commercial']::app_role[]));

drop policy if exists taches_jour_commercial_insert on taches_jour;
create policy taches_jour_commercial_insert on taches_jour for insert to authenticated
  with check (has_role('commercial') and role_cible in ('modeliste', 'traceur'));

drop policy if exists taches_jour_commercial_select on taches_jour;
create policy taches_jour_commercial_select on taches_jour for select to authenticated
  using (has_role('commercial') and created_by = (select auth.uid()));

drop policy if exists tache_details_commercial_insert on tache_details;
create policy tache_details_commercial_insert on tache_details for insert to authenticated
  with check (
    has_role('commercial') and exists (
      select 1 from taches_jour t where t.id = tache_details.tache_id and t.created_by = (select auth.uid())
    )
  );

drop policy if exists task_images_commercial_insert on task_images;
create policy task_images_commercial_insert on task_images for insert to authenticated
  with check (has_role('commercial'));

-- 8. Autoriser les fichiers .plt dans le bucket Storage « task-images » (taille max 20 Mo)
update storage.buckets
   set allowed_mime_types = null,
       file_size_limit = 20971520
 where id = 'task-images';
