-- =====================================================================
-- 024 – Migration des rôles, routing Broderie/DTF, réservations stock,
--       chaîne de production et mise à jour RLS
-- =====================================================================

-- 1. Migrer magasin_expedition -> responsable_stock dans toutes les tables
update profiles set role = 'responsable_stock' where role = 'magasin_expedition';

insert into user_roles (user_id, role)
select user_id, 'responsable_stock'::app_role
from user_roles
where role = 'magasin_expedition'
on conflict do nothing;

delete from user_roles where role = 'magasin_expedition';

update taches_jour set role_cible = 'responsable_stock' where role_cible = 'magasin_expedition';
update tache_modeles set role_cible = 'responsable_stock' where role_cible = 'magasin_expedition';

update regles_workflow set to_role = 'responsable_stock' where to_role = 'magasin_expedition';
update regles_workflow set from_role = 'responsable_stock' where from_role = 'magasin_expedition';

-- Ajouter la règle Picage -> Machine Broderie
insert into regles_workflow(from_role, to_role, actif, ordre_etape)
values ('responsable_picage', 'responsable_broderie', true, 6)
on conflict (from_role) do update set to_role = 'responsable_broderie', actif = true;

-- 2. Ajouter chaine_production sur commandes (R&D, Chaîne Express, Chaîne 1, Chaîne 2)
alter table commandes add column if not exists chaine_production text;

