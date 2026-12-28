import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { useNotifications } from '../lib/hooks';
import { count, useMyTaches } from '../lib/queries';
import { supabase } from '../lib/supabase';
import { ROLE_LABELS, STAGES, STAGE_LABELS, STATUT_CLASSES, STATUT_LABELS } from '../lib/constants';
import type { Etape, Statut } from '../lib/types';
import {
  IconBell, IconCalc, IconCalendar, IconChart, IconCheck, IconChevron,
  IconLayers, IconReport, IconSettings, IconStock, IconTarget, IconTruck, IconUpload, IconUsers,
} from '../components/Icons';
import { filterMissionsForRole, useActiveMissionsJour } from '../components/MissionDuJourBanner';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">{title}</h2>
      {children}
    </section>
  );
}

function RowLink({ to, icon, title, sub, badge }: {
  to: string; icon: ReactNode; title: string; sub: string; badge?: number;
}) {
  return (
    <Link
      to={to}
      className="flex min-h-[62px] items-center gap-3.5 rounded-xl border border-gray-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(17,17,17,0.03)] transition-all hover:border-gray-300 hover:shadow-sm active:bg-surface"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface text-ink">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-ink">{title}</div>
        <div className="truncate text-xs text-gray-500">{sub}</div>
      </div>
      {!!badge && (
        <span className="rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-white">{badge}</span>
      )}
      <IconChevron className="shrink-0 text-gray-400" width={18} height={18} />
    </Link>
  );
}

function Counters() {
  const { data } = useMyTaches();
  return (
    <div className="grid grid-cols-4 gap-2">
      {(['a_faire', 'en_cours', 'termine', 'bloque'] as Statut[]).map((s) => (
        <Link to="/taches" key={s} className={`flex min-h-[72px] flex-col items-center justify-center rounded border p-2 ${STATUT_CLASSES[s]}`}>
          <span className="text-2xl font-bold">{count(data, s)}</span>
          <span className="text-[11px] font-medium">{STATUT_LABELS[s]}</span>
        </Link>
      ))}
    </div>
  );
}

function useToShipCount() {
  return useQuery({
    queryKey: ['a_expedier', 'count'],
    queryFn: async () => {
      const { count: c, error } = await supabase.from('a_expedier').select('id', { count: 'exact', head: true });
      if (error) throw error;
      return c ?? 0;
    },
  });
}

function useStockDashboardKpis(enabled: boolean) {
  return useQuery({
    queryKey: ['stock_dashboard_kpis'],
    enabled,
    queryFn: async () => {
      const [cmds, res, mats] = await Promise.all([
        supabase.from('commandes').select('id', { count: 'exact', head: true }).neq('statut', 'termine'),
        supabase.from('reservations_stock').select('id', { count: 'exact', head: true }).in('statut', ['reservee', 'preparee']),
        supabase.from('stock_matieres').select('stock_dispo, seuil_alerte'),
      ]);
      const lowStock = (mats.data ?? []).filter((m) => Number(m.stock_dispo) <= Number(m.seuil_alerte)).length;
      return {
        commandesEnCours: cmds.count ?? 0,
        reservationsActives: res.count ?? 0,
        alertesStock: lowStock,
      };
    },
  });
}

function useOrdoVisibiliteKpis(enabled: boolean) {
  return useQuery({
    queryKey: ['ordo_visibilite_kpis'],
    enabled,
    queryFn: async () => {
      const [pausesRes, manquesRes, tissusRes] = await Promise.all([
        supabase
          .from('commande_lignes')
          .select('rd_express_qte_recue, rd_express_qte_faite')
          .eq('rd_express_en_pause', true),
        supabase
          .from('demandes_manque_ordo')
          .select('id', { count: 'exact', head: true })
          .eq('statut', 'en_attente'),
        supabase
          .from('demandes_tissu')
          .select('id', { count: 'exact', head: true })
          .eq('statut', 'a_preparer'),
      ]);
      const pausedRows = pausesRes.data ?? [];
      const pausedResteCoupe = pausedRows.reduce(
        (s, r) => s + Math.max(0, Number(r.rd_express_qte_recue ?? 0) - Number(r.rd_express_qte_faite ?? 0)),
        0,
      );
      return {
        pausesExpress: pausedRows.length,
        pausedResteCoupe,
        manquesEnAttente: manquesRes.count ?? 0,
        demandesTissu: tissusRes.count ?? 0,
      };
    },
  });
}

