-- =====================================================================
-- 009 – Logique métier « Réclamations sous-traitant »
--       Alertes, vérification stock Restes, découpage auto, chaîne auto
-- =====================================================================

-- 1. Trigger AFTER sur reclamations : alerte immédiate responsable + audit
create or replace function reclamations_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  st_nom text;
begin
  select nom into st_nom from sous_traitants where id = new.sous_traitant_id;

  if tg_op = 'INSERT' then
    perform log_histo('reclamation', new.id, null, 'creation', 'statut', null, new.statut::text);
    perform notifier_roles(
      array['admin','responsable']::app_role[],
      'reclamation',
      'Réclamation #' || new.numero || ' – ' || coalesce(st_nom, 'Sous-traitant'),
      coalesce(nullif(new.client, ''), 'Pièces manquantes signalées'),
      '/reclamations'
    );
    return new;
  end if;

  if new.statut is distinct from old.statut then
    perform log_histo('reclamation', new.id, null, 'statut', 'statut', old.statut::text, new.statut::text);
    if new.statut = 'prete' then
      perform notifier_roles(
        array['etiquetage']::app_role[],
        'reclamation',
        'Réclamation #' || new.numero || ' prête à envoyer',
        'Remettre les pièces au sous-traitant ' || coalesce(st_nom, ''),
        '/reclamations'
      );
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_reclamations_after on reclamations;
create trigger trg_reclamations_after after insert or update on reclamations
  for each row execute function reclamations_after();

