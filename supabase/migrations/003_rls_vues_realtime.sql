-- =====================================================================
-- 003 – RLS, vues, Realtime
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['profiles','clients','modeles','commandes','commande_lignes','stock_matieres',
    'besoins_matiere','besoin_overrides','ordres_production','taches','bundles','historique','notifications']
  loop
    execute format('alter table %I enable row level security', t);
    -- lecture pour tout utilisateur actif connecté
    if t <> 'notifications' then
      execute format('create policy "%s_lecture" on %I for select to authenticated using (my_role() is not null)', t, t);
    end if;
  end loop;
end $$;

-- profiles
create policy profiles_lecture_soi on profiles for select to authenticated using (id = auth.uid());
create policy profiles_maj_soi on profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());   -- rôle/actif protégés par trigger
create policy profiles_admin on profiles for all to authenticated
  using (my_role() = 'admin') with check (my_role() = 'admin');

-- clients / modèles / commandes : import par commercial + management
create policy clients_ecriture on clients for insert to authenticated
  with check (my_role() in ('admin','responsable','commercial'));
create policy clients_maj on clients for update to authenticated
  using (my_role() in ('admin','responsable','commercial')) with check (my_role() in ('admin','responsable','commercial'));
create policy clients_sup on clients for delete to authenticated using (is_manager());

create policy modeles_ecriture on modeles for insert to authenticated
  with check (my_role() in ('admin','responsable','commercial'));
create policy modeles_maj on modeles for update to authenticated using (is_manager()) with check (is_manager());
create policy modeles_sup on modeles for delete to authenticated using (is_manager());

create policy commandes_ecriture on commandes for insert to authenticated
  with check (my_role() in ('admin','responsable','commercial'));
create policy commandes_maj on commandes for update to authenticated
  using (my_role() in ('admin','responsable','commercial')) with check (my_role() in ('admin','responsable','commercial'));
create policy commandes_sup on commandes for delete to authenticated using (is_manager());

-- lignes : insertion (import) commercial/management ; mise à jour : seul "expédié" pour commercial + magasin (trigger)
create policy lignes_ecriture on commande_lignes for insert to authenticated
  with check (my_role() in ('admin','responsable','commercial'));
create policy lignes_maj on commande_lignes for update to authenticated
  using (my_role() in ('admin','responsable','commercial','magasin_expedition'))
  with check (my_role() in ('admin','responsable','commercial','magasin_expedition'));
create policy lignes_sup on commande_lignes for delete to authenticated using (is_manager());

-- besoins & stock
create policy besoins_ecriture on besoins_matiere for all to authenticated
  using (is_manager()) with check (is_manager());
create policy overrides_ecriture on besoin_overrides for all to authenticated
  using (is_manager()) with check (is_manager());
create policy stock_ecriture on stock_matieres for all to authenticated
  using (my_role() in ('admin','responsable','magasin_expedition'))
  with check (my_role() in ('admin','responsable','magasin_expedition'));

-- ordres : management complet ; ouvriers : uniquement leurs ordres à leur étape (colonnes limitées par trigger)
create policy ordres_gestion on ordres_production for all to authenticated
  using (is_manager()) with check (is_manager());
create policy ordres_ouvrier_maj on ordres_production for update to authenticated
  using (my_role() = stage_role(stage) and assigned_to = auth.uid())
  with check (my_role() = stage_role(stage) and assigned_to = auth.uid());

-- taches & historique : alimentés par triggers uniquement (lecture seule côté client)

-- bundles : création via RPC generer_bundles ; sous-statut modifiable par semi-fini / management
create policy bundles_gestion on bundles for all to authenticated
  using (is_manager()) with check (is_manager());
create policy bundles_semi_fini on bundles for update to authenticated
  using (my_role() = 'semi_fini') with check (my_role() = 'semi_fini');

-- notifications : chacun les siennes
create policy notif_lecture on notifications for select to authenticated using (user_id = auth.uid());
create policy notif_maj on notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notif_sup on notifications for delete to authenticated using (user_id = auth.uid());

-- ---------- vues (security_invoker : la RLS de l'utilisateur s'applique) ----------
create or replace view a_expedier with (security_invoker = true) as
select l.id, l.commande_id, c.reference, cl.nom as client, c.date_livraison,
       m.code as modele_code, m.nom as modele_nom, l.taille, l.couleur, l.quantite,
       coalesce(c.date_livraison < today_tn(), false) as en_retard
from commande_lignes l
join commandes c on c.id = l.commande_id
join clients cl on cl.id = c.client_id
join modeles m on m.id = l.modele_id
where not l.expedie;

create or replace view file_coupe with (security_invoker = true) as
select o.id, o.numero, o.commande_id, c.reference, cl.nom as client, m.code as modele_code, m.nom as modele_nom,
       o.quantite, o.nb_plis, o.status, o.priority, o.rang, o.due_date, o.assigned_to,
       p.full_name as assigne_nom,
       row_number() over (order by priorite_ordre(o.priority), o.rang, o.due_date nulls last, o.created_at) as position
from ordres_production o
join commandes c on c.id = o.commande_id
join clients cl on cl.id = c.client_id
join modeles m on m.id = o.modele_id
left join profiles p on p.id = o.assigned_to
where o.stage = 'coupe'
order by position;

create or replace view tableau_de_bord_equipe with (security_invoker = true) as
select p.id as user_id, p.full_name, p.role,
       count(t.id) as total,
       count(t.id) filter (where t.status = 'a_faire') as a_faire,
       count(t.id) filter (where t.status = 'en_cours') as en_cours,
       count(t.id) filter (where t.status = 'termine') as termine,
       count(t.id) filter (where t.status = 'bloque') as bloque
from profiles p
left join taches t on t.assigned_to = p.id
where p.actif and p.role not in ('admin')
group by p.id, p.full_name, p.role;

-- ---------- Realtime ----------
alter publication supabase_realtime add table commande_lignes, ordres_production, bundles, notifications, taches, stock_matieres;
