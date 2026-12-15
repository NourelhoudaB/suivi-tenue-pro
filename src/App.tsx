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

const Commandes = lazy(() => import('./pages/Commandes'));
const CommandeDetail = lazy(() => import('./pages/CommandeDetail'));
const ImportPage = lazy(() => import('./pages/ImportPage'));
const AExpedier = lazy(() => import('./pages/AExpedier'));
const Besoin = lazy(() => import('./pages/Besoin'));
const Matieres = lazy(() => import('./pages/Matieres'));
const Matelassage = lazy(() => import('./pages/Matelassage'));
const Coupe = lazy(() => import('./pages/Coupe'));
const Etiquetage = lazy(() => import('./pages/Etiquetage'));
const SemiFini = lazy(() => import('./pages/SemiFini'));
const Ticket = lazy(() => import('./pages/Ticket'));
const Scan = lazy(() => import('./pages/Scan'));
const Taches = lazy(() => import('./pages/Taches'));
const Ordres = lazy(() => import('./pages/Ordres'));
const Tableau = lazy(() => import('./pages/Tableau'));
const Alertes = lazy(() => import('./pages/Alertes'));
const Equipe = lazy(() => import('./pages/Equipe'));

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

function Guard({ roles, children }: { roles: AppRole[]; children: ReactNode }) {
  const { profile } = useAuth();
  if (!profile || !roles.includes(profile.role)) return <Navigate to="/" replace />;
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
          <Route path="commandes" element={<Guard roles={R.commandes}><Commandes /></Guard>} />
          <Route path="commandes/:id" element={<Guard roles={R.commandes}><CommandeDetail /></Guard>} />
          <Route path="import" element={<Guard roles={R.import}><ImportPage /></Guard>} />
          <Route path="a-expedier" element={<Guard roles={R.aExpedier}><AExpedier /></Guard>} />
          <Route path="besoin" element={<Guard roles={R.besoin}><Besoin /></Guard>} />
          <Route path="matieres" element={<Guard roles={R.matieres}><Matieres /></Guard>} />
          <Route path="etape/matelassage" element={<Guard roles={['matelassage', 'responsable', 'admin']}><Matelassage /></Guard>} />
          <Route path="etape/coupe" element={<Guard roles={['coupe', 'responsable', 'admin']}><Coupe /></Guard>} />
          <Route path="etape/etiquetage" element={<Guard roles={['etiquetage', 'responsable', 'admin']}><Etiquetage /></Guard>} />
          <Route path="etape/semi_fini" element={<Guard roles={['semi_fini', 'responsable', 'admin']}><SemiFini /></Guard>} />
          <Route path="ticket/:ordreId" element={<Ticket />} />
          <Route path="scan" element={<Guard roles={['semi_fini', 'etiquetage', 'responsable', 'admin']}><Scan /></Guard>} />
          <Route path="taches" element={<Guard roles={R.taches}><Taches /></Guard>} />
          <Route path="ordres" element={<Guard roles={R.ordres}><Ordres /></Guard>} />
          <Route path="tableau" element={<Guard roles={R.tableau}><Tableau /></Guard>} />
          <Route path="alertes" element={<Alertes />} />
          <Route path="equipe" element={<Guard roles={R.equipe}><Equipe /></Guard>} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
