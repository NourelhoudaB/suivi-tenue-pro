import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { NAV, type NavIcon } from '../lib/nav';
import { ROLE_LABELS, T } from '../lib/constants';
import { useLateAlerts, useNotifications, useOfflineSync, useOnline, useRealtimeSync } from '../lib/hooks';
import { usePendingOps } from '../lib/offline';
import { forceAppRefresh } from '../lib/pwa';
import { useTheme } from '../lib/theme';
import {
  IconBell, IconBox, IconCalc, IconCalendar, IconChart, IconCheck, IconHome,
  IconLayers, IconLogOut, IconQr, IconReport, IconStock, IconTarget, IconTruck,
} from './Icons';
import InternalMessengerBubble from './InternalMessengerBubble';
import { filterMissionsForRole, useActiveMissionsJour } from './MissionDuJourBanner';

const ICONS: Record<NavIcon, typeof IconHome> = {
  home: IconHome, box: IconBox, layers: IconLayers, chart: IconChart, bell: IconBell,
  truck: IconTruck, calc: IconCalc, check: IconCheck, qr: IconQr, stock: IconStock,
  calendar: IconCalendar, report: IconReport,
};

export default function Layout() {
  const { profile, signOut } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const online = useOnline();
  const pending = usePendingOps().length;
  const { data: notifs } = useNotifications();
  const { data: activeMissions = [] } = useActiveMissionsJour();
  useRealtimeSync();
  useOfflineSync();
  useLateAlerts();
  const unread = notifs?.filter((n) => !n.lu && n.type !== 'message').length ?? 0;
  const activeMissionCount = filterMissionsForRole(activeMissions, profile?.role).length;
  const items = (profile ? (NAV[profile.role] ?? []) : []).filter(Boolean);

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F7F5]">
      <header className="sticky top-0 z-40 shadow-[0_1px_3px_rgba(17,17,17,0.05)]">
        <div className="bg-brand py-1 text-center font-serif text-[11px] font-bold tracking-[0.18em] text-white uppercase">{T.topBar}</div>
        <div className="border-b border-gray-200/90 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-3 py-2 sm:px-6">
            <Link to="/" className="flex shrink-0 items-center gap-2">
              <img src="/logo.png" alt="TP Tenue Pro" className="-my-2 h-11 w-11 object-contain sm:h-14 sm:w-14" />
            </Link>
            <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={toggleTheme}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-gray-200 bg-white px-2 text-xs font-semibold text-ink transition-colors hover:border-brand hover:text-brand sm:min-h-[38px] sm:gap-1 sm:px-2.5"
                aria-label={isDark ? 'Passer en mode clair' : 'Passer en mode sombre'}
                title={isDark ? 'Mode clair' : 'Mode sombre'}
              >
                <span>{isDark ? '☀' : '🌙'}</span>
                <span className="hidden md:inline">{isDark ? 'Clair' : 'Sombre'}</span>
              </button>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => {
                  setRefreshing(true);
                  void forceAppRefresh();
                }}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center gap-1 rounded-lg border border-gray-200 bg-white px-2 text-xs font-semibold text-ink transition-colors hover:border-brand hover:text-brand disabled:opacity-50 sm:min-h-[38px] sm:px-2.5"
                aria-label="Actualiser la mise à jour"
                title="Charger la dernière version et actualiser les données"
              >
                <span className={refreshing ? 'inline-block animate-spin' : ''}>↻</span>
                <span className="hidden sm:inline">{refreshing ? 'MAJ…' : 'Actualiser'}</span>
              </button>
              {(profile?.role === 'commercial' || profile?.role === 'graphiste') && (
                <Link
                  to="/nouvelle-commande"
                  className="flex min-h-[36px] items-center justify-center gap-1 rounded-lg bg-brand px-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-brand-dark sm:min-h-[38px] sm:px-3"
                  aria-label="Nouvelle commande"
                  title="Créer une nouvelle commande"
                >
                  <span>+</span>
                  <span>Commande</span>
                </Link>
              )}
              {profile && (
                <Link
                  to="/formation"
                  className="flex min-h-[36px] min-w-[36px] items-center justify-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/90 px-2 text-xs font-bold text-indigo-900 transition-colors hover:border-indigo-500 hover:bg-indigo-700 hover:text-white sm:min-h-[38px] sm:px-2.5"
                  aria-label="Centre de Formation & Aide"
                  title="Centre de Formation Tenue Pro — Guide de mon poste (FR / تونسي)"
                >
                  <span>🎓</span>
                  <span className="hidden sm:inline">Formation</span>
                </Link>
              )}
              {profile && (
                <Link
                  to="/mission-du-jour"
                  className="relative flex min-h-[36px] min-w-[36px] items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50/90 px-2 text-xs font-semibold text-amber-950 transition-colors hover:border-brand hover:text-brand sm:min-h-[38px] sm:px-2.5"
                  aria-label="Mission du jour"
                  title="Mission du jour — Priorités"
                >
                  <IconTarget width={15} height={15} />
                  <span className="hidden sm:inline">Mission</span>
                  {activeMissionCount > 0 && (
                    <span className="min-w-[18px] rounded-full bg-brand px-1 text-center text-[10px] font-bold text-white">
                      {activeMissionCount}
                    </span>
                  )}
                </Link>
              )}
              {profile && (
                <Link
                  to="/alertes"
                  className="relative flex min-h-[36px] min-w-[36px] items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2 text-xs font-semibold text-ink transition-colors hover:border-gray-400 sm:min-h-[38px] sm:px-2.5"
                  aria-label="Alertes"
                  title="Alertes"
                >
                  <IconBell width={15} height={15} />
                  <span className="hidden sm:inline">Alertes</span>
                  {unread > 0 && (
                    <span className="min-w-[18px] rounded-full bg-brand px-1 text-center text-[10px] font-bold text-white">
                      {unread}
                    </span>
                  )}
                </Link>
              )}
              {profile && (
                <span className="hidden max-w-[140px] truncate rounded-lg bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink sm:inline-block">
                  {ROLE_LABELS[profile.role]}
                </span>
              )}
              <button
                type="button"
                onClick={signOut}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2 text-xs font-medium text-gray-600 transition-colors hover:border-brand hover:text-brand sm:min-h-[38px] sm:px-2.5"
                aria-label={T.signOut}
              >
                <IconLogOut width={15} height={15} />
                <span className="hidden sm:inline">{T.signOut}</span>
              </button>
            </div>
          </div>
        </div>
        {!online && <div className="bg-ink px-4 py-2 text-center text-xs font-medium text-white" role="alert">{T.offline}</div>}
        {online && pending > 0 && (
          <div className="bg-orange-500 px-4 py-1 text-center text-xs font-medium text-white">{pending} modification(s) {T.pending}</div>
        )}
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 pb-28 pt-5 sm:px-6 sm:pt-6"><Outlet /></main>

      <InternalMessengerBubble />

      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-gray-200/90 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_6px_rgba(17,17,17,0.04)] backdrop-blur" aria-label="Navigation principale">
        <ul className="mx-auto flex max-w-4xl">
          {items.map((it) => {
            const Icon = ICONS[it.icon];
            return (
              <li key={it.to} className="flex-1">
                <NavLink
                  to={it.to} end={it.to === '/'}
                  className={({ isActive }) =>
                    `relative flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition-colors ${
                      isActive ? 'border-t-2 border-brand text-brand font-semibold' : 'border-t-2 border-transparent text-gray-500 hover:text-ink'}`}
                >
                  <Icon width={20} height={20} />
                  <span className="truncate max-w-full">{it.label}</span>
                  {it.to === '/alertes' && unread > 0 && (
                    <span className="absolute right-[20%] top-1.5 min-w-[18px] rounded-full bg-brand px-1 text-center text-[10px] font-bold text-white">{unread}</span>
                  )}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
