-- =====================================================================
-- 082 – Modification et suppression des sorties vers chaîne
--       Met à jour atomiquement semi_fini_mouvements + semi_fini_stock.sorties
-- =====================================================================

-- Policy UPDATE sur semi_fini_mouvements (pour cohérence avec DELETE)
drop policy if exists sf_mouvements_update on public.semi_fini_mouvements;
create policy sf_mouvements_update on public.semi_fini_mouvements
  for update to authenticated
  using (has_any_role(array['admin', 'responsable', 'ordo', 'etiquetage']::app_role[]))
  with check (has_any_role(array['admin', 'responsable', 'ordo', 'etiquetage']::app_role[]));

create or replace function public.modifier_sortie_chaine(
  p_mouvement_id uuid,
  p_quantite integer,
  p_destination text,
  p_date date default null,
  p_operateur text default '',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mouv semi_fini_mouvements;
  v_row semi_fini_stock;
  v_sorties jsonb;
  v_next_sorties jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_idx int := 0;
  v_match_idx int := -1;
  v_total_sorti int := 0;
  v_dispo_max int;
  v_new_date date;
  v_new_dest text := trim(coalesce(p_destination, ''));
begin
  if not has_any_role(array['admin', 'responsable', 'ordo', 'etiquetage']::app_role[]) then
    raise exception 'Permission refusée pour modifier une sortie vers chaîne';
  end if;

  if p_quantite is null or p_quantite <= 0 then
    raise exception 'La quantité doit être supérieure à 0';
  end if;

  if v_new_dest = '' then
    raise exception 'Choisissez une chaîne de destination';
  end if;

  select * into v_mouv from public.semi_fini_mouvements where id = p_mouvement_id for update;
  if not found then
    raise exception 'Sortie introuvable';
  end if;

  v_new_date := coalesce(p_date, v_mouv.date_mouvement);

  if v_mouv.semi_fini_id is not null then
    select * into v_row from public.semi_fini_stock where id = v_mouv.semi_fini_id for update;
    if found then
      v_sorties := coalesce(v_row.sorties, '[]'::jsonb);
      if jsonb_typeof(v_sorties) = 'array' then
        -- 1) Recherche exacte par mouvement_id, sinon par date + quantite + destination, sinon par quantite
        v_idx := 0;
        for v_elem in select * from jsonb_array_elements(v_sorties)
        loop
          v_total_sorti := v_total_sorti + coalesce((v_elem->>'quantite')::int, 0);
          if v_match_idx = -1 and (v_elem->>'mouvement_id') = p_mouvement_id::text then
            v_match_idx := v_idx;
          end if;
          v_idx := v_idx + 1;
        end loop;

        if v_match_idx = -1 then
          v_idx := 0;
          for v_elem in select * from jsonb_array_elements(v_sorties)
          loop
            if (v_elem->>'date') = v_mouv.date_mouvement::text
               and coalesce((v_elem->>'quantite')::int, 0) = v_mouv.quantite
               and coalesce(v_elem->>'destination', '') = coalesce(v_mouv.destination, '') then
              v_match_idx := v_idx;
              exit;
            end if;
            v_idx := v_idx + 1;
          end loop;
        end if;

        if v_match_idx = -1 then
          v_idx := 0;
          for v_elem in select * from jsonb_array_elements(v_sorties)
          loop
            if coalesce((v_elem->>'quantite')::int, 0) = v_mouv.quantite then
              v_match_idx := v_idx;
              exit;
            end if;
            v_idx := v_idx + 1;
          end loop;
        end if;

        if v_row.qte_coupe_initial is not null then
          v_dispo_max := greatest(0, v_row.qte_coupe_initial - greatest(0, v_total_sorti - v_mouv.quantite));
          if p_quantite > v_dispo_max then
            raise exception 'Stock semi-fini insuffisant pour « % » : % pièce(s) maximum autorisée(s), % demandée(s)',
              v_row.article, v_dispo_max, p_quantite;
          end if;
        end if;

        -- Reconstruire le tableau sorties
        v_idx := 0;
        for v_elem in select * from jsonb_array_elements(v_sorties)
        loop
          if v_idx = v_match_idx then
            v_next_sorties := v_next_sorties || jsonb_build_array(
              jsonb_build_object(
                'date', v_new_date::text,
                'quantite', p_quantite,
                'destination', v_new_dest,
                'mouvement_id', p_mouvement_id::text
              )
            );
          else
            v_next_sorties := v_next_sorties || jsonb_build_array(v_elem);
          end if;
          v_idx := v_idx + 1;
        end loop;

        if v_match_idx = -1 then
          v_next_sorties := v_next_sorties || jsonb_build_array(
            jsonb_build_object(
              'date', v_new_date::text,
              'quantite', p_quantite,
              'destination', v_new_dest,
              'mouvement_id', p_mouvement_id::text
            )
          );
        end if;

        update public.semi_fini_stock
           set sorties = v_next_sorties
         where id = v_row.id;
      end if;
    end if;
  end if;

  update public.semi_fini_mouvements
     set quantite = p_quantite,
         destination = v_new_dest,
         date_mouvement = v_new_date,
         operateur = trim(coalesce(p_operateur, '')),
         note = trim(coalesce(p_note, ''))
   where id = p_mouvement_id;

  return jsonb_build_object('ok', true, 'id', p_mouvement_id);
