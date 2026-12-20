-- 040: Alerte fournisseur (Responsable Stock -> Ordo & Manager) + réaffectation/retrait de réservation

-- 1. RPC : Responsable Stock (ou Ordo/Manager) envoie une alerte d'achat / appel fournisseur
--    (ex: PML — si le fournisseur ne répond pas, prévoir l'envoi en production)
create or replace function public.envoyer_alerte_fournisseur(
  p_article text,
  p_quantite integer default null,
  p_commande_ref text default null,
  p_note text default ''
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender_name text;
  v_sender_role text;
  v_art text := trim(coalesce(p_article, ''));
  v_note text := trim(coalesce(p_note, ''));
  v_ref text := trim(coalesce(p_commande_ref, ''));
  v_titre text;
  v_msg text;
begin
  if auth.uid() is null or not public.has_any_role(array['responsable_stock','ordo','responsable','admin']::app_role[]) then
    raise exception 'Permission refusée';
  end if;
  if v_art = '' then
    raise exception 'Indiquez l''article à commander chez le fournisseur';
  end if;

  select full_name, public.role_label_fr(role) into v_sender_name, v_sender_role
  from public.profiles where id = auth.uid();

  v_titre := '📞 Appel fournisseur / Achat requis : ' || v_art
    || case when p_quantite is not null and p_quantite > 0 then ' (' || p_quantite || ' pcs)' else '' end;

  v_msg := 'Demandé par ' || coalesce(v_sender_name, 'Responsable Stock') || ' (' || coalesce(v_sender_role, 'Stock') || ')'
    || case when v_ref <> '' then ' · Cmd ' || v_ref else '' end
    || case when v_note <> '' then ' — ' || v_note else '' end
    || '. Si le fournisseur ne répond pas, prévoir l''envoi en production.';

  perform public.notifier_roles(
    array['ordo','responsable','admin']::app_role[],
    'fournisseur',
    v_titre,
    v_msg,
    '/reservations'
  );

  return 1;
end;
$$;

-- 2. RPC : Réaffecter une réservation de produit fini à une autre commande (ou retirer vers le stock)
create or replace function public.reaffecter_reservation_stock(
  p_reservation_id uuid,
  p_nouvelle_commande_id uuid default null,
  p_note text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res record;
  v_old_ref text;
  v_new_ref text;
  v_sender_name text;
begin
  if auth.uid() is null or not public.has_any_role(array['responsable_stock','ordo','responsable','admin']::app_role[]) then
    raise exception 'Permission refusée';
  end if;

  select * into v_res from public.reservations_stock where id = p_reservation_id;
  if not found then
    raise exception 'Réservation introuvable';
  end if;

  select full_name into v_sender_name from public.profiles where id = auth.uid();
  if v_res.commande_id is not null then
    select reference into v_old_ref from public.commandes where id = v_res.commande_id;
  end if;
  if p_nouvelle_commande_id is not null then
    select reference into v_new_ref from public.commandes where id = p_nouvelle_commande_id;
  end if;

  -- Libérer toute ligne de commande précédemment liée à cette réservation
  update public.commande_lignes
  set reservation_id = null,
      qte_reservee = 0,
      qte_manquante = 0,
      statut_ligne = case when type_ligne = 'standard' then 'a_reserver'::statut_ligne else 'en_production'::statut_ligne end
  where reservation_id = p_reservation_id;

  if p_nouvelle_commande_id is null then
    -- Retrait complet : annuler la réservation (le trigger restitue automatiquement le stock produit fini)
    update public.reservations_stock
    set statut = 'annulee',
        remarque = trim(both ' · ' from coalesce(remarque, '') || ' · Retirée par ' || coalesce(v_sender_name, 'Stock') || case when trim(coalesce(p_note,'')) <> '' then ' (' || trim(p_note) || ')' else '' end)
    where id = p_reservation_id;
  else
    -- Transfert vers une autre commande (le stock reste réservé, seule la commande bénéficiaire change)
    update public.reservations_stock
    set commande_id = p_nouvelle_commande_id,
        remarque = trim(both ' · ' from coalesce(remarque, '') || ' · Transférée' || case when v_old_ref is not null then ' de ' || v_old_ref else '' end || case when v_new_ref is not null then ' vers ' || v_new_ref else '' end || ' par ' || coalesce(v_sender_name, 'Stock') || case when trim(coalesce(p_note,'')) <> '' then ' (' || trim(p_note) || ')' else '' end)
    where id = p_reservation_id;
  end if;
end;
$$;
