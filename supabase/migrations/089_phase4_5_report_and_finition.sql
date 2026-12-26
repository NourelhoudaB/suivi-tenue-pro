-- =====================================================================
-- 089 – Phase 4 & 5 :
--   1. RPC reporter_elements_ordo : report unitaire ou groupé
--      des missions_jour et taches_jour non terminées vers une date cible,
--      sans doublon, avec avancement conservé et journalisation reports_historique
--   2. Index de confort sur finition_suivi pour les filtres par état
-- =====================================================================

create or replace function public.reporter_elements_ordo(
  p_entite text,
  p_ids uuid[],
  p_date_cible date,
  p_motif text default '',
  p_reported_by_nom text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot_id uuid := gen_random_uuid();
  v_count int := 0;
  v_row record;
begin
  if not public.has_any_role(array['admin', 'responsable', 'ordo']::app_role[]) then
    raise exception 'Permission refusée : réservé à Ordo, Responsable ou Admin';
  end if;

  if p_entite not in ('mission_jour', 'tache_jour') then
    raise exception 'Entité invalide : %', p_entite;
  end if;

  if p_ids is null or array_length(p_ids, 1) is null then
    return jsonb_build_object('ok', true, 'lot_id', v_lot_id, 'count', 0);
  end if;

  if p_entite = 'tache_jour' then
    for v_row in
      select id, date, statut
      from public.taches_jour
      where id = any(p_ids)
        and statut <> 'termine'
        and date <> p_date_cible
    loop
      update public.taches_jour
      set date = p_date_cible,
          updated_at = now()
      where id = v_row.id;

      insert into public.reports_historique (
        lot_id, entite, entite_id, date_origine, date_cible,
        statut_conserve, motif, reported_by, reported_by_nom
      ) values (
        v_lot_id, 'tache_jour', v_row.id, v_row.date, p_date_cible,
        v_row.statut::text, coalesce(trim(p_motif), ''), auth.uid(), coalesce(trim(p_reported_by_nom), '')
      );
      v_count := v_count + 1;
    end loop;
  else
    for v_row in
      select id, date, statut
      from public.missions_jour
      where id = any(p_ids)
        and statut not in ('termine', 'terminee', 'annulee')
        and date <> p_date_cible
    loop
      update public.missions_jour
      set date = p_date_cible,
          updated_at = now()
      where id = v_row.id;

      insert into public.reports_historique (
        lot_id, entite, entite_id, date_origine, date_cible,
        statut_conserve, motif, reported_by, reported_by_nom
      ) values (
        v_lot_id, 'mission_jour', v_row.id, v_row.date, p_date_cible,
        v_row.statut::text, coalesce(trim(p_motif), ''), auth.uid(), coalesce(trim(p_reported_by_nom), '')
      );
      v_count := v_count + 1;
    end loop;
  end if;

  return jsonb_build_object(
    'ok', true,
    'lot_id', v_lot_id,
    'count', v_count,
    'date_cible', p_date_cible
  );
end;
$$;

grant execute on function public.reporter_elements_ordo(text, uuid[], date, text, text) to authenticated;

-- Index additionnel pour Finition (commandes prêtes non stockées / à retoucher)
create index if not exists idx_finition_suivi_pret_non_stocke
  on public.finition_suivi (qte_pret_non_stocke)
  where qte_pret_non_stocke > 0;

-- Policies lecture taches_jour & tache_details pour finition & finance (suivi commandes & auto-détection Finition)
drop policy if exists taches_jour_finition_finance_select on public.taches_jour;
create policy taches_jour_finition_finance_select on public.taches_jour
  for select to authenticated
  using (public.has_any_role(array['finition', 'finance']::app_role[]));

drop policy if exists tache_details_finition_finance_select on public.tache_details;
create policy tache_details_finition_finance_select on public.tache_details
  for select to authenticated
  using (public.has_any_role(array['finition', 'finance']::app_role[]));
