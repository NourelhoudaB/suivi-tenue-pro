-- =====================================================================
-- 081 – Provenance des commandes (Appel téléphonique, Facebook, Site web,
--       Instagram, WhatsApp, TikTok, Google, Magasin, Autre(s),
--       Réclamation test, Commentaires, Prospections, Clients)
-- =====================================================================

alter table public.commandes
  add column if not exists provenance text null;

create index if not exists idx_commandes_provenance
  on public.commandes (provenance)
  where provenance is not null;

-- Étendre le trigger d'audit sur commandes pour tracer les changements de provenance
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
  if new.provenance is distinct from old.provenance then
    insert into historique(entite, entite_id, action, champ, ancienne_valeur, nouvelle_valeur, user_id)
    values ('commande', new.id, 'modification', 'provenance', coalesce(nullif(old.provenance, ''), '—'), coalesce(nullif(new.provenance, ''), '—'), auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_commandes_audit_update_after on public.commandes;
create trigger trg_commandes_audit_update_after
  after update of date_livraison, notes, commercial_nom, suivi_par, est_urgent, statut_commercial, statut_livraison, provenance on public.commandes
  for each row execute function public.trg_commandes_audit_update();

-- RPC dédiée pour mettre à jour la provenance d'une commande depuis le suivi
create or replace function public.update_commande_provenance(
  p_commande_id uuid,
  p_provenance text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean text := nullif(trim(coalesce(p_provenance, '')), '');
begin
  if not has_any_role(array['admin', 'responsable', 'ordo', 'commercial', 'graphiste']::app_role[]) then
    raise exception 'Permission refusée : rôle non autorisé à modifier la provenance.';
  end if;

  update public.commandes
     set provenance = v_clean
   where id = p_commande_id;
end;
$$;

revoke all on function public.update_commande_provenance(uuid, text) from public, anon;
grant execute on function public.update_commande_provenance(uuid, text) to authenticated;