-- 2. RPC : Valider une réclamation (vérifie Restes, décrémente, crée tâches Magasin / Coupe)
create or replace function valider_reclamation(p_reclamation_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  rec reclamations;
  st_nom text;
  ln reclamation_lignes;
  r_reste restes_stock;
  dispo int;
  take_from_reste int;
  to_cut int;
  any_cut boolean := false;
  mag_count int := 0;
  coupe_count int := 0;
  orig_tissu text := '';
  orig_laize numeric := null;
  orig_fourn text := '';
  v_tache_id uuid;
  v_assignee_mag uuid;
  v_assignee_coupe uuid;
  v_note text;
begin
  if not is_manager() then
    raise exception 'Seul un responsable ou administrateur peut valider une réclamation';
  end if;

  select * into rec from reclamations where id = p_reclamation_id for update;
  if not found then raise exception 'Réclamation introuvable'; end if;
  if rec.statut <> 'signalee' then
    raise exception 'Cette réclamation a déjà été validée (statut : %)', rec.statut;
  end if;

  select nom into st_nom from sous_traitants where id = rec.sous_traitant_id;
  select default_assignee into v_assignee_mag from regles_workflow where to_role = 'magasin_expedition' limit 1;
  select default_assignee into v_assignee_coupe from regles_workflow where to_role = 'coupe' limit 1;
  v_note := 'Réclamation sous-traitant #' || rec.numero || ' (' || coalesce(st_nom, '') || ')';

  -- Pré-remplissage tissu/laize/fournisseur depuis la commande d'origine si connue
  if rec.commande_id is not null then
    select coalesce(d.tissu_ref, ''), d.laize_cm, coalesce(d.fournisseur, '')
      into orig_tissu, orig_laize, orig_fourn
    from taches_jour t
    join tache_details d on d.tache_id = t.id
    where t.commande_id = rec.commande_id
    order by t.created_at desc
    limit 1;
  end if;

  for ln in
    select * from reclamation_lignes
    where reclamation_id = rec.id and coalesce(quantite_manquante, 0) > 0
    order by created_at
  loop
    -- Chercher les restes correspondants (article + couleur)
    select coalesce(sum(quantite), 0)::int into dispo
    from restes_stock
    where lower(trim(article)) = lower(trim(ln.article))
      and lower(trim(couleur)) = lower(trim(ln.couleur))
      and quantite > 0;

    take_from_reste := least(dispo, ln.quantite_manquante);
    to_cut := ln.quantite_manquante - take_from_reste;

    -- 2a. Part disponible en reste -> décrémenter le reste + tâche MAGASIN
    if take_from_reste > 0 then
      -- Décrémenter les lignes de restes_stock correspondantes
      declare rest_need int := take_from_reste; dec int;
      begin
        for r_reste in
          select * from restes_stock
          where lower(trim(article)) = lower(trim(ln.article))
            and lower(trim(couleur)) = lower(trim(ln.couleur))
            and quantite > 0
          order by updated_at asc
          for update
        loop
          exit when rest_need <= 0;
          dec := least(r_reste.quantite, rest_need);
          update restes_stock set quantite = quantite - dec where id = r_reste.id;
          rest_need := rest_need - dec;
        end loop;
      end;

      insert into taches_jour(
        date, role_cible, assigne_a, commande_id, modele, titre, instructions,
        priorite, ordre_affichage, statut, origine, origine_note,
        type_travail, reclamation_id, created_by
      ) values (
        today_tn(), 'magasin_expedition', v_assignee_mag, rec.commande_id, ln.article,
        'Préparer et envoyer au sous-traitant : ' || ln.article || ' (' || ln.couleur || ' × ' || take_from_reste || ')',
        'Prélever ' || take_from_reste || ' pièce(s) depuis le stock Restes pour ' || coalesce(st_nom, 'sous-traitant') || '.',
        'haute', -100, 'a_faire', 'automatique', v_note,
        'reclamation_sous_traitant', rec.id, auth.uid()
      ) returning id into v_tache_id;

      insert into tache_details(tache_id, tissu_couleur, quantite_prevue, extras)
      values (
        v_tache_id, ln.couleur, take_from_reste,
        jsonb_build_object('source_reste', 'true', 'reclamation_ligne_id', ln.id::text)
      );

      mag_count := mag_count + 1;
    end if;

    -- 2b. Part manquante à couper -> tâche COUPE
    if to_cut > 0 then
      any_cut := true;
      insert into taches_jour(
        date, role_cible, assigne_a, commande_id, modele, titre, instructions,
        priorite, ordre_affichage, statut, origine, origine_note,
        type_travail, reclamation_id, created_by
      ) values (
        today_tn(), 'coupe', v_assignee_coupe, rec.commande_id, ln.article,
        'Coupe réclamation #' || rec.numero || ' : ' || ln.article || ' (' || ln.couleur || ' × ' || to_cut || ')',
        'Complément pièces manquantes pour ' || coalesce(st_nom, 'sous-traitant')
          || case when rec.client <> '' then ' · ' || rec.client else '' end,
        'haute', -100, 'a_faire', 'automatique', v_note,
        'reclamation_sous_traitant', rec.id, auth.uid()
      ) returning id into v_tache_id;

      insert into tache_details(tache_id, tissu_ref, tissu_couleur, laize_cm, fournisseur, quantite_prevue, extras)
      values (
        v_tache_id, orig_tissu, ln.couleur, orig_laize, orig_fourn, to_cut,
        jsonb_build_object('reclamation_ligne_id', ln.id::text)
      );

      coupe_count := coupe_count + 1;
    end if;

    update reclamation_lignes
       set statut_ligne = case when to_cut > 0 then 'en_coupe'::statut_ligne_reclamation else 'en_preparation'::statut_ligne_reclamation end
     where id = ln.id;
  end loop;

  update reclamations
     set statut = case when any_cut then 'en_coupe'::statut_reclamation else 'validee'::statut_reclamation end
   where id = rec.id;

  return jsonb_build_object(
    'ok', true,
    'statut', case when any_cut then 'en_coupe' else 'validee' end,
    'taches_magasin', mag_count,
    'taches_coupe', coupe_count
  );
end $$;

-- 3. Chaînage automatique spécifique aux tâches issues d'une réclamation
--    Coupe -> Étiquetage -> Magasin -> Réclamation « Prête » (notifie Étiquetage)
create or replace function reclamation_tache_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  det tache_details;
  next_role app_role;
  next_assignee uuid;
  next_id uuid;
  remaining int;
begin
  if new.reclamation_id is null then return new; end if;
  if new.statut <> 'termine' or old.statut = 'termine' then return new; end if;

  if new.role_cible = 'coupe' then
    next_role := 'etiquetage';
  elsif new.role_cible = 'etiquetage' then
    next_role := 'magasin_expedition';
  else
    next_role := null;
  end if;

  if next_role is not null and not exists (select 1 from taches_jour where tache_parent_id = new.id) then
    select default_assignee into next_assignee from regles_workflow where to_role = next_role limit 1;
    select * into det from tache_details where tache_id = new.id;

    insert into taches_jour(
      date, role_cible, assigne_a, commande_id, modele, titre, instructions,
      priorite, ordre_affichage, statut, origine, origine_note,
      tache_parent_id, type_travail, reclamation_id, created_by
    ) values (
      greatest(new.date, today_tn()),
      next_role,
      next_assignee,
      new.commande_id,
      new.modele,
      case when next_role = 'magasin_expedition'
           then 'Préparer et envoyer au sous-traitant : ' || new.modele
           else 'Étiquetage réclamation : ' || new.modele end,
      new.instructions,
      new.priorite,
      -100,
      'a_faire',
      'automatique',
      new.origine_note,
      new.id,
      'reclamation_sous_traitant',
      new.reclamation_id,
      new.created_by
    ) returning id into next_id;

    if det.tache_id is not null then
      insert into tache_details(tache_id, tissu_ref, tissu_couleur, laize_cm, fournisseur, tailles, quantite_prevue, extras)
      values (next_id, det.tissu_ref, det.tissu_couleur, det.laize_cm, det.fournisseur, det.tailles, det.quantite_prevue, det.extras);
    end if;
    return new;
  end if;

  -- Quand la dernière tâche (Magasin) est terminée, vérifier si toutes les tâches de la réclamation sont terminées
  if new.role_cible = 'magasin_expedition' then
    select count(*) into remaining
    from taches_jour
    where reclamation_id = new.reclamation_id and statut <> 'termine';

    if remaining = 0 then
      update reclamation_lignes set statut_ligne = 'prete' where reclamation_id = new.reclamation_id;
      update reclamations set statut = 'prete' where id = new.reclamation_id and statut in ('validee','en_coupe');
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_reclamation_tache_after on taches_jour;
create trigger trg_reclamation_tache_after after update on taches_jour
  for each row execute function reclamation_tache_after();

-- Empêcher le trigger générique taches_jour_after de dupliquer le chaînage des tâches réclamation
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

  -- Les tâches liées à une réclamation sont gérées par trg_reclamation_tache_after
  if new.reclamation_id is not null then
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
        origine, origine_note, tache_parent_id, echeance, type_travail, created_by
      ) values (
        greatest(new.date, today_tn()), regle.to_role, regle.default_assignee,
        new.ordre_id, new.commande_id, new.modele, new.titre, new.instructions,
        new.priorite, -100, 'a_faire', 'automatique', note_orig, new.id,
        new.echeance, new.type_travail, new.created_by
      ) returning id into next_id;

      if det.tache_id is not null then
        insert into tache_details(
          tache_id, tissu_ref, tissu_couleur, tissu_dispo_m, laize_cm,
          nb_plis, fournisseur, longueur_matelas, lot, tailles, quantite_prevue, extras
        ) values (
          next_id, det.tissu_ref, det.tissu_couleur, det.tissu_dispo_m, det.laize_cm,
          det.nb_plis, det.fournisseur, det.longueur_matelas, det.lot, det.tailles, det.quantite_prevue,
          case when new.role_cible = 'traceur'
               then coalesce(det.extras, '{}'::jsonb) || jsonb_build_object('ref_trace_tache_id', new.id::text, 'ref_trace_titre', new.titre)
               else coalesce(det.extras, '{}'::jsonb) end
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
            update ordres_production set nb_plis = coalesce(det.nb_plis, nb_plis), stage = 'coupe', status = 'a_faire', assigned_to = regle.default_assignee where id = o.id;
          elsif regle.to_role = 'etiquetage' and o.stage = 'coupe' then
            update ordres_production set stage = 'etiquetage', status = 'a_faire', assigned_to = regle.default_assignee where id = o.id;
            if not exists (select 1 from bundles where ordre_id = o.id) then
              n_b := 0;
              for r_taille in select taille, sum(quantite)::int as qte from commande_lignes where commande_id = o.commande_id and modele_id = o.modele_id group by taille order by taille loop
                reste := r_taille.qte;
                while reste > 0 loop
                  q := least(reste, 20);
                  n_b := n_b + 1;
                  insert into bundles(ordre_id, numero, taille, quantite) values (o.id, o.numero || '-B' || lpad(n_b::text, 2, '0'), r_taille.taille, q);
                  reste := reste - q;
                end loop;
              end loop;
            end if;
          elsif regle.to_role = 'semi_fini' and o.stage = 'etiquetage' then
            update ordres_production set stage = 'semi_fini', status = 'a_faire', assigned_to = regle.default_assignee where id = o.id;
          elsif regle.to_role = 'magasin_expedition' and o.stage = 'semi_fini' then
            update bundles set sous_statut = 'termine' where ordre_id = o.id and sous_statut <> 'termine';
            update ordres_production set status = 'termine' where id = o.id;
          end if;
          perform set_config('app.advancing', '', true);
        end if;
      end if;

      if regle.to_role = 'magasin_expedition' then
        perform notifier_roles(array['magasin_expedition']::app_role[], 'etape', 'Lot prêt à expédier : ' || new.titre, note_orig, '/a-expedier');
      end if;
    end if;
  end if;
  return new;
end $$;

-- 4. RPC : Relance automatique si une réclamation reste « Signalée » > 24h (configurable)
create or replace function generer_alertes_reclamations()
returns int language plpgsql security definer set search_path = public as $$
declare
  v_delai_h int;
  r record;
  n int := 0;
begin
  if my_role() is null then return 0; end if;
  select coalesce((select valeur::int from parametres_atelier where cle = 'delai_alerte_reclamation_h'), 24) into v_delai_h;

  for r in
    select rec.id, rec.numero, st.nom as st_nom, rec.created_at
    from reclamations rec
    join sous_traitants st on st.id = rec.sous_traitant_id
    where rec.statut = 'signalee'
      and rec.created_at < now() - make_interval(hours => v_delai_h)
  loop
    perform notifier_roles(
      array['admin','responsable']::app_role[],
      'reclamation',
      'Relance : Réclamation #' || r.numero || ' en attente (> ' || v_delai_h || 'h)',
      'Sous-traitant : ' || r.st_nom || ' – à valider',
      '/reclamations',
      'rec_relance:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function valider_reclamation(uuid), generer_alertes_reclamations() from public, anon;
grant execute on function valider_reclamation(uuid), generer_alertes_reclamations() to authenticated;
