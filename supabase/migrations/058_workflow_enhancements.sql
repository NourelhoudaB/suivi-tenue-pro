-- =====================================================================
-- 058 – Évolutions atelier :
--   1. Traceur : lecture des tâches Modéliste (et leurs détails/.plt/.hpgl)
--      afin de voir tous les tracés/fichiers d'une même commande même si
--      provenant de plusieurs modélistes différents.
--   2. demandes_manque_ordo :
--      - suppression autorisée par Manager / Ordo
--      - regroupement (groupe_id)
--      - modification de l'état de rupture par Responsable Stock
--        (ex: reçu de production, reçu fournisseur, disponible stock, autre)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. RLS Traceur -> lecture des tâches Modéliste et leurs détails
-- ---------------------------------------------------------------------
drop policy if exists taches_jour_traceur_modeliste_select on public.taches_jour;
create policy taches_jour_traceur_modeliste_select on public.taches_jour
  for select to authenticated
  using (public.has_role('traceur'::app_role) and role_cible = 'modeliste'::app_role);

drop policy if exists tache_details_traceur_modeliste_select on public.tache_details;
create policy tache_details_traceur_modeliste_select on public.tache_details
  for select to authenticated
  using (
    public.has_role('traceur'::app_role) and exists (
      select 1 from public.taches_jour t
      where t.id = tache_details.tache_id
        and t.role_cible = 'modeliste'::app_role
    )
  );

-- ---------------------------------------------------------------------
-- 2. demandes_manque_ordo : groupe_id, statuts de résolution, DELETE & UPDATE Stock
-- ---------------------------------------------------------------------
alter table public.demandes_manque_ordo
  add column if not exists groupe_id uuid;

create index if not exists idx_demandes_manque_ordo_groupe
  on public.demandes_manque_ordo (groupe_id)
  where groupe_id is not null;

-- Étendre les statuts autorisés pour permettre au Responsable Stock de résoudre une rupture
alter table public.demandes_manque_ordo
  drop constraint if exists demandes_manque_ordo_statut_check;

alter table public.demandes_manque_ordo
  add constraint demandes_manque_ordo_statut_check
  check (statut in (
    'en_attente',
    'fournisseur',
    'reassort_traceur',
    'envoye_modeliste',
    'autre',
    'resolu_production',
    'resolu_fournisseur',
    'resolu_stock',
    'resolu_autre'
  ));

-- Autoriser Responsable Stock à modifier l'état d'une rupture (en plus d'Ordo & Responsable)
drop policy if exists demandes_manque_ordo_update on public.demandes_manque_ordo;
create policy demandes_manque_ordo_update on public.demandes_manque_ordo
  for update to authenticated
  using (public.has_any_role(array['responsable_stock', 'ordo', 'responsable']::app_role[]))
  with check (public.has_any_role(array['responsable_stock', 'ordo', 'responsable']::app_role[]));

-- Autoriser Manager (responsable) & Ordo à supprimer un manque de rupture
drop policy if exists demandes_manque_ordo_delete on public.demandes_manque_ordo;
create policy demandes_manque_ordo_delete on public.demandes_manque_ordo
  for delete to authenticated
  using (public.has_any_role(array['ordo', 'responsable']::app_role[]));

grant delete on public.demandes_manque_ordo to authenticated;
