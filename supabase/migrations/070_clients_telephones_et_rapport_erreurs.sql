-- =============================================================================
-- 070 — Téléphones client (principal + secours + hors service + inversion + historique)
--        et répartition réversible des 8 fiches contenant "/"
-- =============================================================================

-- 1. Colonnes téléphone de secours & statut hors service sur public.clients
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS telephone_secours text,
  ADD COLUMN IF NOT EXISTS telephone_hors_service boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS telephone_secours_hors_service boolean NOT NULL DEFAULT false;

-- Index sur les chiffres normalisés pour la recherche anti-doublon rapide
CREATE INDEX IF NOT EXISTS idx_clients_telephone_digits
  ON public.clients (regexp_replace(coalesce(telephone, ''), '[^0-9]', '', 'g'))
  WHERE telephone IS NOT NULL AND telephone <> '';

CREATE INDEX IF NOT EXISTS idx_clients_telephone_secours_digits
  ON public.clients (regexp_replace(coalesce(telephone_secours, ''), '[^0-9]', '', 'g'))
  WHERE telephone_secours IS NOT NULL AND telephone_secours <> '';

-- 2. Historique complet des opérations sur les téléphones clients (traçabilité + annulation)
CREATE TABLE IF NOT EXISTS public.client_telephones_historique (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lot_id uuid,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  client_nom text NOT NULL DEFAULT '',
  action text NOT NULL CHECK (action IN (
    'repartition_slash',
    'ajout_secours',
    'modification',
    'hors_service',
    'inversion',
    'annulation'
  )),
  ancien_telephone text,
  nouveau_telephone text,
  ancien_secours text,
  nouveau_secours text,
  ancien_principal_hs boolean NOT NULL DEFAULT false,
  nouveau_principal_hs boolean NOT NULL DEFAULT false,
  ancien_secours_hs boolean NOT NULL DEFAULT false,
  nouveau_secours_hs boolean NOT NULL DEFAULT false,
  motif text NOT NULL DEFAULT '',
  statut text NOT NULL DEFAULT 'applique' CHECK (statut IN ('applique', 'annule')),
  auteur_id uuid REFERENCES auth.users(id),
  auteur_nom text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  annulee_at timestamptz,
  annulee_by uuid REFERENCES auth.users(id)
);

CREATE INDEX IF NOT EXISTS idx_client_tel_hist_client_id ON public.client_telephones_historique (client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_tel_hist_lot_id ON public.client_telephones_historique (lot_id) WHERE lot_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_tel_hist_created_at ON public.client_telephones_historique (created_at DESC);

ALTER TABLE public.client_telephones_historique ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_tel_hist_read ON public.client_telephones_historique;
CREATE POLICY client_tel_hist_read ON public.client_telephones_historique
  FOR SELECT USING (public.my_role() IS NOT NULL);

DROP POLICY IF EXISTS client_tel_hist_write ON public.client_telephones_historique;
CREATE POLICY client_tel_hist_write ON public.client_telephones_historique
  FOR INSERT WITH CHECK (
    public.has_any_role(ARRAY['admin'::public.app_role, 'responsable'::public.app_role, 'ordo'::public.app_role, 'commercial'::public.app_role, 'graphiste'::public.app_role])
  );

DROP POLICY IF EXISTS client_tel_hist_update ON public.client_telephones_historique;
CREATE POLICY client_tel_hist_update ON public.client_telephones_historique
  FOR UPDATE USING (
    public.has_any_role(ARRAY['admin'::public.app_role, 'responsable'::public.app_role, 'ordo'::public.app_role])
  );

-- 3. Fonction utilitaire interne pour récupérer le nom de l'auteur connecté
CREATE OR REPLACE FUNCTION public._current_auteur_nom()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (SELECT nullif(trim(p.full_name), '') FROM public.profiles p WHERE p.id = auth.uid()),
    'Système'
  );
$$;