-- 3. Table reservations_stock ("Réservation produit existant")
create table if not exists reservations_stock (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid references commandes(id) on delete set null,
  article text not null,
  couleur text not null default '',
  taille text not null default '',
  quantite int not null default 1 check (quantite > 0),
  statut text not null default 'reservee',
  remarque text not null default '',
  date_reservation date not null default ((now() at time zone 'Africa/Tunis')::date),
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_reservations_stock_commande on reservations_stock(commande_id);
create index if not exists idx_reservations_stock_date on reservations_stock(date_reservation);

drop trigger if exists trg_reservations_stock_updated_at on reservations_stock;
create trigger trg_reservations_stock_updated_at
  before update on reservations_stock
  for each row execute function set_updated_at();

alter table reservations_stock enable row level security;

drop policy if exists reservations_stock_select on reservations_stock;
create policy reservations_stock_select on reservations_stock for select to authenticated
  using (my_role() is not null);

drop policy if exists reservations_stock_write on reservations_stock;
create policy reservations_stock_write on reservations_stock for all to authenticated
  using (has_any_role(array['admin','responsable','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','responsable_stock']::app_role[]));

grant select, insert, update, delete on reservations_stock to authenticated;

do $$
begin
  alter publication supabase_realtime add table reservations_stock;
exception when duplicate_object then null;
end $$;

-- 4. Mettre à jour role_label_fr
create or replace function role_label_fr(r app_role) returns text language sql immutable as $$
  select case r
    when 'modeliste' then 'Modéliste'
    when 'traceur' then 'Traçage'
    when 'matelassage' then 'Matelassage'
    when 'coupe' then 'Coupe'
    when 'etiquetage' then 'Étiquetage'
    when 'semi_fini' then 'Semi-fini'
    when 'magasin_expedition' then 'Responsable Stock'
    when 'responsable_stock' then 'Responsable Stock'
    when 'responsable_impression' then 'Responsable Impression'
    when 'responsable_picage' then 'Responsable Picage'
    when 'responsable_broderie' then 'Responsable Machine Broderie'
    when 'commercial' then 'Commercial'
    when 'responsable' then 'Responsable'
    when 'admin' then 'Administrateur'
  end
$$;

-- 5. Mettre à jour taches_jour_after() pour le routing Broderie / DTF / Parallèle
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
  v_marquage text;
  v_prod_fini boolean;
  v_has_broderie boolean;
  v_has_dtf boolean;
  v_other_pending boolean;
  v_perso_pending boolean;
  v_etiq_done boolean;
  v_link text;
begin
  v_link := case new.role_cible
    when 'traceur' then '/etape/traceur'
    when 'modeliste' then '/etape/modeliste'
    when 'responsable_impression' then '/etape/impression'
    when 'responsable_picage' then '/etape/picage'
    when 'responsable_broderie' then '/etape/broderie'
    when 'responsable_stock' then '/a-expedier'
    else '/ma-journee'
  end;

  if tg_op = 'INSERT' then
    perform log_histo('tache_jour', new.id, new.ordre_id, 'creation', 'role/statut', null, new.role_cible || ' / ' || new.statut);
    if new.assigne_a is not null then
      perform notifier(
        new.assigne_a,
        case when new.origine = 'automatique' then 'auto_tache' else 'assignation' end,
        case when new.origine = 'automatique' then 'Nouvelle tâche auto : ' || new.titre else 'Tâche assignée : ' || new.titre end,
        coalesce(nullif(new.origine_note, ''), 'Plan du ' || to_char(new.date, 'DD/MM/YYYY')),
        v_link
      );
    else
      perform notifier_roles(
        array[new.role_cible],
        case when new.origine = 'automatique' then 'auto_tache' else 'etape' end,
        case when new.origine = 'automatique' then 'Nouvelle tâche auto (' || role_label_fr(new.role_cible) || ')' else 'Nouvelle tâche à prendre' end,
        new.titre || case when new.origine_note <> '' then ' · ' || new.origine_note else '' end,
        v_link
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
        'Plan du ' || to_char(new.date, 'DD/MM/YYYY'), v_link);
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
    select * into det from tache_details where tache_id = new.id;
    v_marquage := lower(coalesce(det.extras->>'type_marquage', ''));
    v_prod_fini := coalesce(det.extras->>'produit_fini', '') = '1';
    v_has_broderie := position('broderie' in v_marquage) > 0;
    v_has_dtf := position('dtf' in v_marquage) > 0 or position('impression' in v_marquage) > 0;

    if new.commande_id is not null then
      select reference into cmd_ref from commandes where id = new.commande_id;
    end if;

    -- Quand Coupe se termine sur une commande DTF (hors produit fini) : signaler à Impression que c'est prêt pour Presse
    if new.role_cible = 'coupe' and new.commande_id is not null and v_has_dtf and not v_prod_fini then
      update tache_details td
         set extras = coalesce(td.extras, '{}'::jsonb) || jsonb_build_object('coupe_terminee', '1')
        from taches_jour tj
       where td.tache_id = tj.id
         and tj.commande_id = new.commande_id
         and tj.role_cible = 'responsable_impression';

      perform notifier_roles(
        array['responsable_impression']::app_role[],
        'etape',
        'Coupe terminée → Prêt pour Presse DTF : ' || new.titre,
        coalesce('Commande ' || cmd_ref, 'Pièces coupées disponibles pour presse'),
        '/etape/impression'
      );
    end if;

    -- Quand Broderie ou Impression se termine : vérifier si les DEUX branches sont terminées (si Broderie + DTF)
    if new.role_cible in ('responsable_broderie', 'responsable_impression') and new.commande_id is not null then
      select exists (
        select 1 from taches_jour
        where commande_id = new.commande_id
          and role_cible in ('responsable_picage', 'responsable_broderie', 'responsable_impression')
          and statut <> 'termine'
      ) into v_other_pending;

      if not v_other_pending then
        -- Vérifier si étiquetage est déjà terminé (ou si c'est un produit fini) pour avancer vers Responsable Stock
        select (
          v_prod_fini
          or not exists (select 1 from taches_jour where commande_id = new.commande_id and role_cible = 'etiquetage')
          or exists (select 1 from taches_jour where commande_id = new.commande_id and role_cible = 'etiquetage' and statut = 'termine')
        ) into v_etiq_done;

        if v_etiq_done and not exists (
          select 1 from taches_jour
          where commande_id = new.commande_id and role_cible = 'responsable_stock'
        ) then
          insert into taches_jour(
            date, role_cible, assigne_a, ordre_id, commande_id, modele,
            titre, instructions, priorite, ordre_affichage, statut,
            origine, origine_note, tache_parent_id, echeance, created_by
          ) values (
            greatest(new.date, today_tn()),
            'responsable_stock',
            (select default_assignee from regles_workflow where to_role = 'responsable_stock' limit 1),
            new.ordre_id,
            new.commande_id,
            new.modele,
            new.titre,
            new.instructions,
            new.priorite,
            -100,
            'a_faire',
            'automatique',
            'Personnalisation terminée' || case when cmd_ref is not null then ' · ' || cmd_ref else '' end,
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
              det.quantite_prevue, coalesce(det.extras, '{}'::jsonb)
            );
          end if;

          insert into task_images(tache_id, modele_id, commande_id, source, url, titre, produit_url)
          select next_id, modele_id, commande_id, source, url, titre, produit_url
          from task_images where tache_id = new.id;
        end if;
      end if;
      return new;
    end if;

    -- Enchaînement standard via regles_workflow
    select * into regle from regles_workflow where from_role = new.role_cible and actif = true;
    if found and not exists (select 1 from taches_jour where tache_parent_id = new.id) then
      -- Si étiquetage se termine mais qu'une branche personnalisation (Broderie/DTF) n'est pas encore terminée,
      -- on attend la fin des branches personnalisation avant de créer la tâche Responsable Stock.
      if new.role_cible = 'etiquetage' and regle.to_role = 'responsable_stock' and new.commande_id is not null then
        select exists (
          select 1 from taches_jour
          where commande_id = new.commande_id
            and role_cible in ('responsable_picage', 'responsable_broderie', 'responsable_impression')
            and statut <> 'termine'
        ) into v_perso_pending;

        if v_perso_pending then
          return new;
        end if;
      end if;

      note_orig := 'Créée après ' || role_label_fr(new.role_cible)
        || case when cmd_ref is not null then ' de la commande ' || cmd_ref else '' end;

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
            when new.role_cible = 'responsable_picage' then
              coalesce(det.extras, '{}'::jsonb) || jsonb_build_object('ref_picage_tache_id', new.id::text)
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
          elsif regle.to_role = 'responsable_stock' and o.stage in ('etiquetage', 'semi_fini') then
            update bundles set sous_statut = 'termine' where ordre_id = o.id and sous_statut <> 'termine';
            update ordres_production set status = 'termine' where id = o.id;
          end if;
          perform set_config('app.advancing', '', true);
        end if;
      end if;

      if regle.to_role = 'responsable_stock' then
        perform notifier_roles(
          array['responsable_stock']::app_role[],
          'etape',
          'Lot prêt à livrer : ' || new.titre,
          note_orig,
          '/a-expedier'
        );
      end if;
    end if;
  end if;

  return new;
end $$;

-- 6. Mettre à jour les politiques RLS (taches_jour, tache_details, task_images, commandes, etc.)

-- taches_jour : lecture élargie pour suivi commande & besoins inter-étapes
drop policy if exists taches_jour_worker_select on taches_jour;
create policy taches_jour_worker_select on taches_jour for select to authenticated
  using (
    my_role() is not null and (
      assigne_a = (select auth.uid())
      or (assigne_a is null and has_role(role_cible))
      or (has_role('modeliste') and role_cible = 'modeliste')
      or (has_role('traceur') and role_cible = 'traceur')
      or (has_role('matelassage') and role_cible in ('matelassage', 'traceur'))
      or (has_role('etiquetage') and role_cible in ('etiquetage', 'coupe', 'responsable_picage', 'responsable_broderie', 'responsable_impression'))
      or (has_role('responsable_impression') and role_cible in ('responsable_impression', 'coupe'))
      or (has_role('responsable_picage') and role_cible = 'responsable_picage')
      or (has_role('responsable_broderie') and role_cible in ('responsable_broderie', 'responsable_picage'))
      or has_role('responsable_stock')
      or has_role('commercial')
    )
  );

drop policy if exists taches_jour_commercial_select on taches_jour;

drop policy if exists taches_jour_commercial_insert on taches_jour;
create policy taches_jour_commercial_insert on taches_jour for insert to authenticated
  with check (
    has_role('commercial')
    and role_cible in ('modeliste', 'traceur', 'responsable_picage', 'responsable_impression')
  );

-- Traceur peut ajouter un tracé supplémentaire pour une commande
drop policy if exists taches_jour_traceur_insert on taches_jour;
create policy taches_jour_traceur_insert on taches_jour for insert to authenticated
  with check (has_role('traceur') and role_cible = 'traceur');

-- tache_details : lecture alignée sur taches_jour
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
        or (has_role('matelassage') and t.role_cible in ('matelassage', 'traceur'))
        or (has_role('etiquetage') and t.role_cible in ('etiquetage', 'coupe', 'responsable_picage', 'responsable_broderie', 'responsable_impression'))
        or (has_role('responsable_impression') and t.role_cible in ('responsable_impression', 'coupe'))
        or (has_role('responsable_picage') and t.role_cible = 'responsable_picage')
        or (has_role('responsable_broderie') and t.role_cible in ('responsable_broderie', 'responsable_picage'))
        or has_role('responsable_stock')
        or has_role('commercial')
      )
  ));

