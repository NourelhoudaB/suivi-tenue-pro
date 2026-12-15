-- =====================================================================
-- 002 – Logique métier : helpers, machine à états, audit, notifications, RPC
-- =====================================================================

-- ---------- helpers ----------
create or replace function my_role() returns app_role
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and actif
$$;

create or replace function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','responsable'), false)
$$;

create or replace function today_tn() returns date language sql stable as $$
  select (now() at time zone 'Africa/Tunis')::date
$$;

create or replace function stage_suivante(s etape) returns etape language sql immutable as $$
  select case s when 'matelassage' then 'coupe'::etape
                when 'coupe' then 'etiquetage'::etape
                when 'etiquetage' then 'semi_fini'::etape
                else null end
$$;

create or replace function stage_role(s etape) returns app_role language sql immutable as $$
  select s::text::app_role
$$;

create or replace function priorite_ordre(p priorite) returns int language sql immutable as $$
  select case p when 'haute' then 1 when 'normale' then 2 else 3 end
$$;

create or replace function notifier(p_user uuid, p_type text, p_titre text, p_msg text, p_lien text, p_cle text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then return; end if;
  insert into notifications(user_id, type, titre, message, lien, cle)
  values (p_user, p_type, p_titre, p_msg, p_lien, p_cle)
  on conflict do nothing;
end $$;

create or replace function notifier_roles(p_roles app_role[], p_type text, p_titre text, p_msg text, p_lien text, p_cle text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from profiles where actif and role = any(p_roles) loop
    perform notifier(r.id, p_type, p_titre, p_msg, p_lien,
                     case when p_cle is null then null else p_cle end);
  end loop;
end $$;

create or replace function log_histo(p_entite text, p_id uuid, p_ordre uuid, p_action text, p_champ text, p_old text, p_new text)
returns void language sql security definer set search_path = public as $$
  insert into historique(entite, entite_id, ordre_id, action, champ, ancienne_valeur, nouvelle_valeur)
  values (p_entite, p_id, p_ordre, p_action, p_champ, p_old, p_new)
$$;

-- ---------- profiles : seul un admin change rôle / activation ----------
create or replace function profiles_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(my_role() <> 'admin', true)
     and (new.role is distinct from old.role or new.actif is distinct from old.actif) then
    raise exception 'Seul un administrateur peut modifier le rôle ou l''activation';
  end if;
  return new;
end $$;
create trigger trg_profiles_guard before update on profiles for each row execute function profiles_guard();

create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Le rôle n'est JAMAIS lu depuis les metadata (modifiables à l'inscription).
  insert into profiles(id, full_name) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

-- ---------- commande_lignes : tique-tique expédié ----------
create or replace function lignes_before() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_manager() then
    if (new.commande_id, new.modele_id, new.taille, new.couleur, new.quantite)
       is distinct from (old.commande_id, old.modele_id, old.taille, old.couleur, old.quantite) then
      raise exception 'Seul l''état expédié peut être modifié';
    end if;
  end if;
  if new.expedie is distinct from old.expedie then
    new.expedie_at := case when new.expedie then now() end;
    new.expedie_by := case when new.expedie then auth.uid() end;
  end if;
  return new;
end $$;
create trigger trg_lignes_before before update on commande_lignes for each row execute function lignes_before();

create or replace function lignes_after() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.expedie is distinct from old.expedie then
    perform log_histo('commande_ligne', new.id, null, 'expedition', 'expedie', old.expedie::text, new.expedie::text);
    -- statut de la commande déduit de l'expédition
    if not exists (select 1 from commande_lignes where commande_id = new.commande_id and not expedie) then
      update commandes set statut = 'termine' where id = new.commande_id and statut <> 'termine';
    elsif new.expedie then
      update commandes set statut = 'en_cours' where id = new.commande_id and statut = 'a_faire';
    end if;
  end if;
  return new;
end $$;
create trigger trg_lignes_after after update on commande_lignes for each row execute function lignes_after();

-- ---------- ordres_production : machine à états ----------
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

  -- hors passage automatique :
  if new.stage is distinct from old.stage then
    raise exception 'L''étape ne peut pas être modifiée manuellement (passage automatique à la fin de l''étape)';
  end if;

  if auth.uid() is not null and not is_manager() then
    if (new.commande_id, new.modele_id, new.priority, new.rang, new.assigned_to, new.due_date, new.quantite)
       is distinct from (old.commande_id, old.modele_id, old.priority, old.rang, old.assigned_to, old.due_date, old.quantite) then
      raise exception 'Vous pouvez seulement changer le statut (et les plis)';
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
create trigger trg_ordres_before before insert or update on ordres_production
  for each row execute function ordres_before();

create or replace function ordres_after() returns trigger language plpgsql security definer set search_path = public as $$
declare lbl text;
begin
  lbl := new.numero;
  if tg_op = 'INSERT' then
    insert into taches(ordre_id, stage, status, assigned_to, priority, due_date)
    values (new.id, new.stage, new.status, new.assigned_to, new.priority, new.due_date)
    on conflict (ordre_id, stage) do nothing;
    perform log_histo('ordre', new.id, new.id, 'creation', 'stage/status', null, new.stage || ' / ' || new.status);
    perform notifier_roles(array[stage_role(new.stage)], 'etape', 'Nouvel ordre ' || lbl, 'Un ordre est disponible à votre étape.', '/taches');
    if new.assigned_to is not null then
      perform notifier(new.assigned_to, 'assignation', 'Ordre assigné : ' || lbl, 'Étape : ' || new.stage::text, '/taches');
    end if;
    return new;
  end if;

  if new.status is distinct from old.status or new.stage is distinct from old.stage then
    perform log_histo('ordre', new.id, new.id, 'statut', 'stage/status',
                      old.stage || ' / ' || old.status, new.stage || ' / ' || new.status);
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    perform log_histo('ordre', new.id, new.id, 'assignation', 'assigned_to', old.assigned_to::text, new.assigned_to::text);
    perform notifier(new.assigned_to, 'assignation', 'Ordre assigné : ' || lbl, 'Étape : ' || new.stage::text, '/taches');
  end if;
  if new.nb_plis is distinct from old.nb_plis then
    perform log_histo('ordre', new.id, new.id, 'plis', 'nb_plis', old.nb_plis::text, new.nb_plis::text);
  end if;
  if new.priority is distinct from old.priority then
    perform log_histo('ordre', new.id, new.id, 'priorite', 'priority', old.priority::text, new.priority::text);
  end if;

  -- synchronise la tâche de l'étape courante
  insert into taches(ordre_id, stage, status, assigned_to, priority, due_date,
                     started_at, finished_at)
  values (new.id, new.stage, new.status, new.assigned_to, new.priority, new.due_date,
          case when new.status = 'en_cours' then now() end,
          case when new.status = 'termine' then now() end)
  on conflict (ordre_id, stage) do update set
    status = excluded.status,
    assigned_to = excluded.assigned_to,
    priority = excluded.priority,
    due_date = excluded.due_date,
    started_at = coalesce(taches.started_at, excluded.started_at),
    finished_at = case when excluded.status = 'termine' then coalesce(taches.finished_at, now()) else null end;

  if new.stage is distinct from old.stage then
    perform notifier_roles(array[stage_role(new.stage)], 'etape', 'Ordre ' || lbl || ' prêt',
                           'L''ordre arrive à l''étape ' || new.stage::text, '/taches');
  end if;

  -- passage automatique à l'étape suivante
  if new.status = 'termine' and old.status is distinct from 'termine'
     and new.stage = old.stage and new.stage <> 'semi_fini' then
    perform set_config('app.advancing', '1', true);
    update ordres_production
       set stage = stage_suivante(new.stage), status = 'a_faire', assigned_to = null
     where id = new.id;
    perform set_config('app.advancing', '', true);
  end if;
  return new;
end $$;
create trigger trg_ordres_after after insert or update on ordres_production
  for each row execute function ordres_after();

-- ---------- bundles ----------
create or replace function bundles_before() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_manager() then
    if (new.ordre_id, new.numero, new.taille, new.quantite) is distinct from (old.ordre_id, old.numero, old.taille, old.quantite) then
      raise exception 'Seul le sous-statut peut être modifié';
    end if;
  end if;
  if new.sous_statut is distinct from old.sous_statut
     and not exists (select 1 from ordres_production where id = new.ordre_id and stage = 'semi_fini') then
    raise exception 'L''ordre n''est pas encore en semi-fini';
  end if;
  return new;
end $$;
create trigger trg_bundles_before before update on bundles for each row execute function bundles_before();

create or replace function bundles_after() returns trigger language plpgsql security definer set search_path = public as $$
declare n_total int; n_term int; n_pret int; o ordres_production;
begin
  if new.sous_statut is distinct from old.sous_statut then
    perform log_histo('bundle', new.id, new.ordre_id, 'sous_statut', 'sous_statut', old.sous_statut::text, new.sous_statut::text);
    select * into o from ordres_production where id = new.ordre_id;
    select count(*), count(*) filter (where sous_statut = 'termine'), count(*) filter (where sous_statut = 'pret')
      into n_total, n_term, n_pret from bundles where ordre_id = new.ordre_id;
    perform set_config('app.advancing', '1', true);
    if n_term = n_total and o.status <> 'termine' then
      update ordres_production set status = 'termine' where id = o.id;
    elsif n_pret < n_total and o.status = 'a_faire' then
      update ordres_production set status = 'en_cours' where id = o.id;
    end if;
    perform set_config('app.advancing', '', true);
  end if;
  return new;
end $$;
create trigger trg_bundles_after after update on bundles for each row execute function bundles_after();

-- ---------- stock : alerte de rupture ----------
create or replace function stock_after() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stock_dispo < new.seuil_alerte
     and (tg_op = 'INSERT' or old.stock_dispo >= old.seuil_alerte) then
    perform notifier_roles(array['admin','responsable','magasin_expedition']::app_role[], 'stock',
      'Rupture : ' || new.nom, 'Stock ' || new.stock_dispo || ' ' || new.unite || ' < seuil ' || new.seuil_alerte, '/besoin');
  end if;
  return new;
end $$;
create trigger trg_stock_after after insert or update of stock_dispo on stock_matieres
  for each row execute function stock_after();

-- ---------- RPC ----------
-- Génère les bundles (tickets) d'un ordre à l'étape étiquetage, par taille.
create or replace function generer_bundles(p_ordre uuid, p_par_bundle int default 20)
returns int language plpgsql security definer set search_path = public as $$
declare o ordres_production; n int := 0; r record; reste int; q int;
begin
  if p_par_bundle < 1 then raise exception 'Taille de bundle invalide'; end if;
  select * into o from ordres_production where id = p_ordre for update;
  if not found then raise exception 'Ordre introuvable'; end if;
  if not (is_manager() or (my_role() = 'etiquetage' and o.assigned_to = auth.uid())) then
    raise exception 'Non autorisé';
  end if;
  if o.stage <> 'etiquetage' then raise exception 'L''ordre n''est pas à l''étape étiquetage'; end if;
  if exists (select 1 from bundles where ordre_id = p_ordre) then raise exception 'Tickets déjà générés'; end if;
  for r in select taille, sum(quantite)::int as qte from commande_lignes
           where commande_id = o.commande_id and modele_id = o.modele_id group by taille order by taille loop
    reste := r.qte;
    while reste > 0 loop
      q := least(reste, p_par_bundle);
      n := n + 1;
      insert into bundles(ordre_id, numero, taille, quantite)
      values (p_ordre, o.numero || '-B' || lpad(n::text, 2, '0'), r.taille, q);
      reste := reste - q;
    end loop;
  end loop;
  perform log_histo('ordre', p_ordre, p_ordre, 'bundles', 'bundles', null, n::text);
  return n;
end $$;

-- Déplace un ordre dans la file de coupe (-1 = monter, +1 = descendre)
create or replace function deplacer_coupe(p_ordre uuid, p_dir int)
returns void language plpgsql security definer set search_path = public as $$
declare ids uuid[]; pos int; tgt int; tmp uuid; prio priorite; i int;
begin
  if not is_manager() then raise exception 'Non autorisé'; end if;
  select array_agg(id order by priorite_ordre(priority), rang, due_date nulls last, created_at)
    into ids from ordres_production where stage = 'coupe';
  pos := array_position(ids, p_ordre);
  tgt := pos + p_dir;
  if pos is null or tgt < 1 or tgt > array_length(ids, 1) then return; end if;
  select priority into prio from ordres_production where id = ids[tgt];
  tmp := ids[pos]; ids[pos] := ids[tgt]; ids[tgt] := tmp;
  update ordres_production set priority = prio where id = p_ordre and priority <> prio;
  for i in 1 .. array_length(ids, 1) loop
    update ordres_production set rang = i where id = ids[i];
  end loop;
end $$;

-- Alertes : lignes non expédiées après la date de livraison (1 alerte / commande / jour / personne)
create or replace function generer_alertes_retard() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if my_role() is null then return 0; end if;
  for r in
    select c.id, c.reference, c.date_livraison, count(*) as nb
    from commandes c join commande_lignes l on l.commande_id = c.id
    where not l.expedie and c.date_livraison < today_tn()
    group by c.id
  loop
    perform notifier_roles(array['commercial','magasin_expedition','responsable','admin']::app_role[], 'retard',
      'Retard d''expédition : ' || r.reference,
      r.nb || ' ligne(s) non expédiée(s), livraison prévue le ' || to_char(r.date_livraison, 'DD/MM/YYYY'),
      '/commandes/' || r.id, 'retard:' || r.id || ':' || today_tn());
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function generer_bundles(uuid, int), deplacer_coupe(uuid, int), generer_alertes_retard() from public, anon;
grant execute on function generer_bundles(uuid, int), deplacer_coupe(uuid, int), generer_alertes_retard() to authenticated;
revoke all on function notifier(uuid, text, text, text, text, text), notifier_roles(app_role[], text, text, text, text, text),
  log_histo(text, uuid, uuid, text, text, text, text) from public, anon, authenticated;
