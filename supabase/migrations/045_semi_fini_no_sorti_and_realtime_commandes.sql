-- =====================================================================
-- 045 – Supprimer l'état 'sorti' dans semi_fini_stock & deduire_stock_semi_fini
--       + Activer Realtime sur commandes pour mises à jour d'état en direct
--       (Commercial & Graphiste)
-- =====================================================================

-- 1. Convertir les anciens lots marqués 'sorti' vers 'pret a couture'
update semi_fini_stock
   set etat = 'pret a couture'
 where lower(etat) = 'sorti';

-- 2. Mettre à jour deduire_stock_semi_fini pour ne plus jamais définir etat = 'sorti'
create or replace function deduire_stock_semi_fini(
  p_semi_fini_id uuid,
  p_quantite int,
  p_type_mouvement text,
  p_commande_id uuid default null,
  p_tache_id uuid default null,
  p_destination text default '',
  p_operateur text default '',
  p_note text default '',
  p_date date default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_row semi_fini_stock;
  v_sorties jsonb;
  v_total_sorti int := 0;
  v_elem jsonb;
  v_dispo int;
  v_next_sorties jsonb;
  v_next_etat text;
  v_date date := coalesce(p_date, today_tn());
  v_summary text;
begin
  if not has_any_role(array['admin','responsable','ordo','etiquetage','coupe','semi_fini','responsable_stock']::app_role[]) then
    raise exception 'Permission refusée pour modifier le stock semi-fini';
  end if;

  if p_quantite is null or p_quantite <= 0 then
    raise exception 'La quantité doit être supérieure à 0';
  end if;

  if p_type_mouvement not in ('remise_etiquetage', 'etiquete', 'production') then
    raise exception 'Type de mouvement invalide : %', p_type_mouvement;
  end if;

  select * into v_row from semi_fini_stock where id = p_semi_fini_id for update;
  if not found then
    raise exception 'Lot semi-fini introuvable en stock';
  end if;

  v_sorties := coalesce(v_row.sorties, '[]'::jsonb);
  if jsonb_typeof(v_sorties) = 'array' then
    for v_elem in select * from jsonb_array_elements(v_sorties)
    loop
      v_total_sorti := v_total_sorti + coalesce((v_elem->>'quantite')::int, 0);
    end loop;
  end if;

  if v_row.qte_coupe_initial is not null then
    v_dispo := greatest(0, v_row.qte_coupe_initial - v_total_sorti);
    if p_quantite > v_dispo then
      raise exception 'Stock semi-fini insuffisant pour « % » : % pièce(s) disponible(s), % demandée(s)',
        v_row.article, v_dispo, p_quantite;
    end if;
  else
    v_dispo := null;
  end if;

  v_next_sorties := v_sorties || jsonb_build_array(
    jsonb_build_object(
      'date', v_date::text,
      'quantite', p_quantite,
      'destination', coalesce(p_destination, '')
    )
  );
  v_next_etat := case
    when p_type_mouvement = 'production' then 'pret a couture'
    when p_type_mouvement = 'remise_etiquetage' then 'en cours'
    when lower(coalesce(v_row.etat, '')) = 'sorti' then 'pret a couture'
    else v_row.etat
  end;

  update semi_fini_stock
     set sorties = v_next_sorties,
         etat = v_next_etat
   where id = p_semi_fini_id;

  insert into semi_fini_mouvements(
    date_mouvement, semi_fini_id, tache_id, commande_id,
    type_mouvement, article, couleur, taille, quantite,
    destination, operateur, note, created_by
  ) values (
    v_date, p_semi_fini_id, p_tache_id, p_commande_id,
    p_type_mouvement, v_row.article, v_row.couleur, v_row.taille, p_quantite,
    coalesce(p_destination, ''), coalesce(p_operateur, ''), coalesce(p_note, ''), auth.uid()
  );

  v_summary := case p_type_mouvement
    when 'remise_etiquetage' then 'Semi-fini remis à Étiquetage : ' || p_quantite || ' pcs (' || v_row.article || ')'
    when 'etiquete' then 'Étiquetage : ' || p_quantite || ' pcs étiquetées (' || v_row.article || ')'
    else 'Sortie vers chaîne' || case when coalesce(p_destination, '') <> '' then ' (' || p_destination || ')' else '' end || ' : ' || p_quantite || ' pcs (' || v_row.article || ')'
  end;
  perform record_last_update(p_commande_id, p_tache_id, v_summary);

  return jsonb_build_object(
    'restant', case when v_row.qte_coupe_initial is not null then greatest(0, v_row.qte_coupe_initial - (v_total_sorti + p_quantite)) else null end,
    'etat', v_next_etat
  );
end $$;

revoke all on function deduire_stock_semi_fini(uuid, int, text, uuid, uuid, text, text, text, date) from public, anon;
grant execute on function deduire_stock_semi_fini(uuid, int, text, uuid, uuid, text, text, text, date) to authenticated;

-- 3. Activer Realtime sur commandes et semi_fini_mouvements
do $$
begin
  alter publication supabase_realtime add table commandes;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table semi_fini_mouvements;
exception when duplicate_object then null;
end $$;
