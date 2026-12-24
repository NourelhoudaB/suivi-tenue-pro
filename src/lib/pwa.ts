import { registerSW } from 'virtual:pwa-register';

/**
 * Initialise la détection automatique des mises à jour PWA pour tous les comptes :
 * vérifie au démarrage, à chaque retour sur l'onglet et toutes les 60s, puis recharge
 * automatiquement dès qu'une nouvelle version du Service Worker prend le contrôle.
 */
let pwaInitialized = false;

export function initPwaAutoUpdate() {
  if (pwaInitialized) return;
  pwaInitialized = true;
  const hadSwController = 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller);
  let swReloading = false;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadSwController || swReloading) return;
      swReloading = true;
      try {
        localStorage.removeItem('stp_query_cache');
      } catch {
        // ignore storage errors
      }
      window.location.reload();
    });
  }

  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      const checkUpdate = () => {
        if (navigator.onLine) {
          void registration.update().catch(() => {});
        }
      };
      checkUpdate();
      window.setInterval(checkUpdate, 60_000);
      window.addEventListener('focus', checkUpdate);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkUpdate();
      });
    },
  });
}

/** Force la récupération de la dernière version déployée + données fraîches pour tous les comptes. */
export async function forceAppRefresh() {
  try {
    localStorage.removeItem('stp_query_cache');
    sessionStorage.removeItem('stp_chunk_reloaded');
  } catch {
    // ignore
  }
  if ('serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
      }
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    } catch {
      // ignore
    }
  }
  window.location.reload();
}
