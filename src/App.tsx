import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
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
const Picage = lazy(() => import('./pages/Picage'));
const Broderie = lazy(() => import('./pages/Broderie'));
const RdExpress = lazy(() => import('./pages/RdExpress'));

function Protected({ children }: { children: ReactNode }) {
  const { session, profile, loading, signOut } = useAuth();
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
          <Route path="etape/modeliste" element={<Guard roles={['modeliste', 'responsable', 'admin']}><Modeliste /></Guard>} />
          <Route path="etape/traceur" element={<Guard roles={['traceur', 'responsable', 'admin']}><Traceur /></Guard>} />
          <Route path="etape/matelassage" element={<Guard roles={['matelassage', 'responsable', 'admin']}><Matelassage /></Guard>} />
          <Route path="etape/coupe" element={<Guard roles={['coupe', 'responsable', 'admin']}><Coupe /></Guard>} />
          <Route path="etape/etiquetage" element={<Guard roles={['etiquetage', 'responsable', 'admin']}><Etiquetage /></Guard>} />
          <Route path="etape/semi_fini" element={<Guard roles={['etiquetage', 'responsable', 'admin']}><SemiFini /></Guard>} />
          <Route path="etape/impression" element={<Guard roles={R.impression}><Impression /></Guard>} />
          <Route path="etape/picage" element={<Guard roles={R.picage}><Picage /></Guard>} />
          <Route path="etape/broderie" element={<Guard roles={R.broderie}><Broderie /></Guard>} />
          <Route path="etape/rd-express" element={<Guard roles={R.rdExpress}><RdExpress /></Guard>} />
          <Route path="suivi-commandes" element={<Guard roles={R.suiviCommandes}><SuiviCommandes /></Guard>} />
          <Route path="reservations" element={<Guard roles={R.reservations}><ReservationsStock /></Guard>} />
          <Route path="ticket/:ordreId" element={<Ticket />} />
          <Route path="taches" element={<Guard roles={R.taches}><Taches /></Guard>} />
          <Route path="ordres" element={<Guard roles={R.ordres}><Ordres /></Guard>} />
          <Route path="tableau" element={<Guard roles={R.tableau}><Tableau /></Guard>} />
          <Route path="alertes" element={<Alertes />} />
          <Route path="equipe" element={<Guard roles={R.equipe}><Equipe /></Guard>} />
          <Route path="plan-du-jour" element={<Guard roles={R.planDuJour}><PlanDuJour /></Guard>} />
          <Route path="ma-journee" element={<Guard roles={R.maJournee}><MaJournee /></Guard>} />
          <Route path="bilan" element={<Guard roles={R.bilan}><BilanJournee /></Guard>} />
          <Route path="workflow" element={<Guard roles={R.workflow}><ReglesWorkflow /></Guard>} />
          <Route path="reclamations" element={<Guard roles={R.reclamations} denyPrimary={['traceur', 'commercial']}><Reclamations /></Guard>} />
          <Route path="nouvelle-commande" element={<Guard roles={R.nouvelleCommande} denyPrimary={['traceur', 'responsable_impression', 'responsable_picage', 'responsable_broderie']}><NouvelleCommande /></Guard>} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
