-- Migration 112 : Permettre la correction du type d'article TEP (PL / PM / T-shirt)
-- sur une ligne existante d'inventaire journalier TEP, avec ajustement propre du stock produits finis et traçabilité.

CREATE OR REPLACE FUNCTION public.corriger_ligne_inventaire_tep(
  p_inventaire_id uuid,
  p_new_article text,
  p_stock_initial integer DEFAULT 0,
  p_entrees integer DEFAULT 0,
  p_sorties integer DEFAULT 0,
  p_remarque text DEFAULT '',
  p_motif text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_old record;
  v_dup_id uuid;
  v_new_art text := trim(coalesce(p_new_article, ''));
  v_rem text := trim(coalesce(p_remarque, ''));
  v_motif text := trim(coalesce(p_motif, ''));
  v_init integer := greatest(0, coalesce(p_stock_initial, 0));
  v_in integer := greatest(0, coalesce(p_entrees, 0));
  v_out integer := greatest(0, coalesce(p_sorties, 0));
  v_new_final integer;
  v_auteur_nom text;
  v_new_art_id uuid;
  v_old_delta integer;
  v_new_delta integer;
  v_pf_id uuid;
  v_pf_dispo integer;
  v_old_label text;
  v_new_label text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role('responsable_stock'::app_role) THEN
    RAISE EXCEPTION 'La correction de l''inventaire journalier est réservée au Responsable Stock';
  END IF;

  IF v_motif = '' THEN
    RAISE EXCEPTION 'Un motif de correction est obligatoire';
  END IF;

  IF v_new_art NOT IN ('Polo manches longues', 'Polo manches courtes', 'T-shirt') THEN
    RAISE EXCEPTION 'Article TEP invalide (choisir Polo manches longues, Polo manches courtes ou T-shirt)';
  END IF;

  v_new_final := v_init + v_in - v_out;
  IF v_new_final < 0 THEN
    RAISE EXCEPTION 'Le stock final ne peut pas être négatif (% + % - % = %)', v_init, v_in, v_out, v_new_final;
  END IF;

  SELECT * INTO v_old
    FROM public.inventaire_journalier
   WHERE id = p_inventaire_id
   FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Ligne d''inventaire introuvable';
  END IF;

  IF v_old.section <> 'tep' THEN
    RAISE EXCEPTION 'Cette correction est réservée aux lignes de la section TEP';
  END IF;

  -- Si l'article TEP n'a pas changé, déléguer à la RPC standard
  IF lower(trim(v_old.article)) = lower(v_new_art) THEN
    RETURN public.enregistrer_inventaire_journalier(
      p_date => v_old.date_inventaire,
      p_section => 'tep',
      p_article => v_old.article,
      p_couleur => v_old.couleur,
      p_taille => v_old.taille,
      p_stock_initial => v_init,
      p_entrees => v_in,
      p_sorties => v_out,
      p_remarque => v_rem,
      p_motif => v_motif,
      p_catalogue_produit_id => v_old.catalogue_produit_id,
      p_image_url => coalesce(v_old.image_url, ''),
      p_article_id => v_old.article_id
    );
  END IF;

  -- Vérifier qu'aucune autre ligne n'existe déjà pour le nouvel article à la même date / couleur / taille
  SELECT id INTO v_dup_id
    FROM public.inventaire_journalier
   WHERE date_inventaire = v_old.date_inventaire
     AND section = 'tep'
     AND lower(trim(article)) = lower(v_new_art)
     AND lower(trim(couleur)) = lower(trim(v_old.couleur))
     AND lower(trim(taille)) = lower(trim(v_old.taille))
     AND id <> v_old.id
   LIMIT 1;

  IF v_dup_id IS NOT NULL THEN
    RAISE EXCEPTION 'Une ligne existe déjà pour « % » (% · T.%) à cette date — corrigez-la directement.',
      v_new_art, v_old.couleur, v_old.taille;
  END IF;

  SELECT id INTO v_new_art_id
    FROM public.articles_referentiel
   WHERE lower(trim(nom_officiel)) = lower(v_new_art)
   LIMIT 1;

  SELECT full_name INTO v_auteur_nom FROM public.profiles WHERE id = auth.uid();
  v_auteur_nom := coalesce(v_auteur_nom, 'Responsable Stock');

  -- 1. Annuler l'impact net sur l'ancien article dans produits_finis_stock
  v_old_delta := coalesce(v_old.entrees, 0) - coalesce(v_old.sorties, 0);
  v_old_label := trim(
    '[TEP] ' || v_old.article
    || CASE WHEN v_old.couleur <> '' THEN ' · ' || v_old.couleur ELSE '' END
    || CASE WHEN v_old.taille <> '' THEN ' · T.' || v_old.taille ELSE '' END
  );

  IF v_old_delta <> 0 THEN
    SELECT id, quantite_dispo INTO v_pf_id, v_pf_dispo
      FROM public.produits_finis_stock
     WHERE lower(trim(article)) = lower(trim(v_old.article))
       AND lower(trim(couleur)) = lower(trim(v_old.couleur))
       AND lower(trim(taille)) = lower(trim(v_old.taille))
     ORDER BY created_at ASC
     LIMIT 1
     FOR UPDATE;

    IF v_pf_id IS NOT NULL THEN
      v_pf_dispo := greatest(0, v_pf_dispo - v_old_delta);
      UPDATE public.produits_finis_stock
         SET quantite_dispo = v_pf_dispo,
             updated_at = now()
       WHERE id = v_pf_id;

      INSERT INTO public.mouvements_stock (
        type_stock, type_mouvement, article, unite, quantite, stock_apres,
        note, created_by, inventaire_ligne_id, source_mouvement
      ) VALUES (
        'produit_fini', 'ajustement', v_old_label, 'pcs', abs(v_old_delta), v_pf_dispo,
        'Transfert type TEP (' || v_old.article || ' → ' || v_new_art || ') : ' || v_motif,
        auth.uid(), v_old.id, 'inventaire_journalier'
      );
    END IF;
  END IF;

  -- 2. Appliquer l'impact net sur le nouvel article dans produits_finis_stock
  v_new_delta := v_in - v_out;
  v_new_label := trim(
    '[TEP] ' || v_new_art
    || CASE WHEN v_old.couleur <> '' THEN ' · ' || v_old.couleur ELSE '' END
    || CASE WHEN v_old.taille <> '' THEN ' · T.' || v_old.taille ELSE '' END
  );

  v_pf_id := NULL;
  SELECT id, quantite_dispo INTO v_pf_id, v_pf_dispo
    FROM public.produits_finis_stock
   WHERE lower(trim(article)) = lower(v_new_art)
     AND lower(trim(couleur)) = lower(trim(v_old.couleur))
     AND lower(trim(taille)) = lower(trim(v_old.taille))
   ORDER BY created_at ASC
   LIMIT 1
   FOR UPDATE;

  IF v_pf_id IS NOT NULL THEN
    v_pf_dispo := greatest(0, v_pf_dispo + v_new_delta);
    UPDATE public.produits_finis_stock
       SET quantite_dispo = v_pf_dispo,
           article_id = coalesce(article_id, v_new_art_id),
           updated_at = now()
     WHERE id = v_pf_id;
  ELSE
    v_pf_dispo := greatest(0, v_new_final);
    INSERT INTO public.produits_finis_stock (article_id, article, couleur, taille, quantite_dispo, seuil_alerte, emplacement)
    VALUES (v_new_art_id, v_new_art, v_old.couleur, v_old.taille, v_pf_dispo, 5, 'TEP')
    RETURNING id INTO v_pf_id;
  END IF;

  IF v_new_delta <> 0 THEN
    INSERT INTO public.mouvements_stock (
      type_stock, type_mouvement, article, unite, quantite, stock_apres,
      note, created_by, inventaire_ligne_id, source_mouvement
    ) VALUES (
      'produit_fini', 'ajustement', v_new_label, 'pcs', abs(v_new_delta), v_pf_dispo,
      'Transfert type TEP (' || v_old.article || ' → ' || v_new_art || ') : ' || v_motif,
      auth.uid(), v_old.id, 'inventaire_journalier'
    );
  END IF;

  -- 3. Mettre à jour la ligne d'inventaire TEP
  UPDATE public.inventaire_journalier
     SET article = v_new_art,
         article_id = v_new_art_id,
         stock_initial = v_init,
         entrees = v_in,
         sorties = v_out,
         remarque = v_rem,
         auteur_id = auth.uid(),
         auteur_nom = v_auteur_nom,
         updated_at = now()
   WHERE id = v_old.id;

  -- 4. Journaliser la correction tracée
  INSERT INTO public.inventaire_journalier_historique (
    inventaire_id, date_inventaire, section, article, couleur, taille,
    action,
    ancien_stock_initial, nouveau_stock_initial,
    anciennes_entrees, nouvelles_entrees,
    anciennes_sorties, nouvelles_sorties,
    ancien_stock_final, nouveau_stock_final,
    motif, auteur_id, auteur_nom
  ) VALUES (
    v_old.id, v_old.date_inventaire, 'tep', v_new_art, v_old.couleur, v_old.taille,
    'correction',
    v_old.stock_initial, v_init,
    v_old.entrees, v_in,
    v_old.sorties, v_out,
    v_old.stock_final, v_new_final,
    'Changement type TEP (' || v_old.article || ' → ' || v_new_art || ') : ' || v_motif,
    auth.uid(), v_auteur_nom
  );

  RETURN v_old.id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.corriger_ligne_inventaire_tep(uuid, text, integer, integer, integer, text, text) TO authenticated;
