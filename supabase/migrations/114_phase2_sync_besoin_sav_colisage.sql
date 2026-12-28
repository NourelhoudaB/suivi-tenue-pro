-- Migration 114 : Phase 2 Tenue Pro
-- 1. Synchronisation automatique sorties/retours tissu (/besoin) -> Inventaire Matières Premières (/inventaire-magasin)
-- 2. Colonnes & RPC Colisage / Préparation des commandes sur commandes (/a-expedier)
-- 3. Table & RLS Module SAV Client (public.sav_client_tickets)

-- ============================================================================
-- 1. SYNC AUTO sorties_tissu -> inventaire_magasin_mp & referentiel_matieres_premieres
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_sync_sortie_tissu_to_inv_mp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mp record;
  v_delta_sortie numeric := 0;
  v_delta_retour numeric := 0;
  v_date date;
  v_existing record;
  v_auteur_nom text;
  v_new_init numeric;
  v_new_entrees numeric;
  v_new_sorties numeric;
  v_new_final numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_delta_sortie := greatest(0, coalesce(NEW.qte_sortie_m, 0));
    v_delta_retour := greatest(0, coalesce(NEW.qte_retour_m, 0));
    v_date := coalesce(NEW.date_sortie, current_date);
  ELSIF TG_OP = 'UPDATE' THEN
    v_delta_sortie := coalesce(NEW.qte_sortie_m, 0) - coalesce(OLD.qte_sortie_m, 0);
    v_delta_retour := coalesce(NEW.qte_retour_m, 0) - coalesce(OLD.qte_retour_m, 0);
    v_date := coalesce(
      CASE WHEN v_delta_retour <> 0 THEN NEW.date_retour ELSE NEW.date_sortie END,
      current_date
    );
  ELSE
    RETURN NEW;
  END IF;

  IF v_delta_sortie = 0 AND v_delta_retour = 0 THEN
    RETURN NEW;
  END IF;

  -- Chercher la matière correspondante dans le référentiel MP (par réf ou nom)
  SELECT * INTO v_mp
    FROM public.referentiel_matieres_premieres
   WHERE actif = true
     AND (
       lower(trim(ref)) = lower(trim(coalesce(NEW.tissu_ref, '')))
       OR lower(trim(nom)) = lower(trim(coalesce(NEW.tissu_ref, '')))
     )
   ORDER BY CASE WHEN lower(trim(ref)) = lower(trim(coalesce(NEW.tissu_ref, ''))) THEN 0 ELSE 1 END
   LIMIT 1
   FOR UPDATE;

  IF v_mp.id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT full_name INTO v_auteur_nom
    FROM public.profiles
   WHERE id = coalesce(NEW.retour_by, NEW.created_by, auth.uid());
  v_auteur_nom := coalesce(v_auteur_nom, 'Magasin (auto)');

  SELECT * INTO v_existing
    FROM public.inventaire_magasin_mp
   WHERE date_inventaire = v_date
     AND matiere_id = v_mp.id
   FOR UPDATE;

  IF v_existing.id IS NULL THEN
    v_new_init := greatest(0, coalesce(v_mp.stock_actuel, 0));
    v_new_entrees := greatest(0, v_delta_retour);
    v_new_sorties := greatest(0, v_delta_sortie);
    -- Éviter stock final négatif si le stock initial n'était pas encore initialisé
    IF v_new_init + v_new_entrees - v_new_sorties < 0 THEN
      v_new_init := v_new_sorties - v_new_entrees;
    END IF;
    v_new_final := greatest(0, v_new_init + v_new_entrees - v_new_sorties);

    INSERT INTO public.inventaire_magasin_mp (
      date_inventaire, matiere_id, ref, nom, categorie, unite,
      stock_initial, entrees, sorties, remarque, auteur_id, auteur_nom
    ) VALUES (
      v_date, v_mp.id, v_mp.ref, v_mp.nom, v_mp.categorie, v_mp.unite,
      v_new_init, v_new_entrees, v_new_sorties,
      'Sync auto Sorties/Retours tissu (/besoin)',
      coalesce(NEW.retour_by, NEW.created_by, auth.uid()), v_auteur_nom
    );
  ELSE
    v_new_init := v_existing.stock_initial;
    v_new_entrees := greatest(0, v_existing.entrees + v_delta_retour);
    v_new_sorties := greatest(0, v_existing.sorties + v_delta_sortie);
    IF v_new_init + v_new_entrees - v_new_sorties < 0 THEN
      v_new_init := v_new_sorties - v_new_entrees;
    END IF;
    v_new_final := greatest(0, v_new_init + v_new_entrees - v_new_sorties);

    UPDATE public.inventaire_magasin_mp
       SET stock_initial = v_new_init,
           entrees = v_new_entrees,
           sorties = v_new_sorties,
           remarque = coalesce(nullif(remarque, ''), 'Sync auto Sorties/Retours tissu (/besoin)'),
           updated_at = now()
     WHERE id = v_existing.id;
  END IF;

  UPDATE public.referentiel_matieres_premieres
     SET stock_actuel = v_new_final,
         updated_at = now()
   WHERE id = v_mp.id;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_sorties_tissu_sync_inv_mp ON public.sorties_tissu;