export default function Home() {
  const { session, profile } = useAuth();
  const toShip = useToShipCount();
  const { data: notifs } = useNotifications();
  const { data: activeMissions = [] } = useActiveMissionsJour();
  const [showMore, setShowMore] = useState(false);
  const stockKpis = useStockDashboardKpis(profile?.role === 'responsable_stock');
  const ordoKpis = useOrdoVisibiliteKpis(profile?.role === 'ordo' || profile?.role === 'responsable');
  const canSeeEchanges = !!profile && ['ordo', 'responsable', 'commercial', 'graphiste', 'admin'].includes(profile.role);
  const { data: unreadEchanges = 0 } = useQuery({
    queryKey: ['commande_echanges', 'unread_count', session?.user.id],
    enabled: canSeeEchanges && Boolean(session?.user.id),
    queryFn: async () => {
      const uid = session!.user.id;
      const { data, error } = await supabase
        .from('commande_echanges')
        .select('id, created_by, destinataire_id')
        .eq('lu', false)
        .limit(100);
      if (error) return 0;
      return (data ?? []).filter((r) => r.created_by !== uid && (r.destinataire_id === uid || ['ordo', 'responsable'].includes(profile!.role))).length;
    },
  });
  if (!profile) return null;
  const r = profile.role;
  const worker = (STAGES as string[]).includes(r);
  const unreadNotifs = notifs?.filter((n) => !n.lu && n.type !== 'message').length ?? 0;
  const activeMissionCount = filterMissionsForRole(activeMissions, r).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="border-l-4 border-brand pl-3">
        <h1 className="font-serif text-2xl font-bold text-ink">{ROLE_LABELS[r]}</h1>
        <p className="text-xs text-gray-500">Suivi de commande et de production · Tenue Pro</p>
      </div>

      {/* Accès rapide vers la page dédiée Mission du jour (sans encombrer l'accueil) */}
      <RowLink
        to="/mission-du-jour"
        icon={<IconTarget className="text-brand" />}
        title="Mission du jour — Priorités"
        sub={
          activeMissionCount > 0
            ? `${activeMissionCount} priorité${activeMissionCount > 1 ? 's' : ''} en cours · ouvrir la page dédiée`
            : 'Consulter ou gérer les priorités de livraison sur la page dédiée'
        }
        badge={activeMissionCount}
      />

      {r === 'rd' && (
        <>
          <Link
            to="/rd-collections"
            className="flex min-h-[64px] items-center justify-between rounded-xl bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">R&amp;D — Nouvelle Collection</div>
              <div className="text-xs text-white/85">Tentatives V1/V2…, tracé, chaîne R&amp;D et validation Manager tête de série</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/alertes" icon={<IconBell />} title="Alertes & Messagerie interne" sub="Demandes de nouvelles collections et validations Manager" badge={unreadNotifs} />
        </>
      )}

      {r === 'graphiste' && (
        <>
          <Link
            to="/etape/graphiste"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Conceptions Logo (Graphiste)</div>
              <div className="text-xs text-white/85">Insérer des logos (.AI, .PDF, .SVG, .PNG, .JPG…) vers Broderie, Picage &amp; Impression DTF</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <Section title="Commandes & Messagerie">
            <RowLink to="/alertes-changement" icon={<IconBell />} title="Alerte de changement commande" sub="Signaler un changement (logo, conception, quantité, couleur) à l'Impression & Presse" />
            <RowLink to="/sav-client" icon={<IconReport />} title="SAV Client & Retours" sub="Enregistrer et suivre les retours, échanges et incidents clients" />
            <RowLink to="/echanges-commandes" icon={<IconBell />} title="Échanges Ordo / Manager (par commande)" sub="Messages et notes directs sur vos commandes" badge={unreadEchanges} />
            <RowLink to="/nouvelle-commande" icon={<IconUpload />} title="Nouvelle commande" sub="Créer et enregistrer une nouvelle commande" />
            <RowLink to="/clients" icon={<IconUsers />} title="Clients & Téléphones" sub="Téléphone principal, secours, hors service & anti-doublon" />
            <RowLink to="/suivi-commandes" icon={<IconChart />} title="Liste des commandes" sub="Consulter toutes les commandes et leur suivi" />
            <RowLink to="/alertes" icon={<IconBell />} title="Messagerie interne & Alertes" sub="Envoyer et recevoir des messages avec toute l'équipe" badge={unreadNotifs} />
          </Section>

          <Section title="Consultation stocks (lecture seule)">
            <RowLink to="/reservations" icon={<IconStock />} title="Stock produits finis" sub="Consulter les produits finis disponibles (lecture seule)" />
            <RowLink to="/etape/semi_fini" icon={<IconLayers />} title="Stock Semi-fini" sub="Consulter le stock semi-fini disponible (lecture seule)" />
          </Section>
        </>
      )}

      {r === 'modeliste' && (
        <>
          <Link
            to="/etape/modeliste"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Fiche Modéliste</div>
              <div className="text-xs text-white/85">Fiches, fichiers .plt vers Traceur et historique</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/ma-journee" icon={<IconCalendar />} title="Ma journée" sub="Liste rapide et comptes rendus" />
        </>
      )}

      {r === 'traceur' && (
        <>
          <Link
            to="/etape/traceur"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Fiche Traceur</div>
              <div className="text-xs text-white/85">N°T/Ref, laizes, tissus, quantités et tracés</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/besoin" icon={<IconCalc />} title="Demande" sub="Envoyer vos demandes de tissu au Magasin et suivre leur statut" />
          <RowLink to="/ma-journee" icon={<IconCalendar />} title="Ma journée" sub="Liste rapide et comptes rendus" />
        </>
      )}

      {worker && (
        <>
          <Link
            to="/ma-journee"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Ma journée · {STAGE_LABELS[r as Etape]}</div>
              <div className="text-xs text-white/85">Checklist du jour, photos et comptes rendus</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>

          <Section title="Mon poste & mes tâches">
            <RowLink to={`/etape/${r}`} icon={<IconLayers />} title={`Ouvrir mon poste · ${STAGE_LABELS[r as Etape]}`} sub="Voir et traiter les ordres et fiches assignés" />
            <Counters />
            <RowLink to="/taches" icon={<IconCheck />} title="Liste de mes tâches" sub="Historique et ordres en cours" />
            {r === 'etiquetage' && (
              <>
                <RowLink to="/sortie-chaine" icon={<IconTruck />} title="Sortie vers chaîne" sub="Choisir semi-fini, chaîne & quantités (mise à jour auto stock)" />
                <RowLink to="/etape/semi_fini" icon={<IconStock />} title="Stock Semi-fini" sub="Consulter et gérer le stock coupé / prêt à couture" />
                <RowLink to="/reclamations" icon={<IconReport />} title="Réclamations sous-traitant" sub="Signaler les pièces manquantes et suivre les retours" />
              </>
            )}
          </Section>
        </>
      )}

      {r === 'admin' && (
        <>
          <Link
            to="/tableau"
            className="flex min-h-[68px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div className="flex items-center gap-3">
              <IconChart width={24} height={24} />
              <div>
                <div className="font-serif text-lg font-bold">Pilotage &amp; KPIs</div>
                <div className="text-xs text-white/85">Tableau de bord atelier, charge, débit et indicateurs</div>
              </div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>

          <Section title="Vision & Pilotage (lecture seule)">
            <RowLink
              to="/rd-collections"
              icon={<IconLayers />}
              title="R&D — Nouvelle Collection"
              sub="Créer une collection avec image et valider les échantillons (Tête de série)"
            />
            <RowLink
              to="/bilan"
              icon={<IconReport />}
              title="Bilan & Comptes rendus"
              sub="Bilan par département, période (du… au…), réalisations, PDF & CSV"
            />
            <RowLink
              to="/suivi-commandes"
              icon={<IconChart />}
              title="Suivi des commandes"
              sub="Vue globale en lecture seule + notes internes"
            />
            <RowLink
              to="/inventaire-journalier"
              icon={<IconStock />}
              title="Inventaire journalier & TEP (lecture)"
              sub="Consulter les entrées/sorties du jour, catalogue Tenue Pro et TEP"
            />
            <RowLink
              to="/referentiel-articles"
              icon={<IconLayers />}
              title="Référentiel Articles & Arbitrage"
              sub="Arbitrer les anciennes écritures avec photo, gérer les articles officiels"
            />
            <RowLink
              to="/clients"
              icon={<IconUsers />}
              title="Clients & Téléphones"
              sub="Téléphone principal, secours, hors service, inversion & historique"
            />
            <RowLink
              to="/rapport-erreurs"
              icon={<IconReport />}
              title="Rapport mensuel des erreurs"
              sub="Corrections tracées, téléphones, doublons, inventaire et blocages"
            />
            <RowLink
              to="/reservations"
              icon={<IconStock />}
              title="Stock produits finis & Réservations"
              sub="Consulter le stock fini et les réservations"
            />
            <RowLink
              to="/etape/semi_fini"
              icon={<IconLayers />}
              title="Stock Semi-fini (lecture)"
              sub="Consulter le stock semi-fini et son bilan journalier"
            />
            <RowLink
              to="/alertes"
              icon={<IconBell />}
              title="Messages internes & Alertes"
              sub="Envoyer un message interne à Ordo / l'équipe et consulter les alertes"
              badge={unreadNotifs}
            />
          </Section>

          <Section title="Gestion des comptes">
            <RowLink to="/equipe" icon={<IconUsers />} title="Équipe & accès" sub="Créer les comptes utilisateurs et gérer les rôles" />
          </Section>
        </>
      )}

      {(r === 'ordo' || r === 'responsable') && (
        <>
          {/* Les actions opérationnelles quotidiennes (Ordo / Responsable) */}
          <Link
            to="/plan-du-jour"
            className="flex min-h-[68px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div className="flex items-center gap-3">
              <IconCalendar width={24} height={24} />
              <div>
                <div className="font-serif text-lg font-bold">Donner les ordres</div>
                <div className="text-xs text-white/85">Plan du jour · assigner les tâches &amp; dispatch Étiquetage</div>
              </div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>

          {/* Visibilité rapide Ordo : Pauses Chaîne Express, Ruptures stock, Demandes tissu */}
          <div className="grid grid-cols-3 gap-2">
            <Link
              to="/etape/rd-express"
              className={`flex flex-col items-center justify-center rounded-xl border p-2.5 text-center transition-colors hover:border-brand ${
                (ordoKpis.data?.pausesExpress ?? 0) > 0 ? 'border-amber-400 bg-amber-50' : 'border-gray-200 bg-white'
              }`}
            >
              <span className={`text-xl font-extrabold ${(ordoKpis.data?.pausesExpress ?? 0) > 0 ? 'text-amber-900' : 'text-ink'}`}>
                {ordoKpis.data?.pausesExpress ?? 0}
              </span>
              <span className="text-[11px] font-semibold text-gray-700">⏸ Pauses Express</span>
              {(ordoKpis.data?.pausedResteCoupe ?? 0) > 0 && (
                <span className="text-[10px] font-bold text-amber-800">{ordoKpis.data?.pausedResteCoupe} coupées</span>
              )}
            </Link>
            <Link
              to="/plan-du-jour"
              className={`flex flex-col items-center justify-center rounded-xl border p-2.5 text-center transition-colors hover:border-brand ${
                (ordoKpis.data?.manquesEnAttente ?? 0) > 0 ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white'
              }`}
            >
              <span className={`text-xl font-extrabold ${(ordoKpis.data?.manquesEnAttente ?? 0) > 0 ? 'text-brand' : 'text-ink'}`}>
                {ordoKpis.data?.manquesEnAttente ?? 0}
              </span>
              <span className="text-[11px] font-semibold text-gray-700">🚨 Ruptures stock</span>
            </Link>
            <Link
              to="/besoin"
              className={`flex flex-col items-center justify-center rounded-xl border p-2.5 text-center transition-colors hover:border-brand ${
                (ordoKpis.data?.demandesTissu ?? 0) > 0 ? 'border-blue-300 bg-blue-50' : 'border-gray-200 bg-white'
              }`}
            >
              <span className={`text-xl font-extrabold ${(ordoKpis.data?.demandesTissu ?? 0) > 0 ? 'text-blue-900' : 'text-ink'}`}>
                {ordoKpis.data?.demandesTissu ?? 0}
              </span>
              <span className="text-[11px] font-semibold text-gray-700">🧵 Demandes tissu</span>
            </Link>
          </div>

          <Section title="Suivi & retours">
            <RowLink
              to="/echanges-commandes"
              icon={<IconUsers />}
              title="Échanges Commercial & Graphiste"
              sub="Communiquer et envoyer des notes ciblées sur une commande précise"
              badge={unreadEchanges}
            />
            <RowLink
              to="/suivi-commandes"
              icon={<IconChart />}
              title="Suivi des commandes & Devis"
              sub="État par commande, devis PDF, pauses Express & branches Broderie/DTF"
            />
            <RowLink
              to="/etape/rd-express"
              icon={<IconCheck />}
              title="Poste R&D & Chaîne Express"
              sub="Priorités, reçus Coupe, pauses (restes coupés) & descente finition"
              badge={ordoKpis.data?.pausesExpress}
            />
            <RowLink
              to="/chef-chaine"
              icon={<IconLayers />}
              title="Chef Chaîne 1 & 2"
              sub="Commandes par chaîne, réceptions d'Étiquetage & fin de fabrication"
            />
            <RowLink
              to="/rd-collections"
              icon={<IconLayers />}
              title="R&D — Nouvelle Collection"
              sub="Lancer une nouvelle collection (image) et valider les échantillons"
            />
            <RowLink
              to="/sortie-chaine"
              icon={<IconTruck />}
              title="Sortie vers chaîne"
              sub="Envoyer semi-fini vers Chaîne 1/2/Express/Sous-traitant (stock auto)"
            />
            <RowLink
              to="/bilan"
              icon={<IconReport />}
              title="Comptes rendus"
              sub="Bilan du jour, réalisations, photos, PDF & CSV"
            />
            <RowLink
              to="/reclamations"
              icon={<IconReport />}
              title="Réclamations Atelier / Sous-traitants"
              sub="Pièces manquantes, vérification restes et suivi sous-traitant"
            />
            <RowLink
              to="/sav-client"
              icon={<IconBell />}
              title="SAV Client & Retours"
              sub="Réclamations clients, retours, échanges et décisions"
            />
            <RowLink
              to="/alertes"
              icon={<IconBell />}
              title="Alertes"
              sub="Sorties R&D/Express → Finition, pauses, blocages et retards"
              badge={unreadNotifs}
            />
          </Section>

          <div>
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between rounded border border-gray-200 bg-surface px-4 text-xs font-semibold text-gray-600"
            >
              <span>{showMore ? '▾ Masquer les autres postes & outils' : '▸ Tous les postes atelier, stocks & outils'}</span>
            </button>

            {showMore && (
              <div className="mt-2 flex flex-col gap-2">
                <RowLink to="/etape/graphiste" icon={<IconLayers />} title="Poste Graphiste (Logos)" sub="Conceptions logo (.AI, .PDF, .SVG, .PNG) vers Broderie & DTF" />
                <RowLink to="/etape/modeliste" icon={<IconLayers />} title="Poste Modéliste" sub="Fiches modéliste et fichiers .plt vers Traceur" />
                <RowLink to="/etape/traceur" icon={<IconLayers />} title="Poste Traceur" sub="Fiches tracé, laizes, tissus et demandes magasin" />
                <RowLink to="/etape/matelassage" icon={<IconLayers />} title="Poste Matelassage" sub="Suivi matelassage du jour" />
                <RowLink to="/etape/coupe" icon={<IconLayers />} title="Poste Coupe" sub="File de coupe et pièces coupées envoyées en semi-fini" />
                <RowLink to="/etape/etiquetage" icon={<IconLayers />} title="Poste Étiquetage" sub="Reste coupé, prêt couture & chaînes" />
                <RowLink to="/etape/impression" icon={<IconLayers />} title="Poste Impression (DTF)" sub="Test, validation, lancement & presse DTF" />
                <RowLink to="/etape/agent-impression" icon={<IconLayers />} title="Poste Agent Impression" sub="Commencer / Fin d'impression + conception + alerte Stock" />
                <RowLink to="/etape/picage" icon={<IconLayers />} title="Poste Picage (Broderie)" sub="Test, validation & fiche technique Wilcom" />
                <RowLink to="/etape/broderie" icon={<IconLayers />} title="Poste Machine Broderie" sub="Démarrer / Terminer & durée automatique" />
                <RowLink to="/etape/semi_fini" icon={<IconStock />} title="Stock Semi-fini & Sorties chaîne" sub="État actuel coupé / prêt à couture et sorties" />
                <RowLink to="/inventaire-journalier" icon={<IconStock />} title="Inventaire journalier & TEP (lecture)" sub="Consulter l'inventaire du jour, catalogue Tenue Pro et TEP" />
                <RowLink to="/inventaire-magasin" icon={<IconStock />} title="Inventaire Magasin (Matières Premières)" sub="Référentiel tissus, mercerie & emballage · saisie journalière" />
                <RowLink to="/reservations" icon={<IconStock />} title="Réservation produit existant" sub="Produits finis réservés depuis le stock" />
                <RowLink to="/referentiel-articles" icon={<IconLayers />} title="Référentiel Articles & Arbitrage" sub="Arbitrer les lignes incertaines avec photo et gérer les articles officiels" />
                <RowLink to="/clients" icon={<IconUsers />} title="Clients & Téléphones" sub="Téléphone principal, secours, hors service, inversion & historique" />
                <RowLink to="/rapport-erreurs" icon={<IconReport />} title="Rapport mensuel des erreurs" sub="Corrections tracées, téléphones, doublons, inventaire et blocages" />
                <RowLink to="/workflow" icon={<IconSettings />} title="Règles d'enchaînement" sub="Chaîne auto & horaires d'alertes" />
                <RowLink to="/ordres" icon={<IconLayers />} title="Ordres de production" sub="Suivi par étape et file de coupe" />
                <RowLink to="/tableau" icon={<IconChart />} title="Tableau de bord & KPIs" sub="Vue globale direction, charge et indicateurs" />
                <RowLink to="/a-expedier" icon={<IconTruck />} title="À expédier" sub="Lignes en attente" badge={toShip.data} />
                <RowLink to="/besoin" icon={<IconCalc />} title="Besoin & Matières" sub="Stock et consommations" />
              </div>
            )}
          </div>
        </>
      )}

      {r === 'commercial' && (
        <>
          <Link
            to="/nouvelle-commande"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">+ Nouvelle commande personnalisée</div>
              <div className="text-xs text-white/85">Client, tailles, DTF/broderie, logo et photo</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>

          <Section title="Suivi commandes">
            <RowLink to="/alertes-changement" icon={<IconBell />} title="Alerte de changement commande" sub="Signaler un changement (logo, conception, quantité, couleur) à l'Impression & Presse" />
            <RowLink to="/sav-client" icon={<IconReport />} title="SAV Client & Retours" sub="Enregistrer et suivre les retours, échanges et incidents clients" />
            <RowLink to="/echanges-commandes" icon={<IconBell />} title="Échanges Ordo / Manager (par commande)" sub="Messages et notes directs sur vos commandes" badge={unreadEchanges} />
            <RowLink to="/suivi-commandes" icon={<IconChart />} title="Suivi des commandes" sub="Consulter, modifier ou supprimer les commandes non livrées" />
            <RowLink to="/clients" icon={<IconUsers />} title="Clients & Téléphones" sub="Téléphone principal, secours, hors service & anti-doublon" />
            <RowLink to="/a-expedier" icon={<IconTruck />} title="À expédier" sub="Lignes restantes en temps réel" badge={toShip.data} />
          </Section>

          <Section title="Consultation stocks & inventaire">
            <RowLink to="/inventaire-journalier" icon={<IconStock />} title="Inventaire journalier & TEP" sub="Consulter les entrées/sorties du jour (lecture seule)" />
            <RowLink to="/reservations" icon={<IconStock />} title="Stock produits finis" sub="Consulter les produits finis disponibles (lecture seule)" />
            <RowLink to="/etape/semi_fini" icon={<IconLayers />} title="Stock Semi-fini" sub="Consulter le stock semi-fini disponible (lecture seule)" />
          </Section>
        </>
      )}

      {r === 'magasin' && (
        <>
          <Link
            to="/besoin"
            className="flex min-h-[64px] items-center justify-between rounded-xl bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Sorties &amp; Retours tissu</div>
              <div className="text-xs text-white/85">Demandes tissu du Traceur, envois Matelassage &amp; retours par date</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>

          <Section title="Gestion Magasin">
            <RowLink to="/inventaire-magasin" icon={<IconStock />} title="Inventaire journalier — Matières Premières" sub="Saisir entrées, sorties et stock final (Tissus, Mercerie, Emballage)" />
            <RowLink to="/alertes" icon={<IconBell />} title="Alertes & Messagerie interne" sub="Demandes tissu du Traceur et messages avec l'équipe" badge={unreadNotifs} />
          </Section>
        </>
      )}

      {r === 'responsable_stock' && (
        <>
          {/* KPIs en direct pour piloter stock produits finis & livraisons */}
          <div className="grid grid-cols-3 gap-2">
            <Link to="/suivi-commandes" className="flex flex-col items-center justify-center rounded border border-gray-200 bg-white p-3 text-center transition-colors hover:border-brand">
              <span className="text-2xl font-bold text-ink">{stockKpis.data?.commandesEnCours ?? '—'}</span>
              <span className="mt-0.5 text-xs font-medium text-gray-600">Commandes en cours</span>
            </Link>
            <Link to="/a-expedier" className={`flex flex-col items-center justify-center rounded border p-3 text-center transition-colors hover:border-brand ${(toShip.data ?? 0) > 0 ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
              <span className={`text-2xl font-bold ${(toShip.data ?? 0) > 0 ? 'text-amber-800' : 'text-ink'}`}>{toShip.data ?? 0}</span>
              <span className="mt-0.5 text-xs font-medium text-gray-600">Lignes à livrer</span>
            </Link>
            <Link to="/reservations" className="flex flex-col items-center justify-center rounded border border-gray-200 bg-white p-3 text-center transition-colors hover:border-brand">
              <span className="text-2xl font-bold text-blue-800">{stockKpis.data?.reservationsActives ?? '—'}</span>
              <span className="mt-0.5 text-xs font-medium text-gray-600">Réservations actives</span>
            </Link>
          </div>

          <Section title="1 · Suivi & Livraison">
            <RowLink to="/suivi-commandes" icon={<IconChart />} title="Suivi de toutes les commandes" sub="État en direct, étapes et branches Broderie / DTF jusqu'à livraison" badge={stockKpis.data?.commandesEnCours} />
            <RowLink to="/a-expedier" icon={<IconTruck />} title="À expédier / Livraison" sub="Valider les lignes prêtes, colisage & suivi livraisons en retard" badge={toShip.data} />
            <RowLink to="/sav-client" icon={<IconReport />} title="SAV Client & Retours" sub="Retours clients, manquants livraison et échanges" />
          </Section>

          <Section title="2 · Stock & Réservations">
            <RowLink to="/inventaire-journalier" icon={<IconStock />} title="Inventaire journalier & TEP" sub="Saisir entrées/sorties du jour (Catalogue Tenue Pro + TEP)" />
            <RowLink to="/reservations" icon={<IconStock />} title="Réservation produit existant" sub="Réserver et préparer les produits finis existants en stock" badge={stockKpis.data?.reservationsActives} />
            <RowLink to="/etape/semi_fini" icon={<IconLayers />} title="Stock Semi-fini" sub="Consulter le stock coupé / prêt à couture et les sorties chaîne" />
          </Section>

          <Section title="3 · Quotidien & Alertes">
            <RowLink to="/ma-journee" icon={<IconCalendar />} title="Ma journée" sub="Tâches du jour et réceptions atelier" />
            <RowLink to="/alertes" icon={<IconBell />} title="Alertes" sub="Livraisons à risque, ruptures et lots prêts" badge={unreadNotifs} />
          </Section>
        </>
      )}

      {r === 'responsable_impression' && (
        <>
          <Link
            to="/etape/impression"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Responsable Impression (DTF)</div>
              <div className="text-xs text-white/85">Réception pièces, validation tests DTF (1 clic) &amp; répartition Presses 1/2/3</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/etape/machine-dtf" icon={<IconLayers />} title="Suivi Machine DTF" sub="Tests logo, photos et sorties de films DTF" />
          <RowLink to="/etape/agent-impression" icon={<IconLayers />} title="Suivi Presses (1, 2, 3)" sub="Voir les commandes affectées aux presses" />
          <RowLink to="/ma-journee" icon={<IconCalendar />} title="Ma journée" sub="Liste rapide et comptes rendus" />
        </>
      )}

      {r === 'responsable_machine_dtf' && (
        <>
          <Link
            to="/etape/machine-dtf"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Responsable Machine DTF</div>
              <div className="text-xs text-white/85">Réception directe commandes : test logo + photo &amp; sortie des films DTF</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/alertes" icon={<IconBell />} title="Alertes" sub="Nouvelles demandes de test et détails de tirage" badge={unreadNotifs} />
        </>
      )}

      {r === 'agent_impression' && (
        <>
          <Link
            to="/etape/agent-impression"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Poste Agent Impression (Historique)</div>
              <div className="text-xs text-white/85">Historique des commandes imprimées</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/alertes" icon={<IconBell />} title="Alertes" sub="Nouvelles commandes envoyées à imprimer" badge={unreadNotifs} />
        </>
      )}

      {(r === 'presse_1' || r === 'presse_2' || r === 'presse_3') && (
        <>
          <Link
            to="/etape/agent-impression"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Poste {r === 'presse_1' ? 'Presse 1' : r === 'presse_2' ? 'Presse 2' : 'Presse 3'}</div>
              <div className="text-xs text-white/85">Tâches DTF affectées à cette presse, réception pièces &amp; exécution</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/demandes-achat" icon={<IconCalc />} title="Demandes d'achat" sub="Commander film DTF, encres, poudre, papier de protection…" />
          <RowLink to="/alertes" icon={<IconBell />} title="Alertes" sub="Notifications de nouvelles tâches presse" badge={unreadNotifs} />
        </>
      )}

      {r === 'finition' && (
        <>
          <Link
            to="/finition"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Poste Contrôle</div>
              <div className="text-xs text-white/85">Contrôle, emballage, retouches &amp; remise Stock (Prêt non stocké → Fini stocké → Livré)</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/demandes-achat" icon={<IconCalc />} title="Demandes d'achat" sub="Sacs transparents, cartons, scotch, étiquettes…" />
          <RowLink to="/alertes" icon={<IconBell />} title="Alertes" sub="Notifications de fin de chaîne et personnalisation" badge={unreadNotifs} />
        </>
      )}

      {r === 'finance' && (
        <>
          <Link
            to="/finance"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Direction Financière &amp; Achats</div>
              <div className="text-xs text-white/85">Approuver, refuser, reporter ou ajuster les quantités &amp; sortir les Bons d&apos;achat PDF</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/demandes-achat" icon={<IconCalc />} title="Demandes d'achat" sub="Consulter toutes les demandes d'achat par service" />
          <RowLink to="/inventaire-magasin" icon={<IconStock />} title="Inventaire Magasin (Matières Premières)" sub="Consulter les stocks et mouvements quotidiens matières premières" />
          <RowLink to="/alertes" icon={<IconBell />} title="Alertes" sub="Notifications demandes d'achat et finance" badge={unreadNotifs} />
        </>
      )}

      {r === 'responsable_picage' && (
        <>
          <Link
            to="/etape/picage"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Responsable Picage (Broderie)</div>
              <div className="text-xs text-white/85">Test logo, validation & fiche technique Wilcom</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/ma-journee" icon={<IconCalendar />} title="Ma journée" sub="Liste rapide et comptes rendus" />
        </>
      )}

      {r === 'responsable_broderie' && (
        <>
          <Link
            to="/etape/broderie"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Responsable Machine Broderie</div>
              <div className="text-xs text-white/85">Démarrer / Terminer avec calcul automatique du temps</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/ma-journee" icon={<IconCalendar />} title="Ma journée" sub="Liste rapide et comptes rendus" />
        </>
      )}

      {r === 'responsable_rd_express' && (
        <>
          <Link
            to="/etape/rd-express"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">Responsable R&amp;D &amp; Chaîne Express</div>
              <div className="text-xs text-white/85">Priorités, articles reçus d&apos;après Coupe, pauses priorité &amp; descente finition</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/suivi-commandes" icon={<IconChart />} title="Suivi des commandes" sub="Vue globale des commandes et avancement" />
          <RowLink to="/alertes" icon={<IconBell />} title="Alertes" sub="Notifications atelier" badge={unreadNotifs} />
        </>
      )}

      {(r === 'chef_chaine_1' || r === 'chef_chaine_2') && (
        <>
          <Link
            to="/chef-chaine"
            className="flex min-h-[64px] items-center justify-between rounded bg-brand px-5 py-4 text-white shadow-sm hover:bg-brand-dark"
          >
            <div>
              <div className="font-serif text-lg font-bold">{ROLE_LABELS[r]}</div>
              <div className="text-xs text-white/85">Commandes, images articles, pièces reçues d&apos;Étiquetage</div>
            </div>
            <IconChevron width={22} height={22} />
          </Link>
          <RowLink to="/alertes" icon={<IconBell />} title="Alertes" sub="Notifications atelier" badge={unreadNotifs} />
        </>
      )}

      {/* Accès universel au Centre de Formation Tenue Pro pour tous les postes */}
      <Link
        to="/formation"
        className="flex items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-indigo-950 shadow-sm transition-colors hover:border-indigo-400 hover:bg-indigo-100/70"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-700 text-lg text-white">
            🎓
          </span>
          <div>
            <div className="font-serif text-sm font-bold text-indigo-950">
              Centre de Formation — {ROLE_LABELS[r]} (FR / تونسي)
            </div>
            <div className="text-[11px] text-indigo-900/80">
              Ma formation · Checklist du jour · Aide boutons · Erreurs · Tutoriels · Test de validation
            </div>
          </div>
        </div>
        <IconChevron width={18} height={18} />
      </Link>
    </div>
  );
}