-- 4. RPC : Répartir les fiches contenant deux numéros séparés par "/" (réversible via lot_id)
CREATE OR REPLACE FUNCTION public.repartir_telephones_slash()
RETURNS TABLE (lot_id uuid, nb_fiches integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lot uuid := gen_random_uuid();
  v_count integer := 0;
  v_auteur_nom text := public._current_auteur_nom();
  r record;
  v_part1 text;
  v_part2 text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_any_role(ARRAY['admin'::public.app_role, 'responsable'::public.app_role, 'ordo'::public.app_role]) THEN
    RAISE EXCEPTION 'Accès refusé : réservé à ordo, responsable ou admin';
  END IF;

  FOR r IN
    SELECT id, nom, telephone, telephone_secours, telephone_hors_service, telephone_secours_hors_service
    FROM public.clients
    WHERE telephone LIKE '%/%'
      AND (telephone_secours IS NULL OR trim(telephone_secours) = '')
    ORDER BY nom
  LOOP
    v_part1 := regexp_replace(split_part(r.telephone, '/', 1), '[^0-9]', '', 'g');
    v_part2 := regexp_replace(split_part(r.telephone, '/', 2), '[^0-9]', '', 'g');

    IF length(v_part1) = 8 AND length(v_part2) = 8 THEN
      UPDATE public.clients
      SET telephone = v_part1,
          telephone_secours = v_part2,
          updated_at = now()
      WHERE id = r.id;

      INSERT INTO public.client_telephones_historique (
        lot_id, client_id, client_nom, action,
        ancien_telephone, nouveau_telephone,
        ancien_secours, nouveau_secours,
        ancien_principal_hs, nouveau_principal_hs,
        ancien_secours_hs, nouveau_secours_hs,
        motif, statut, auteur_id, auteur_nom
      ) VALUES (
        v_lot, r.id, r.nom, 'repartition_slash',
        r.telephone, v_part1,
        r.telephone_secours, v_part2,
        r.telephone_hors_service, r.telephone_hors_service,
        r.telephone_secours_hors_service, r.telephone_secours_hors_service,
        'Répartition automatique des 2 numéros séparés par "/" (validée)',
        'applique', auth.uid(), v_auteur_nom
      );

      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN QUERY SELECT v_lot, v_count;
END;
$$;

-- 5. RPC : Annuler une répartition de téléphones par lot_id
CREATE OR REPLACE FUNCTION public.annuler_repartition_telephones(p_lot_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
  r record;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_any_role(ARRAY['admin'::public.app_role, 'responsable'::public.app_role, 'ordo'::public.app_role]) THEN
    RAISE EXCEPTION 'Accès refusé : réservé à ordo, responsable ou admin';
  END IF;

  FOR r IN
    SELECT *
    FROM public.client_telephones_historique
    WHERE lot_id = p_lot_id AND statut = 'applique'
    ORDER BY created_at DESC
  LOOP
    UPDATE public.clients
    SET telephone = r.ancien_telephone,
        telephone_secours = r.ancien_secours,
        telephone_hors_service = r.ancien_principal_hs,
        telephone_secours_hors_service = r.ancien_secours_hs,
        updated_at = now()
    WHERE id = r.client_id;

    UPDATE public.client_telephones_historique
    SET statut = 'annule',
        annulee_at = now(),
        annulee_by = auth.uid()
    WHERE id = r.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

-- 6. RPC : Inverser téléphone principal ↔ téléphone de secours (tracé)
CREATE OR REPLACE FUNCTION public.inverser_telephones_client(p_client_id uuid, p_motif text DEFAULT '')
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c record;
  v_auteur_nom text := public._current_auteur_nom();
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_any_role(ARRAY['admin'::public.app_role, 'responsable'::public.app_role, 'ordo'::public.app_role, 'commercial'::public.app_role, 'graphiste'::public.app_role]) THEN
    RAISE EXCEPTION 'Accès refusé';
  END IF;

  SELECT id, nom, telephone, telephone_secours, telephone_hors_service, telephone_secours_hors_service
  INTO c
  FROM public.clients
  WHERE id = p_client_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client introuvable';
  END IF;

  IF coalesce(trim(c.telephone_secours), '') = '' THEN
    RAISE EXCEPTION 'Aucun téléphone de secours à inverser';
  END IF;

  UPDATE public.clients
  SET telephone = c.telephone_secours,
      telephone_secours = c.telephone,
      telephone_hors_service = c.telephone_secours_hors_service,
      telephone_secours_hors_service = c.telephone_hors_service,
      updated_at = now()
  WHERE id = p_client_id;

  INSERT INTO public.client_telephones_historique (
    client_id, client_nom, action,
    ancien_telephone, nouveau_telephone,
    ancien_secours, nouveau_secours,
    ancien_principal_hs, nouveau_principal_hs,
    ancien_secours_hs, nouveau_secours_hs,
    motif, statut, auteur_id, auteur_nom
  ) VALUES (
    c.id, c.nom, 'inversion',
    c.telephone, c.telephone_secours,
    c.telephone_secours, c.telephone,
    c.telephone_hors_service, c.telephone_secours_hors_service,
    c.telephone_secours_hors_service, c.telephone_hors_service,
    coalesce(nullif(trim(p_motif), ''), 'Inversion principal ↔ secours'),
    'applique', auth.uid(), v_auteur_nom
  );
END;
$$;

-- 7. RPC : Marquer/réactiver un numéro comme hors service sans le supprimer (tracé)
CREATE OR REPLACE FUNCTION public.basculer_telephone_hors_service(
  p_client_id uuid,
  p_cible text,
  p_hors_service boolean,
  p_motif text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c record;
  v_new_p_hs boolean;
  v_new_s_hs boolean;
  v_auteur_nom text := public._current_auteur_nom();
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_any_role(ARRAY['admin'::public.app_role, 'responsable'::public.app_role, 'ordo'::public.app_role, 'commercial'::public.app_role, 'graphiste'::public.app_role]) THEN
    RAISE EXCEPTION 'Accès refusé';
  END IF;

  IF p_cible NOT IN ('principal', 'secours') THEN
    RAISE EXCEPTION 'Cible invalide : utilisez principal ou secours';
  END IF;

  SELECT id, nom, telephone, telephone_secours, telephone_hors_service, telephone_secours_hors_service
  INTO c
  FROM public.clients
  WHERE id = p_client_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client introuvable';
  END IF;

  v_new_p_hs := CASE WHEN p_cible = 'principal' THEN p_hors_service ELSE c.telephone_hors_service END;
  v_new_s_hs := CASE WHEN p_cible = 'secours' THEN p_hors_service ELSE c.telephone_secours_hors_service END;

  UPDATE public.clients
  SET telephone_hors_service = v_new_p_hs,
      telephone_secours_hors_service = v_new_s_hs,
      updated_at = now()
  WHERE id = p_client_id;

  INSERT INTO public.client_telephones_historique (
    client_id, client_nom, action,
    ancien_telephone, nouveau_telephone,
    ancien_secours, nouveau_secours,
    ancien_principal_hs, nouveau_principal_hs,
    ancien_secours_hs, nouveau_secours_hs,
    motif, statut, auteur_id, auteur_nom
  ) VALUES (
    c.id, c.nom, 'hors_service',
    c.telephone, c.telephone,
    c.telephone_secours, c.telephone_secours,
    c.telephone_hors_service, v_new_p_hs,
    c.telephone_secours_hors_service, v_new_s_hs,
    coalesce(nullif(trim(p_motif), ''),
      CASE
        WHEN p_cible = 'principal' AND p_hors_service THEN 'Téléphone principal marqué hors service'
        WHEN p_cible = 'principal' AND NOT p_hors_service THEN 'Téléphone principal réactivé'
        WHEN p_cible = 'secours' AND p_hors_service THEN 'Téléphone de secours marqué hors service'
        ELSE 'Téléphone de secours réactivé'
      END
    ),
    'applique', auth.uid(), v_auteur_nom
  );
END;
$$;

-- 8. RPC : Modifier ou ajouter un téléphone sur une fiche client existante (8 chiffres, tracé)
CREATE OR REPLACE FUNCTION public.maj_telephones_client(
  p_client_id uuid,
  p_telephone text,
  p_telephone_secours text DEFAULT NULL,
  p_motif text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c record;
  v_p text := nullif(regexp_replace(coalesce(p_telephone, ''), '[^0-9]', '', 'g'), '');
  v_s text := nullif(regexp_replace(coalesce(p_telephone_secours, ''), '[^0-9]', '', 'g'), '');
  v_action text;
  v_auteur_nom text := public._current_auteur_nom();
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_any_role(ARRAY['admin'::public.app_role, 'responsable'::public.app_role, 'ordo'::public.app_role, 'commercial'::public.app_role, 'graphiste'::public.app_role]) THEN
    RAISE EXCEPTION 'Accès refusé';
  END IF;

  IF v_p IS NOT NULL AND length(v_p) <> 8 THEN
    RAISE EXCEPTION 'Le téléphone principal doit contenir exactement 8 chiffres';
  END IF;
  IF v_s IS NOT NULL AND length(v_s) <> 8 THEN
    RAISE EXCEPTION 'Le téléphone de secours doit contenir exactement 8 chiffres';
  END IF;
  IF v_p IS NOT NULL AND v_s IS NOT NULL AND v_p = v_s THEN
    RAISE EXCEPTION 'Le téléphone de secours doit être différent du téléphone principal';
  END IF;

  SELECT id, nom, telephone, telephone_secours, telephone_hors_service, telephone_secours_hors_service
  INTO c
  FROM public.clients
  WHERE id = p_client_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client introuvable';
  END IF;

  IF coalesce(c.telephone, '') = coalesce(v_p, '') AND coalesce(c.telephone_secours, '') = coalesce(v_s, '') THEN
    RETURN;
  END IF;

  v_action := CASE
    WHEN coalesce(c.telephone_secours, '') = '' AND v_s IS NOT NULL AND coalesce(c.telephone, '') = coalesce(v_p, '')
    THEN 'ajout_secours'
    ELSE 'modification'
  END;

  UPDATE public.clients
  SET telephone = v_p,
      telephone_secours = v_s,
      updated_at = now()
  WHERE id = p_client_id;

  INSERT INTO public.client_telephones_historique (
    client_id, client_nom, action,
    ancien_telephone, nouveau_telephone,
    ancien_secours, nouveau_secours,
    ancien_principal_hs, nouveau_principal_hs,
    ancien_secours_hs, nouveau_secours_hs,
    motif, statut, auteur_id, auteur_nom
  ) VALUES (
    c.id, c.nom, v_action,
    c.telephone, v_p,
    c.telephone_secours, v_s,
    c.telephone_hors_service, c.telephone_hors_service,
    c.telephone_secours_hors_service, c.telephone_secours_hors_service,
    coalesce(nullif(trim(p_motif), ''), CASE WHEN v_action = 'ajout_secours' THEN 'Ajout téléphone de secours' ELSE 'Mise à jour téléphones client' END),
    'applique', auth.uid(), v_auteur_nom
  );
END;
$$;
