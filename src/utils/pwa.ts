import { registerSW } from 'virtual:pwa-register';

let swRegistered = false;

export function initPwaServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || swRegistered) {
    return;
  }
  swRegistered = true;
  if (!import.meta.env.PROD) {
    // Clean up any leftover dev service workers to prevent reload caching conflicts
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
    return;
  }
  try {
    registerSW({
      immediate: true,
      onRegisterError(err) {
        console.warn('Service worker registration skipped:', err);
      },
    });
  } catch {
    // Ignore registration errors in unsupported environments
  }
}
