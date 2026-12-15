-- =====================================================================
-- 019 – Semi-fini n'est plus un compte/étape autonome :
--       page accessible par Étiquetage et Admin/Responsable.
--       Chaîne : Modéliste -> Traceur -> Matelassage -> Coupe -> Étiquetage -> Magasin / Expédition
-- =====================================================================

update regles_workflow
   set to_role = 'magasin_expedition',
       default_assignee = (select default_assignee from regles_workflow where from_role = 'semi_fini' limit 1)
 where from_role = 'etiquetage';

delete from regles_workflow where from_role = 'semi_fini';

update regles_workflow set ordre_etape = 1 where from_role = 'modeliste';
update regles_workflow set ordre_etape = 2 where from_role = 'traceur';
update regles_workflow set ordre_etape = 3 where from_role = 'matelassage';
update regles_workflow set ordre_etape = 4 where from_role = 'coupe';
update regles_workflow set ordre_etape = 5 where from_role = 'etiquetage';
