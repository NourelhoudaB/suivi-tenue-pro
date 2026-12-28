import { lazy, Suspense, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './lib/auth';
import { supabase } from './lib/supabase';
import { ROUTE_ROLES } from './lib/nav';
import Layout from './components/Layout';
import Login from './pages/Login';
import Home from './pages/Home';
import { Spinner } from './components/ui';
import { T } from './lib/constants';
import type { AppRole } from './lib/types';

const ImportPage = lazy(() => import('./pages/ImportPage'));
const AExpedier = lazy(() => import('./pages/AExpedier'));
const Besoin = lazy(() => import('./pages/Besoin'));
const Matieres = lazy(() => import('./pages/Matieres'));
const Modeliste = lazy(() => import('./pages/Modeliste'));
const Traceur = lazy(() => import('./pages/Traceur'));
const Matelassage = lazy(() => import('./pages/Matelassage'));
const Coupe = lazy(() => import('./pages/Coupe'));
const Etiquetage = lazy(() => import('./pages/Etiquetage'));
const SemiFini = lazy(() => import('./pages/SemiFini'));
const Ticket = lazy(() => import('./pages/Ticket'));
const Taches = lazy(() => import('./pages/Taches'));
const Ordres = lazy(() => import('./pages/Ordres'));
const Tableau = lazy(() => import('./pages/Tableau'));
const Alertes = lazy(() => import('./pages/Alertes'));
const Equipe = lazy(() => import('./pages/Equipe'));
const PlanDuJour = lazy(() => import('./pages/PlanDuJour'));
const MaJournee = lazy(() => import('./pages/MaJournee'));
const BilanJournee = lazy(() => import('./pages/BilanJournee'));
const ReglesWorkflow = lazy(() => import('./pages/ReglesWorkflow'));
const Reclamations = lazy(() => import('./pages/Reclamations'));
const NouvelleCommande = lazy(() => import('./pages/NouvelleCommande'));
const SuiviCommandes = lazy(() => import('./pages/SuiviCommandes'));
const ReservationsStock = lazy(() => import('./pages/ReservationsStock'));
const Impression = lazy(() => import('./pages/Impression'));
const MachineDtf = lazy(() => import('./pages/MachineDtf'));
const AgentImpression = lazy(() => import('./pages/AgentImpression'));
const Picage = lazy(() => import('./pages/Picage'));
const Broderie = lazy(() => import('./pages/Broderie'));
const RdExpress = lazy(() => import('./pages/RdExpress'));
const ChefChaine = lazy(() => import('./pages/ChefChaine'));
const Graphiste = lazy(() => import('./pages/Graphiste'));
const SortieChaine = lazy(() => import('./pages/SortieChaine'));
const RdCollections = lazy(() => import('./pages/RdCollections'));
const EchangesCommandes = lazy(() => import('./pages/EchangesCommandes'));
const InventaireJournalier = lazy(() => import('./pages/InventaireJournalier'));
const InventaireMagasin = lazy(() => import('./pages/InventaireMagasin'));
const SavClient = lazy(() => import('./pages/SavClient'));
const ReferentielArticles = lazy(() => import('./pages/ReferentielArticles'));
const ClientsGestion = lazy(() => import('./pages/ClientsGestion'));
const RapportErreurs = lazy(() => import('./pages/RapportErreurs'));
const MissionDuJour = lazy(() => import('./pages/MissionDuJour'));
const DemandesAchat = lazy(() => import('./pages/DemandesAchat'));
const Finance = lazy(() => import('./pages/Finance'));
const Finition = lazy(() => import('./pages/Finition'));
const AlertesChangement = lazy(() => import('./pages/AlertesChangement'));
const Formation = lazy(() => import('./pages/Formation'));

function ForcePasswordChange({ onDone, onSignOut }: { onDone: () => void; onSignOut: () => void }) {
  const [pwd, setPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (pwd.length < 6) return setErr('Le mot de passe doit contenir au moins 6 caractères.');
    if (pwd !== confirmPwd) return setErr('Les deux mots de passe ne correspondent pas.');
    setBusy(true);
    try {
      const { error: uErr } = await supabase.auth.updateUser({ password: pwd });
      if (uErr) throw uErr;
      const { error: rpcErr } = await supabase.rpc('clear_must_change_password');
      if (rpcErr) throw rpcErr;
      onDone();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Erreur lors du changement de mot de passe');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-6">
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="font-serif text-xl font-bold text-ink">Changement de mot de passe requis</h1>
        <p className="mt-1 text-xs text-gray-500">
          Pour votre première connexion, veuillez choisir un nouveau mot de passe personnel.
        </p>
        <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
          <input
            type="password"
            placeholder="Nouveau mot de passe (min. 6 caractères)"
            value={pwd}
            onChange={(e) => setPwd(e.target.value)}
            minLength={6}
            required
            className="min-h-[44px] rounded border border-gray-300 px-3 text-sm"
          />
          <input
            type="password"
            placeholder="Confirmer le nouveau mot de passe"
            value={confirmPwd}
            onChange={(e) => setConfirmPwd(e.target.value)}
            minLength={6}
            required
            className="min-h-[44px] rounded border border-gray-300 px-3 text-sm"
          />
          {err && <p className="rounded bg-red-50 px-3 py-2 text-xs font-semibold text-brand">{err}</p>}
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] rounded bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
          >
            {busy ? 'Enregistrement…' : 'Enregistrer le nouveau mot de passe'}
          </button>
          <button type="button" onClick={onSignOut} className="min-h-[40px] rounded border px-4 text-xs text-gray-600">
            {T.signOut}
          </button>
        </form>
      </div>
    </div>
  );
}

function Protected({ children }: { children: ReactNode }) {
  const { session, profile, loading, signOut } = useAuth();
  const qc = useQueryClient();
  if (loading) return <Spinner />;
  if (!session) return <Navigate to="/login" replace />;
  if (!profile || !profile.actif) {
    return (
      <div className="mx-auto max-w-sm p-8 text-center">
        <p className="mb-4 font-semibold">{T.accountPending}</p>
        <button className="min-h-[48px] rounded border px-4" onClick={signOut}>{T.signOut}</button>
      </div>
    );
  }
  if (profile.must_change_password) {
    return (
      <ForcePasswordChange
        onDone={() => qc.invalidateQueries({ queryKey: ['profile'] })}
        onSignOut={signOut}
      />
    );
  }
  return <>{children}</>;
}

function Guard({ roles, denyPrimary, children }: { roles: AppRole[]; denyPrimary?: AppRole[]; children: ReactNode }) {
  const { profile, hasAnyRole } = useAuth();
  if (!profile || !hasAnyRole(roles)) return <Navigate to="/" replace />;
  if (denyPrimary && denyPrimary.includes(profile.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

const R = ROUTE_ROLES;

export default function App() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<Protected><Layout /></Protected>}>
          <Route index element={<Home />} />
          <Route path="import" element={<Guard roles={R.import}><ImportPage /></Guard>} />
          <Route path="a-expedier" element={<Guard roles={R.aExpedier} denyPrimary={['traceur']}><AExpedier /></Guard>} />
          <Route path="besoin" element={<Guard roles={R.besoin} denyPrimary={['commercial']}><Besoin /></Guard>} />
          <Route path="matieres" element={<Guard roles={R.matieres} denyPrimary={['traceur']}><Matieres /></Guard>} />
          <Route path="etape/modeliste" element={<Guard roles={['modeliste', 'responsable', 'ordo']}><Modeliste /></Guard>} />
          <Route path="etape/traceur" element={<Guard roles={['traceur', 'responsable', 'ordo']}><Traceur /></Guard>} />
          <Route path="etape/matelassage" element={<Guard roles={['matelassage', 'responsable', 'ordo']}><Matelassage /></Guard>} />
          <Route path="etape/coupe" element={<Guard roles={['coupe', 'responsable', 'ordo']}><Coupe /></Guard>} />
          <Route path="etape/etiquetage" element={<Guard roles={['etiquetage', 'responsable', 'ordo']}><Etiquetage /></Guard>} />
          <Route path="etape/semi_fini" element={<Guard roles={['etiquetage', 'responsable', 'ordo', 'responsable_stock', 'commercial', 'graphiste', 'admin']}><SemiFini /></Guard>} />
          <Route path="sortie-chaine" element={<Guard roles={R.sortieChaine}><SortieChaine /></Guard>} />
          <Route path="etape/impression" element={<Guard roles={R.impression}><Impression /></Guard>} />
          <Route path="etape/machine-dtf" element={<Guard roles={R.machineDtf}><MachineDtf /></Guard>} />
          <Route path="etape/agent-impression" element={<Guard roles={R.agentImpression}><AgentImpression /></Guard>} />
          <Route path="etape/picage" element={<Guard roles={R.picage}><Picage /></Guard>} />
          <Route path="etape/broderie" element={<Guard roles={R.broderie}><Broderie /></Guard>} />
          <Route path="etape/rd-express" element={<Guard roles={R.rdExpress}><RdExpress /></Guard>} />
          <Route path="rd-collections" element={<Guard roles={R.rdCollections}><RdCollections /></Guard>} />
          <Route path="etape/graphiste" element={<Guard roles={R.graphiste}><Graphiste /></Guard>} />
          <Route path="chef-chaine" element={<Guard roles={R.chefChaine}><ChefChaine /></Guard>} />
          <Route path="suivi-commandes" element={<Guard roles={R.suiviCommandes} denyPrimary={['finance', 'finition']}><SuiviCommandes /></Guard>} />
          <Route path="echanges-commandes" element={<Guard roles={R.echangesCommandes}><EchangesCommandes /></Guard>} />
          <Route path="alertes-changement" element={<Guard roles={R.alertesChangement}><AlertesChangement /></Guard>} />
          <Route path="reservations" element={<Guard roles={R.reservations}><ReservationsStock /></Guard>} />
          <Route path="inventaire-journalier" element={<Guard roles={R.inventaireJournalier}><InventaireJournalier /></Guard>} />
          <Route path="inventaire-magasin" element={<Guard roles={R.inventaireMagasin}><InventaireMagasin /></Guard>} />
          <Route path="sav-client" element={<Guard roles={R.savClient}><SavClient /></Guard>} />
          <Route path="referentiel-articles" element={<Guard roles={R.referentielArticles}><ReferentielArticles /></Guard>} />
          <Route path="clients" element={<Guard roles={R.clients}><ClientsGestion /></Guard>} />
          <Route path="rapport-erreurs" element={<Guard roles={R.rapportErreurs}><RapportErreurs /></Guard>} />
          <Route path="ticket/:ordreId" element={<Ticket />} />
          <Route path="taches" element={<Guard roles={R.taches}><Taches /></Guard>} />
          <Route path="ordres" element={<Guard roles={R.ordres}><Ordres /></Guard>} />
          <Route path="tableau" element={<Guard roles={R.tableau}><Tableau /></Guard>} />
          <Route path="alertes" element={<Alertes />} />
          <Route path="mission-du-jour" element={<MissionDuJour />} />
          <Route path="formation" element={<Formation />} />
          <Route path="demandes-achat" element={<DemandesAchat />} />
          <Route path="finance" element={<Guard roles={R.finance}><Finance /></Guard>} />
          <Route path="finition" element={<Guard roles={R.finition}><Finition /></Guard>} />
          <Route path="equipe" element={<Guard roles={R.equipe}><Equipe /></Guard>} />
          <Route path="plan-du-jour" element={<Guard roles={R.planDuJour}><PlanDuJour /></Guard>} />
          <Route path="ma-journee" element={<Guard roles={R.maJournee}><MaJournee /></Guard>} />
          <Route path="bilan" element={<Guard roles={R.bilan}><BilanJournee /></Guard>} />
          <Route path="workflow" element={<Guard roles={R.workflow}><ReglesWorkflow /></Guard>} />
          <Route path="reclamations" element={<Guard roles={R.reclamations} denyPrimary={['traceur', 'commercial']}><Reclamations /></Guard>} />
          <Route path="nouvelle-commande" element={<Guard roles={R.nouvelleCommande} denyPrimary={['admin', 'responsable', 'ordo', 'modeliste', 'traceur', 'matelassage', 'coupe', 'etiquetage', 'semi_fini', 'responsable_stock', 'responsable_impression', 'responsable_machine_dtf', 'agent_impression', 'presse_1', 'presse_2', 'presse_3', 'responsable_picage', 'responsable_broderie', 'responsable_rd_express', 'chef_chaine_1', 'chef_chaine_2', 'finition', 'finance']}><NouvelleCommande /></Guard>} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
