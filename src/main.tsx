import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import { initPwaAutoUpdate } from './lib/pwa';
import { initTheme } from './lib/theme';
import App from './App';
import { AuthProvider } from './lib/auth';
import { ToastProvider } from './components/Toast';
import './index.css';

const DAY = 1000 * 60 * 60 * 24;
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'offlineFirst', staleTime: 10_000, gcTime: 7 * DAY, retry: 1, refetchOnWindowFocus: true },
    mutations: { networkMode: 'always' },
  },
});
const persister = createSyncStoragePersister({ storage: window.localStorage, key: 'stp_query_cache' });

initTheme();
initPwaAutoUpdate();

// Si un nouveau déploiement remplace les chunks lazy-loadés, recharger automatiquement au lieu d'afficher un écran blanc
window.addEventListener('vite:preloadError', () => {
  const key = 'stp_chunk_reloaded';
  if (!sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, '1');
    window.location.reload();
  }
});

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; isChunkError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, isChunkError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    const msg = String(error?.message || 'Erreur inattendue');
    const isChunkError = /dynamically imported module|Loading chunk|MIME type/i.test(msg);
    return { hasError: true, isChunkError, message: msg };
  }
  componentDidCatch(error: Error) {
    const msg = String(error?.message || '');
    if (/dynamically imported module|Loading chunk|MIME type/i.test(msg)) {
      const key = 'stp_chunk_reloaded';
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        window.location.reload();
      }
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-surface p-6 text-center">
          <div className="max-w-sm rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <h1 className="font-serif text-lg font-bold text-ink">
              {this.state.isChunkError ? 'Mise à jour disponible' : 'Une erreur est survenue'}
            </h1>
            <p className="mt-2 text-xs text-gray-600">{this.state.message}</p>
            <button
              type="button"
              onClick={() => {
                sessionStorage.removeItem('stp_chunk_reloaded');
                window.location.reload();
              }}
              className="mt-4 min-h-[44px] w-full rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark"
            >
              ↻ Actualiser l'application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: 7 * DAY }}>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <App />
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </PersistQueryClientProvider>
    </AppErrorBoundary>
  </React.StrictMode>,
);