end;
$$;

revoke all on function public.modifier_sortie_chaine(uuid, integer, text, date, text, text) from public, anon;
grant execute on function public.modifier_sortie_chaine(uuid, integer, text, date, text, text) to authenticated;

create or replace function public.supprimer_sortie_chaine(
  p_mouvement_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mouv semi_fini_mouvements;
  v_row semi_fini_stock;
  v_sorties jsonb;
  v_next_sorties jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_idx int := 0;
  v_match_idx int := -1;
begin
  if not has_any_role(array['admin', 'responsable', 'ordo', 'etiquetage']::app_role[]) then
    raise exception 'Permission refusée pour supprimer une sortie vers chaîne';
  end if;

  select * into v_mouv from public.semi_fini_mouvements where id = p_mouvement_id for update;
  if not found then
    raise exception 'Sortie introuvable';
  end if;

  if v_mouv.semi_fini_id is not null then
    select * into v_row from public.semi_fini_stock where id = v_mouv.semi_fini_id for update;
    if found then
      v_sorties := coalesce(v_row.sorties, '[]'::jsonb);
      if jsonb_typeof(v_sorties) = 'array' then
        v_idx := 0;
        for v_elem in select * from jsonb_array_elements(v_sorties)
        loop
          if (v_elem->>'mouvement_id') = p_mouvement_id::text then
            v_match_idx := v_idx;
            exit;
          end if;
          v_idx := v_idx + 1;
        end loop;

        if v_match_idx = -1 then
          v_idx := 0;
          for v_elem in select * from jsonb_array_elements(v_sorties)
          loop
            if (v_elem->>'date') = v_mouv.date_mouvement::text
               and coalesce((v_elem->>'quantite')::int, 0) = v_mouv.quantite
               and coalesce(v_elem->>'destination', '') = coalesce(v_mouv.destination, '') then
              v_match_idx := v_idx;
              exit;
            end if;
            v_idx := v_idx + 1;
          end loop;
        end if;

        if v_match_idx = -1 then
          v_idx := 0;
          for v_elem in select * from jsonb_array_elements(v_sorties)
          loop
            if coalesce((v_elem->>'quantite')::int, 0) = v_mouv.quantite then
              v_match_idx := v_idx;
              exit;
            end if;
            v_idx := v_idx + 1;
          end loop;
        end if;

        if v_match_idx <> -1 then
          v_idx := 0;
          for v_elem in select * from jsonb_array_elements(v_sorties)
          loop
            if v_idx <> v_match_idx then
              v_next_sorties := v_next_sorties || jsonb_build_array(v_elem);
            end if;
            v_idx := v_idx + 1;
          end loop;

          update public.semi_fini_stock
             set sorties = v_next_sorties
           where id = v_row.id;
        end if;
      end if;
    end if;
  end if;

  delete from public.semi_fini_mouvements where id = p_mouvement_id;

  return jsonb_build_object('ok', true, 'id', p_mouvement_id, 'restored_qty', v_mouv.quantite);
end;
$$;

revoke all on function public.supprimer_sortie_chaine(uuid) from public, anon;
grant execute on function public.supprimer_sortie_chaine(uuid) to authenticated;
