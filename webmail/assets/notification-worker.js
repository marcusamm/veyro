'use strict';

// This worker displays notifications only. Mail, credentials and attachments are never cached.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = event.notification.data?.mailbox;
  if (typeof path !== 'string' || !/^\/(?:[ue]\/[0-9a-f]{32}\/)?$/.test(path)) return;
  event.waitUntil((async () => {
    const target = new URL(path, self.location.origin);
    // The default URL can have a different signed-in user by the time an alert is clicked.
    const response = await fetch(new URL('api/session', target), {
      credentials:'same-origin', cache:'no-store', redirect:'error', headers:{Accept:'application/json'},
    });
    if (!response.ok) return;
    const {email} = await response.json();
    if (typeof email !== 'string') return;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path + '\n' + email.trim().toLowerCase())));
    const tag = 'veyro-mail-notifications-' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
    if (event.notification.tag !== tag) return;
    const windows = await self.clients.matchAll({type:'window', includeUncontrolled:true});
    const mailbox = windows.find(client => {
      const url = new URL(client.url);
      return url.origin === target.origin && url.pathname === target.pathname;
    });
    if (mailbox) await mailbox.focus();
    else await self.clients.openWindow(target.href);
  })().catch(() => {}));
});
