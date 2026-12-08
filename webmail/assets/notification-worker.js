'use strict';

// Existing foreground-only installations can keep old tabs open during this update.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));

function validMailbox(mailbox, tag) {
  return typeof mailbox === 'string' && /^\/(?:[ue]\/[0-9a-f]{32}\/)?$/.test(mailbox) &&
    typeof tag === 'string' && /^veyro-mail-notifications-[0-9a-f]{64}$/.test(tag);
}

// Web Push can wake this worker when all the app's windows are closed.
self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch {}
  const options = {body:'Åbn postkassen for at læse din mail.', icon:'/mail-icon-192.png'};
  if (validMailbox(payload?.mailbox, payload?.tag)) {
    options.tag = payload.tag;
    options.data = {mailbox:payload.mailbox};
  }
  event.waitUntil(self.registration.showNotification('Ny mail i Veyro Mail', options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const mailbox = event.notification.data?.mailbox, tag = event.notification.tag;
  if (!validMailbox(mailbox, tag)) return;
  const target = new URL(mailbox, self.location.origin);
  // Opening synchronously preserves iOS tap activation. The page checks the tag against
  // its authenticated mailbox before rendering, even if the default account changed.
  target.search = '?open=inbox';
  target.hash = 'notification=' + tag;
  event.waitUntil(self.clients.openWindow(target.href));
});
