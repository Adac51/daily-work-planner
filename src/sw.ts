/// <reference types="vite/client" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';

declare const self: {
  __WB_MANIFEST: Array<{ url: string; revision: string | null } | string>;
  skipWaiting: () => Promise<void>;
  addEventListener: (type: string, listener: (event: unknown) => void) => void;
};

void self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();

const manifestEntries = self.__WB_MANIFEST;
if (Array.isArray(manifestEntries)) {
  precacheAndRoute(manifestEntries);
}

self.addEventListener('message', (rawEvent) => {
  const event = rawEvent as { data?: Record<string, unknown> };
  if (event.data?.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});
