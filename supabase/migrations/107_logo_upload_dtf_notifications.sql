-- =====================================================================
-- 107 – Support complet des logos (.ai, .pdf, .psd, .png, .jpg/.jpeg)
--       et routage + notifications vers Impression DTF & Machine DTF
-- =====================================================================

-- 1. Garantir que le bucket task-images accepte tous les formats logo (50 Mo max)
update storage.buckets
   set allowed_mime_types = null,
       file_size_limit = 52428800
 where id = 'task-images';

-- 2. Politiques RLS conceptions_logo (inclure admin + graphiste + commercial + resp. impression)
drop policy if exists conceptions_logo_write on public.conceptions_logo;
create policy conceptions_logo_write on public.conceptions_logo
  for insert to authenticated
  with check (
    public.has_any_role(array['graphiste', 'commercial', 'responsable_impression', 'ordo', 'responsable', 'admin']::public.app_role[])
  );

drop policy if exists conceptions_logo_update on public.conceptions_logo;
create policy conceptions_logo_update on public.conceptions_logo
  for update to authenticated
  using (
    public.has_any_role(array['graphiste', 'commercial', 'responsable_impression', 'ordo', 'responsable', 'admin']::public.app_role[])
  )
  with check (
    public.has_any_role(array['graphiste', 'commercial', 'responsable_impression', 'ordo', 'responsable', 'admin']::public.app_role[])
  );

drop policy if exists conceptions_logo_delete on public.conceptions_logo;
create policy conceptions_logo_delete on public.conceptions_logo
  for delete to authenticated
  using (
    public.has_any_role(array['graphiste', 'ordo', 'responsable', 'admin']::public.app_role[])
  );

-- 3. Normaliser le mime_type des fichiers PSD déjà enregistrés (éviter image/x-photoshop cassant l'aperçu)
update public.conceptions_logo
   set mime_type = 'application/octet-stream'
 where lower(file_ext) = 'psd'
   and mime_type ilike 'image/%';

-- 4. Mettre à jour notifier_conceptions_logo :
--    - Autoriser graphiste, commercial, responsable_impression, ordo, responsable, admin
--    - Notifier Impression DTF ET Responsable Machine DTF dès qu'un logo DTF est inséré
create or replace function public.notifier_conceptions_logo(
  p_commande_id uuid,
  p_destination text,
  p_count int default 1
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text;
  v_client text;
  v_sender text;
  v_msg text;
begin
  if auth.uid() is null or not public.has_any_role(
    array['graphiste', 'commercial', 'responsable_impression', 'ordo', 'responsable', 'admin']::public.app_role[]
  ) then
    raise exception 'Permission refusée';
  end if;

  select c.reference, cl.nom into v_ref, v_client
  from public.commandes c
  left join public.clients cl on cl.id = c.client_id
  where c.id = p_commande_id;

  select full_name into v_sender from public.profiles where id = auth.uid();

  v_msg := coalesce(p_count, 1)::text || ' conception(s) logo ajoutée(s) par '
    || coalesce(v_sender, 'Graphiste')
    || case when v_client is not null then ' · Client : ' || v_client else '' end;

  if p_destination in ('broderie', 'tous') then
    perform public.notifier_roles(
      array['responsable_broderie']::public.app_role[],
      'etape',
      '🎨 Conception logo reçue (Broderie) · ' || coalesce(v_ref, 'Commande'),
      v_msg,
      '/etape/broderie'
    );
    perform public.notifier_roles(
      array['responsable_picage']::public.app_role[],
      'etape',
      '🎨 Conception logo reçue (Picage) · ' || coalesce(v_ref, 'Commande'),
      v_msg,
      '/etape/picage'
    );
  end if;

  if p_destination in ('impression', 'tous') then
    perform public.notifier_roles(
      array['responsable_impression']::public.app_role[],
      'etape',
      '🎨 Conception logo reçue (Impression DTF) · ' || coalesce(v_ref, 'Commande'),
      v_msg,
      '/etape/impression'
    );
    perform public.notifier_roles(
      array['responsable_machine_dtf']::public.app_role[],
      'etape',
      '🎨 Conception logo reçue (Machine DTF) · ' || coalesce(v_ref, 'Commande'),
      v_msg,
      '/etape/machine-dtf'
    );
  end if;
end $$;

revoke all on function public.notifier_conceptions_logo(uuid, text, int) from public, anon;
grant execute on function public.notifier_conceptions_logo(uuid, text, int) to authenticated;