drop policy if exists tache_details_traceur_insert on tache_details;
create policy tache_details_traceur_insert on tache_details for insert to authenticated
  with check (
    has_role('traceur') and exists (
      select 1 from taches_jour t where t.id = tache_details.tache_id and t.role_cible = 'traceur'
    )
  );

-- commandes : Étiquetage peut aussi mettre à jour la chaîne de production, Responsable Stock aussi
drop policy if exists commandes_maj on commandes;
create policy commandes_maj on commandes for update to authenticated
  using (has_any_role(array['admin','responsable','commercial','etiquetage','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','commercial','etiquetage','responsable_stock']::app_role[]));

-- commande_lignes : remplacer magasin_expedition par responsable_stock
drop policy if exists lignes_maj on commande_lignes;
create policy lignes_maj on commande_lignes for update to authenticated
  using (has_any_role(array['admin','responsable','commercial','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','commercial','responsable_stock']::app_role[]));

-- stock_matieres : responsable_stock
drop policy if exists stock_ecriture on stock_matieres;
create policy stock_ecriture on stock_matieres for all to authenticated
  using (has_any_role(array['admin','responsable','responsable_stock']::app_role[]))
  with check (has_any_role(array['admin','responsable','responsable_stock']::app_role[]));

-- besoin_overrides : responsable_stock peut aussi calculer / ajuster les besoins
drop policy if exists overrides_ecriture on besoin_overrides;
create policy overrides_ecriture on besoin_overrides for all to authenticated
  using (has_any_role(array['admin','responsable','responsable_stock','traceur']::app_role[]))
  with check (has_any_role(array['admin','responsable','responsable_stock','traceur']::app_role[]));

