-- =====================================================================
-- 006 – Logique métier « Plan du jour » : enchaînement auto, alertes, RPC
-- =====================================================================

-- Règles par défaut de la chaîne :
-- Traceur -> Matelassage -> Coupe -> Étiquetage -> Semi-fini -> Magasin/Expédition
insert into regles_workflow(from_role, to_role, actif, ordre_etape) values
  ('traceur',     'matelassage',        true, 1),
  ('matelassage', 'coupe',              true, 2),
  ('coupe',       'etiquetage',         true, 3),
  ('etiquetage',  'semi_fini',          true, 4),
  ('semi_fini',   'magasin_expedition', true, 5)
on conflict (from_role) do nothing;

create or replace function role_label_fr(r app_role) returns text language sql immutable as $$
  select case r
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

-- ---------- Trigger BEFORE sur taches_jour ----------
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

  -- Empêcher le saut d'étape par changement direct de role_cible sur une tâche démarrée
  if new.role_cible is distinct from old.role_cible and old.statut <> 'a_faire' then
    raise exception 'Impossible de changer le poste cible une fois la tâche démarrée (pas de saut d''étape)';
  end if;

  -- Un ouvrier (non-manager) ne peut modifier que le statut (ou prendre une tâche libre de son rôle)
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
      if not (old.assigne_a is null and new.assigne_a = auth.uid() and old.role_cible = my_role()) then
        raise exception 'Vous ne pouvez pas réassigner cette tâche';
      end if;
    end if;
  end if;

  -- Horodatage automatique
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

drop trigger if exists trg_taches_jour_before on taches_jour;
create trigger trg_taches_jour_before before insert or update on taches_jour
  for each row execute function taches_jour_before();

-- ---------- Trigger AFTER sur taches_jour (audit, notifications, auto-chaining) ----------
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
        '/ma-journee'
      );
    else
      perform notifier_roles(
        array[new.role_cible],
        case when new.origine = 'automatique' then 'auto_tache' else 'etape' end,
        case when new.origine = 'automatique' then 'Nouvelle tâche auto (' || role_label_fr(new.role_cible) || ')' else 'Nouvelle tâche à prendre' end,
        new.titre || case when new.origine_note <> '' then ' · ' || new.origine_note else '' end,
        '/ma-journee'
      );
    end if;
    return new;
  end if;

  -- Audit des changements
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

  -- Blocage / Non fait : PAS d'enchaînement auto, alerte immédiate aux responsables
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

  -- Enchaînement automatique lorsqu'une tâche passe à « terminé »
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

      -- Copier les détails techniques vers la tâche suivante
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
            when new.role_cible = 'traceur' then
              coalesce(det.extras, '{}'::jsonb) || jsonb_build_object('ref_trace_tache_id', new.id::text, 'ref_trace_titre', new.titre)
            else coalesce(det.extras, '{}'::jsonb)
          end
        );
      end if;

      -- Copier les images associées
      insert into task_images(tache_id, modele_id, commande_id, source, url, titre, produit_url)
      select next_id, modele_id, commande_id, source, url, titre, produit_url
      from task_images where tache_id = new.id;

      -- Effets sur la chaîne d'ordres existante si la tâche est liée à un ordre_id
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
            -- Générer automatiquement les bundles par taille s'il n'en existe pas encore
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

      -- Si Semi-fini terminé -> notifier Magasin / Expédition pour "À expédier"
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

drop trigger if exists trg_taches_jour_after on taches_jour;
create trigger trg_taches_jour_after after insert or update on taches_jour
  for each row execute function taches_jour_after();

-- ---------- RPC : Dupliquer une journée ----------
create or replace function dupliquer_journee(p_source_date date, p_target_date date)
returns int language plpgsql security definer set search_path = public as $$
declare
  src taches_jour;
  new_id uuid;
  n int := 0;
