// Retire the previous site's service worker so old installs load the current site.
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', event => {
  event.waitUntil(self.registration.unregister().then(() => self.clients.claim()));
});
