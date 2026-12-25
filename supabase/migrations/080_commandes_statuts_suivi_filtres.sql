-- =====================================================================
-- 080 – Statuts de suivi commande (traitement & livraison) + filtres
--       Accessibles en lecture/modification pour :
--       admin, responsable, ordo, commercial, responsable_stock, graphiste
-- =====================================================================

alter table public.commandes
  add column if not exists statut_commercial text null,
  add column if not exists statut_livraison text null;

alter table public.commandes
  drop constraint if exists commandes_statut_commercial_check;
alter table public.commandes
  add constraint commandes_statut_commercial_check
  check (
    statut_commercial is null or statut_commercial in (
      'injoignable',
      'a_preparer',
      'rupture_stock',
      're_conception',
      'broderie',
      'personnaliser',
      'recuperation',
      'a_confirmer',
      'rupture_stock_traite'
    )
  );

alter table public.commandes
  drop constraint if exists commandes_statut_livraison_check;
alter table public.commandes
  add constraint commandes_statut_livraison_check
  check (
    statut_livraison is null or statut_livraison in (
      'en_preparation',
      'prepare',
      'en_livraison',
      'livree',
      'retour'
    )
  );

create index if not exists idx_commandes_statut_commercial
  on public.commandes (statut_commercial)
  where statut_commercial is not null;

create index if not exists idx_commandes_statut_livraison
  on public.commandes (statut_livraison)
  where statut_livraison is not null;

-- Étendre le trigger d'audit sur commandes pour tracer les changements de statut
create or replace function public.trg_commandes_audit_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.date_livraison is distinct from old.date_livraison then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'date_livraison', coalesce(old.date_livraison::text, '—'), coalesce(new.date_livraison::text, '—'), auth.uid());
  end if;
  if new.notes is distinct from old.notes then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'notes', coalesce(left(old.notes, 200), '—'), coalesce(left(new.notes, 200), '—'), auth.uid());
  end if;
  if new.commercial_nom is distinct from old.commercial_nom then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'commercial_nom', coalesce(old.commercial_nom, '—'), coalesce(new.commercial_nom, '—'), auth.uid());
  end if;
  if new.suivi_par is distinct from old.suivi_par then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'suivi_par', coalesce(nullif(old.suivi_par, ''), '—'), coalesce(nullif(new.suivi_par, ''), '—'), auth.uid());
  end if;
  if new.est_urgent is distinct from old.est_urgent then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'est_urgent', case when old.est_urgent then 'Urgent' else 'Normal' end, case when new.est_urgent then 'Urgent' else 'Normal' end, auth.uid());
  end if;
  if new.statut_commercial is distinct from old.statut_commercial then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'statut_commercial', coalesce(old.statut_commercial, '—'), coalesce(new.statut_commercial, '—'), auth.uid());
  end if;
  if new.statut_livraison is distinct from old.statut_livraison then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'statut_livraison', coalesce(old.statut_livraison, '—'), coalesce(new.statut_livraison, '—'), auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_commandes_audit_update_after on public.commandes;
create trigger trg_commandes_audit_update_after
  after update of date_livraison, notes, commercial_nom, suivi_par, est_urgent, statut_commercial, statut_livraison on public.commandes
  for each row execute function public.trg_commandes_audit_update();

-- RPC dédiée permettant à Commercial, Admin, Responsable, Ordo, Stock et Graphiste
-- de mettre à jour uniquement les statuts de suivi sans ouvrir l'édition complète.
create or replace function public.update_commande_suivi_statuts(
  p_commande_id uuid,
  p_statut_commercial text default null,
  p_statut_livraison text default null,
  p_update_commercial boolean default false,
  p_update_livraison boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_comm text := nullif(trim(coalesce(p_statut_commercial, '')), '');
  v_clean_livr text := nullif(trim(coalesce(p_statut_livraison, '')), '');
begin
  if not has_any_role(array['admin', 'responsable', 'ordo', 'commercial', 'graphiste', 'responsable_stock']::app_role[]) then
    raise exception 'Permission refusée : rôle non autorisé à modifier les statuts de suivi.';
  end if;

  update public.commandes
     set statut_commercial = case when p_update_commercial then v_clean_comm else statut_commercial end,
         statut_livraison  = case when p_update_livraison  then v_clean_livr else statut_livraison  end
   where id = p_commande_id;
end;
$$;

revoke all on function public.update_commande_suivi_statuts(uuid, text, text, boolean, boolean) from public, anon;
grant execute on function public.update_commande_suivi_statuts(uuid, text, text, boolean, boolean) to authenticated;
