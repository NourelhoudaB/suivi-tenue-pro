import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { NAV } from '../lib/nav';
import { ROLE_LABELS, T } from '../lib/constants';
import { useLateAlerts, useNotifications, useOfflineSync, useOnline, useRealtimeSync } from '../lib/hooks';
import { usePendingOps } from '../lib/offline';

export default function Layout() {
  const { profile, signOut } = useAuth();
  const online = useOnline();
  const pending = usePendingOps().length;
  const { data: notifs } = useNotifications();
  useRealtimeSync();
  useOfflineSync();
  useLateAlerts();
  const unread = notifs?.filter((n) => !n.lu).length ?? 0;
  const items = profile ? NAV[profile.role] : [];

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <header className="sticky top-0 z-40">
        <div className="bg-brand py-1 text-center font-serif text-sm font-bold tracking-wide text-white">{T.topBar}</div>
        <div className="flex items-center justify-between border-b border-gray-200 bg-white px-4 py-2">
          <img src="/logo.png" alt="TP Tenue Pro" className="-my-3 h-16 w-16 object-contain" />
          <div className="flex items-center gap-3 text-right">
            <div className="leading-tight">
              <div className="text-sm font-semibold">{profile?.full_name}</div>
              {profile && profile.full_name !== ROLE_LABELS[profile.role] && (
                <div className="text-xs text-gray-500">{ROLE_LABELS[profile.role]}</div>
              )}
            </div>
            <button onClick={signOut} className="min-h-[48px] rounded border border-gray-300 px-3 text-sm" aria-label={T.signOut}>⎋</button>
          </div>
        </div>
        {!online && <div className="bg-ink px-4 py-2 text-center text-sm text-white" role="alert">📴 {T.offline}</div>}
        {online && pending > 0 && (
          <div className="bg-orange-500 px-4 py-1 text-center text-sm text-white">⏳ {pending} modification(s) {T.pending}</div>
        )}
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-28 pt-4"><Outlet /></main>

      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)]" aria-label="Navigation principale">
        <ul className="mx-auto flex max-w-3xl">
          {items.map((it) => (
            <li key={it.to} className="flex-1">
              <NavLink
                to={it.to} end={it.to === '/'}
                className={({ isActive }) =>
                  `relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-serif font-bold ${
                    isActive ? 'border-t-2 border-brand text-brand' : 'border-t-2 border-transparent text-gray-600'}`}
              >
                <span className="text-xl" aria-hidden>{it.icon}</span>
                {it.label}
                {it.to === '/alertes' && unread > 0 && (
                  <span className="absolute right-[22%] top-1 min-w-[18px] rounded-full bg-brand px-1 text-center text-[11px] text-white">{unread}</span>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
