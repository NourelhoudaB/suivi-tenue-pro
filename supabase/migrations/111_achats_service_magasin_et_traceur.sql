-- Migration 111 : Ajouter le service 'magasin' aux Demandes d'achat & réactiver les articles Traceur
-- Corrige :
--   1. Chaque compte opérationnel (dont Magasin & Machine DTF) a sa propre liste d'articles dédiée
--   2. Les 3 articles Traceur (Papier traceur, Encre, Cartouches) sont réactivés (actif = true)

ALTER TABLE public.achat_catalogue_services
  DROP CONSTRAINT IF EXISTS achat_catalogue_services_service_check;
ALTER TABLE public.achat_catalogue_services
  ADD CONSTRAINT achat_catalogue_services_service_check
  CHECK (service IN (
    'traceur', 'matelassage', 'coupe', 'broderie', 'dtf_presses',
    'etiquetage', 'chaine', 'finition', 'magasin'
  ));

ALTER TABLE public.demandes_achat
  DROP CONSTRAINT IF EXISTS demandes_achat_service_check;
ALTER TABLE public.demandes_achat
  ADD CONSTRAINT demandes_achat_service_check
  CHECK (service IN (
    'traceur', 'matelassage', 'coupe', 'broderie', 'dtf_presses',
    'etiquetage', 'chaine', 'finition', 'magasin', 'autre'
  ));

ALTER TABLE public.budgets_services
  DROP CONSTRAINT IF EXISTS budgets_services_service_check;
ALTER TABLE public.budgets_services
  ADD CONSTRAINT budgets_services_service_check
  CHECK (service IN (
    'traceur', 'matelassage', 'coupe', 'broderie', 'dtf_presses',
    'etiquetage', 'chaine', 'finition', 'magasin', 'autre'
  ));

-- Réactiver les consommables du service Traceur
UPDATE public.achat_catalogue_services
SET actif = true
WHERE service = 'traceur';

-- Ajouter les articles dédiés au service Magasin (Matières Premières)
INSERT INTO public.achat_catalogue_services (service, article, ordre, actif) VALUES
  ('magasin', 'Tissus (rouleaux)', 1, true),
  ('magasin', 'Mercerie — Boutons & Pressions', 2, true),
  ('magasin', 'Mercerie — Fermetures éclair & Zip', 3, true),
  ('magasin', 'Mercerie — Élastiques & Cordons', 4, true),
  ('magasin', 'Mercerie — Fils & Bobines', 5, true),
  ('magasin', 'Emballage (sacs / cartons / rubans)', 6, true)
ON CONFLICT (service, article) DO UPDATE SET actif = true, ordre = EXCLUDED.ordre;
