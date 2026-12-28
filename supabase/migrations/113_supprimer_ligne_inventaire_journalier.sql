-- Migration 113 : Permettre la suppression tracée d'une ligne erronée d'inventaire journalier
-- (ex: erreur de saisie mise à 0) tout en conservant l'historique complet dans inventaire_journalier_historique.

CREATE OR REPLACE FUNCTION public.supprimer_ligne_inventaire_journalier(
  p_inventaire_id uuid,
  p_motif text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_old record;
  v_motif text := trim(coalesce(p_motif, ''));
  v_auteur_nom text;
  v_old_delta integer;
  v_pf_id uuid;
  v_pf_dispo integer;
  v_label text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_any_role(ARRAY['responsable_stock', 'admin', 'responsable', 'ordo']::app_role[]) THEN
    RAISE EXCEPTION 'La suppression d''une ligne d''inventaire est réservée au Responsable Stock';
  END IF;

  IF v_motif = '' THEN
    RAISE EXCEPTION 'Un motif est obligatoire pour supprimer une ligne d''inventaire';
  END IF;

  SELECT * INTO v_old
    FROM public.inventaire_journalier
   WHERE id = p_inventaire_id
   FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Ligne d''inventaire introuvable';
  END IF;

  SELECT full_name INTO v_auteur_nom FROM public.profiles WHERE id = auth.uid();
  v_auteur_nom := coalesce(v_auteur_nom, 'Responsable Stock');

  -- Annuler l'éventuel impact net sur produits_finis_stock
  v_old_delta := coalesce(v_old.entrees, 0) - coalesce(v_old.sorties, 0);
  v_label := trim(
    CASE WHEN v_old.section = 'tep' THEN '[TEP] ' ELSE '' END
    || v_old.article
    || CASE WHEN v_old.couleur <> '' THEN ' · ' || v_old.couleur ELSE '' END
    || CASE WHEN v_old.taille <> '' THEN ' · T.' || v_old.taille ELSE '' END
  );

  SELECT id, quantite_dispo INTO v_pf_id, v_pf_dispo
    FROM public.produits_finis_stock
   WHERE lower(trim(article)) = lower(trim(v_old.article))
     AND lower(trim(couleur)) = lower(trim(v_old.couleur))
     AND lower(trim(taille)) = lower(trim(v_old.taille))
   ORDER BY created_at ASC
   LIMIT 1
   FOR UPDATE;

  IF v_pf_id IS NOT NULL AND v_old_delta <> 0 THEN
    v_pf_dispo := greatest(0, v_pf_dispo - v_old_delta);
    UPDATE public.produits_finis_stock
       SET quantite_dispo = v_pf_dispo,
           updated_at = now()
     WHERE id = v_pf_id;

    INSERT INTO public.mouvements_stock (
      type_stock, type_mouvement, article, unite, quantite, stock_apres,
      note, created_by, inventaire_ligne_id, source_mouvement
    ) VALUES (
      'produit_fini', 'ajustement', v_label, 'pcs', abs(v_old_delta), v_pf_dispo,
      'Suppression ligne inventaire : ' || v_motif,
      auth.uid(), NULL, 'inventaire_journalier'
    );
  END IF;

  -- Tracer la suppression dans l'historique avant suppression de la ligne
  INSERT INTO public.inventaire_journalier_historique (
    inventaire_id, date_inventaire, section, article, couleur, taille,
    action,
    ancien_stock_initial, nouveau_stock_initial,
    anciennes_entrees, nouvelles_entrees,
    anciennes_sorties, nouvelles_sorties,
    ancien_stock_final, nouveau_stock_final,
    motif, auteur_id, auteur_nom
  ) VALUES (
    NULL, v_old.date_inventaire, v_old.section, v_old.article, v_old.couleur, v_old.taille,
    'correction',
    v_old.stock_initial, 0,
    v_old.entrees, 0,
    v_old.sorties, 0,
    v_old.stock_final, 0,
    'Suppression ligne erronée : ' || v_motif,
    auth.uid(), v_auteur_nom
  );

  DELETE FROM public.inventaire_journalier WHERE id = v_old.id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.supprimer_ligne_inventaire_journalier(uuid, text) TO authenticated;