begin
  if not is_manager() then raise exception 'Non autorisé'; end if;
  for src in
    select * from taches_jour
    where date = p_source_date and origine = 'manuelle'
    order by ordre_affichage, created_at
  loop
    insert into taches_jour(
      date, role_cible, assigne_a, ordre_id, commande_id, modele,
      titre, instructions, priorite, ordre_affichage, statut, origine, created_by
    ) values (
      p_target_date, src.role_cible, src.assigne_a, src.ordre_id, src.commande_id, src.modele,
      src.titre, src.instructions, src.priorite, src.ordre_affichage, 'a_faire', 'manuelle', auth.uid()
    ) returning id into new_id;

    insert into tache_details(
      tache_id, tissu_ref, tissu_couleur, tissu_dispo_m, laize_cm, nb_plis,
      fournisseur, longueur_matelas, lot, tailles, quantite_prevue, extras
    )
    select new_id, tissu_ref, tissu_couleur, tissu_dispo_m, laize_cm, nb_plis,
           fournisseur, longueur_matelas, lot, tailles, quantite_prevue, extras
    from tache_details where tache_id = src.id;

    insert into task_images(tache_id, modele_id, commande_id, source, url, titre, produit_url)
    select new_id, modele_id, commande_id, source, url, titre, produit_url
    from task_images where tache_id = src.id;

    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- RPC : Reporter les tâches non terminées à demain ----------
create or replace function reporter_taches_demain(p_source_date date)
returns int language plpgsql security definer set search_path = public as $$
declare
  src taches_jour;
  target_date date := p_source_date + 1;
  new_id uuid;
  n int := 0;
begin
  if not is_manager() then raise exception 'Non autorisé'; end if;
  for src in
    select * from taches_jour
    where date = p_source_date
      and statut in ('a_faire', 'en_cours', 'bloque', 'non_fait')
    order by ordre_affichage, created_at
  loop
    if not exists (
      select 1 from taches_jour
      where date = target_date
        and reporte_depuis = p_source_date
        and titre = src.titre
        and role_cible = src.role_cible
        and coalesce(assigne_a, '00000000-0000-0000-0000-000000000000'::uuid)
          = coalesce(src.assigne_a, '00000000-0000-0000-0000-000000000000'::uuid)
    ) then
      insert into taches_jour(
        date, role_cible, assigne_a, ordre_id, commande_id, modele,
        titre, instructions, priorite, ordre_affichage, statut, origine,
        reporte_depuis, echeance, created_by
      ) values (
        target_date, src.role_cible, src.assigne_a, src.ordre_id, src.commande_id, src.modele,
        src.titre, src.instructions, src.priorite, src.ordre_affichage, 'a_faire', src.origine,
        p_source_date, src.echeance, auth.uid()
      ) returning id into new_id;

      insert into tache_details(
        tache_id, tissu_ref, tissu_couleur, tissu_dispo_m, laize_cm, nb_plis,
        fournisseur, longueur_matelas, lot, tailles, quantite_prevue, extras
      )
      select new_id, tissu_ref, tissu_couleur, tissu_dispo_m, laize_cm, nb_plis,
             fournisseur, longueur_matelas, lot, tailles, quantite_prevue, extras
      from tache_details where tache_id = src.id;

      insert into task_images(tache_id, modele_id, commande_id, source, url, titre, produit_url)
      select new_id, modele_id, commande_id, source, url, titre, produit_url
      from task_images where tache_id = src.id;

      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------- RPC : Générer le rapport journalier ----------
create or replace function generer_rapport_jour(p_date date default today_tn())
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_total int;
  v_term int;
  v_bloque int;
  v_non_fait int;
  v_auto int;
  v_taux numeric(5,2);
  v_resume jsonb;
  v_id uuid;
begin
  select
    count(*),
    count(*) filter (where statut = 'termine'),
    count(*) filter (where statut = 'bloque'),
    count(*) filter (where statut = 'non_fait'),
    count(*) filter (where origine = 'automatique')
  into v_total, v_term, v_bloque, v_non_fait, v_auto
  from taches_jour where date = p_date;

  v_taux := case when v_total > 0 then round((v_term::numeric / v_total::numeric) * 100, 2) else 0 end;

  select jsonb_build_object(
    'total', v_total,
    'terminees', v_term,
    'bloquees', v_bloque,
    'non_faites', v_non_fait,
    'en_cours_ou_a_faire', v_total - v_term - v_bloque - v_non_fait,
    'auto_creees', v_auto,
    'par_role', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role', role_cible,
        'total', cnt,
        'terminees', term,
        'bloquees', bloq
      ))
      from (
        select role_cible,
               count(*) as cnt,
               count(*) filter (where statut = 'termine') as term,
               count(*) filter (where statut in ('bloque','non_fait')) as bloq
        from taches_jour where date = p_date group by role_cible
      ) s
    ), '[]'::jsonb)
  ) into v_resume;

  insert into rapports_journaliers(date, resume, taux_realisation, generated_at)
  values (p_date, v_resume, v_taux, now())
  on conflict (date) do update set
    resume = excluded.resume,
    taux_realisation = excluded.taux_realisation,
    generated_at = now()
  returning id into v_id;

  perform notifier_roles(
    array['admin','responsable']::app_role[],
    'rapport',
    'Bilan du ' || to_char(p_date, 'DD/MM/YYYY') || ' : ' || v_taux || '%',
    v_term || '/' || v_total || ' tâches terminées'
      || case when (v_bloque + v_non_fait) > 0 then ' · ' || (v_bloque + v_non_fait) || ' bloquée(s)/non faite(s)' else '' end,
    '/bilan?date=' || p_date::text,
    'rapport:' || p_date::text
  );

  return v_id;