CREATE TRIGGER trg_sorties_tissu_sync_inv_mp
  AFTER INSERT OR UPDATE OF qte_sortie_m, qte_retour_m ON public.sorties_tissu
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_sync_sortie_tissu_to_inv_mp();

-- ============================================================================
-- 2. COLISAGE / PRÉPARATION DES COMMANDES SUR public.commandes
-- ============================================================================
ALTER TABLE public.commandes
  ADD COLUMN IF NOT EXISTS colisage_nb_cartons integer,
  ADD COLUMN IF NOT EXISTS colisage_transporteur text DEFAULT '',
  ADD COLUMN IF NOT EXISTS colisage_tracking text DEFAULT '',
  ADD COLUMN IF NOT EXISTS colisage_verifie boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS colisage_note text DEFAULT '',
  ADD COLUMN IF NOT EXISTS colisage_updated_at timestamptz;

CREATE OR REPLACE FUNCTION public.maj_colisage_commande(
  p_commande_id uuid,
  p_nb_cartons integer DEFAULT NULL,
  p_transporteur text DEFAULT '',
  p_tracking text DEFAULT '',
  p_verifie boolean DEFAULT false,
  p_note text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_any_role(ARRAY['responsable_stock', 'ordo', 'responsable', 'admin', 'finition']::app_role[]) THEN
    RAISE EXCEPTION 'Accès refusé pour la mise à jour du colisage';
  END IF;

  UPDATE public.commandes
     SET colisage_nb_cartons = CASE WHEN p_nb_cartons IS NOT NULL AND p_nb_cartons > 0 THEN p_nb_cartons ELSE NULL END,
         colisage_transporteur = trim(coalesce(p_transporteur, '')),
         colisage_tracking = trim(coalesce(p_tracking, '')),
         colisage_verifie = coalesce(p_verifie, false),
         colisage_note = trim(coalesce(p_note, '')),
         colisage_updated_at = now()
   WHERE id = p_commande_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.maj_colisage_commande(uuid, integer, text, text, boolean, text) TO authenticated;

-- ============================================================================
-- 3. MODULE SAV CLIENT (public.sav_client_tickets)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sav_client_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  commande_id uuid REFERENCES public.commandes(id) ON DELETE SET NULL,
  commande_ref text DEFAULT '',
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  client_nom text NOT NULL,
  client_telephone text DEFAULT '',
  motif text NOT NULL CHECK (motif IN (
    'defaut_qualite', 'erreur_taille', 'erreur_logo',
    'manquant_livraison', 'retard_livraison', 'echange_retour', 'autre'
  )),
  gravite text NOT NULL DEFAULT 'normale' CHECK (gravite IN ('normale', 'urgente')),
  statut text NOT NULL DEFAULT 'ouvert' CHECK (statut IN ('ouvert', 'en_cours', 'resolu', 'cloture')),
  description text NOT NULL,
  decision text DEFAULT '',
  action_corrective text DEFAULT '',
  auteur_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  auteur_nom text DEFAULT '',
  traite_par_nom text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolu_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_sav_client_statut ON public.sav_client_tickets(statut, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sav_client_commande ON public.sav_client_tickets(commande_id);

ALTER TABLE public.sav_client_tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sav_client_select ON public.sav_client_tickets;
CREATE POLICY sav_client_select ON public.sav_client_tickets
  FOR SELECT TO authenticated
  USING (public.has_any_role(ARRAY['commercial', 'graphiste', 'responsable_stock', 'ordo', 'responsable', 'admin', 'finition']::app_role[]));

DROP POLICY IF EXISTS sav_client_write ON public.sav_client_tickets;
CREATE POLICY sav_client_write ON public.sav_client_tickets
  FOR ALL TO authenticated
  USING (public.has_any_role(ARRAY['commercial', 'graphiste', 'responsable_stock', 'ordo', 'responsable', 'admin', 'finition']::app_role[]))
  WITH CHECK (public.has_any_role(ARRAY['commercial', 'graphiste', 'responsable_stock', 'ordo', 'responsable', 'admin', 'finition']::app_role[]));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND tablename = 'sav_client_tickets'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.sav_client_tickets;
  END IF;
END $$;