-- restes_stock : responsable_stock
drop policy if exists restes_write on restes_stock;
create policy restes_write on restes_stock for all to authenticated
  using (has_any_role(array['admin','responsable','responsable_stock','etiquetage']::app_role[]))
  with check (has_any_role(array['admin','responsable','responsable_stock','etiquetage']::app_role[]));

-- reclamations : retirer commercial et magasin_expedition, ajouter responsable_stock
drop policy if exists reclamations_insert on reclamations;
create policy reclamations_insert on reclamations for insert to authenticated
  with check (has_any_role(array['admin','responsable','etiquetage','responsable_stock']::app_role[]));

drop policy if exists reclamation_lignes_insert on reclamation_lignes;
create policy reclamation_lignes_insert on reclamation_lignes for insert to authenticated
  with check (has_any_role(array['admin','responsable','etiquetage','responsable_stock']::app_role[]));

-- 7. Mettre à jour valider_reclamation et generer_alertes_plan_jour (magasin_expedition -> responsable_stock)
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
      array['admin','responsable','responsable_stock']::app_role[],
      'stock',
      'Tissu insuffisant : ' || coalesce(nullif(r.tissu_ref, ''), r.titre),
      'Disponible ' || r.tissu_dispo_m || ' m < estimé ' || r.conso || ' m',
      '/plan-du-jour',
      'tissu_court:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;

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
      '/suivi-commandes',
      'liv_risque:' || r.id || ':' || today_tn()
    );
    n := n + 1;
  end loop;

  return n;
end $$;