end $$;

-- ---------- RPC : Alertes automatiques du Plan du jour ----------
create or replace function generer_alertes_plan_jour()
returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
  v_heure_debut text;
  v_delai_min int;
  v_seuil_demarrage timestamptz;
begin
  if my_role() is null then return 0; end if;

  select coalesce((select valeur from parametres_atelier where cle = 'heure_debut_equipe'), '08:00') into v_heure_debut;
  select coalesce((select valeur::int from parametres_atelier where cle = 'delai_alerte_demarrage_min'), 60) into v_delai_min;
  v_seuil_demarrage := ((today_tn()::text || ' ' || v_heure_debut)::timestamp at time zone 'Africa/Tunis') + make_interval(mins => v_delai_min);

  -- 1. Tâches en retard (échéance dépassée)
  for r in
    select id, titre, role_cible, date
    from taches_jour
    where statut in ('a_faire', 'en_cours') and echeance is not null and echeance < now()
  loop
    perform notifier_roles(
      array['admin','responsable']::app_role[],
      'retard',
      'Tâche en retard : ' || r.titre,
      role_label_fr(r.role_cible) || ' · échéance dépassée',
      '/bilan?date=' || r.date::text,
      'tache_retard:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;

  -- 2. Tâches du jour non démarrées après (début équipe + délai)
  if now() > v_seuil_demarrage then
    for r in
      select id, titre, role_cible
      from taches_jour
      where date = today_tn() and statut = 'a_faire' and origine = 'manuelle'
    loop
      perform notifier_roles(
        array['admin','responsable']::app_role[],
        'retard',
        'Non démarrée : ' || r.titre,
        role_label_fr(r.role_cible) || ' · pas encore commencée',
        '/plan-du-jour',
        'tache_non_dem:' || r.id || ':' || today_tn()
      );
      n := n + 1;
    end loop;
  end if;

  -- 3. Tissu disponible insuffisant vs consommation estimée
  for r in
    select t.id, t.titre, d.tissu_ref, d.tissu_dispo_m, (d.extras->>'conso_estimee')::numeric as conso
    from taches_jour t
    join tache_details d on d.tache_id = t.id
    where t.date >= today_tn()
      and t.statut <> 'termine'
      and d.tissu_dispo_m is not null
      and (d.extras->>'conso_estimee') ~ '^[0-9]+(\.[0-9]+)?$'
      and d.tissu_dispo_m < (d.extras->>'conso_estimee')::numeric
  loop
    perform notifier_roles(
      array['admin','responsable','magasin_expedition']::app_role[],
      'stock',
      'Tissu insuffisant : ' || coalesce(nullif(r.tissu_ref, ''), r.titre),
      'Disponible ' || r.tissu_dispo_m || ' m < estimé ' || r.conso || ' m',
      '/plan-du-jour',
      'tissu_court:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;

  -- 4. Commandes à risque (livraison <= demain avec tâches non terminées)
  for r in
    select distinct c.id, c.reference, c.date_livraison
    from taches_jour t
    join commandes c on c.id = t.commande_id
    where t.statut <> 'termine'
      and c.date_livraison is not null
      and c.date_livraison <= today_tn() + 1
  loop
    perform notifier_roles(
      array['admin','responsable']::app_role[],
      'retard',
      'Livraison à risque : ' || r.reference,
      'Livraison prévue le ' || to_char(r.date_livraison, 'DD/MM/YYYY') || ' avec tâches en cours',
      '/commandes/' || r.id,
      'liv_risque:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;

  return n;
end $$;

revoke all on function dupliquer_journee(date, date), reporter_taches_demain(date), generer_rapport_jour(date), generer_alertes_plan_jour() from public, anon;
grant execute on function dupliquer_journee(date, date), reporter_taches_demain(date), generer_rapport_jour(date), generer_alertes_plan_jour() to authenticated;
