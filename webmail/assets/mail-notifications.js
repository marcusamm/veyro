'use strict';

window.createMailNotifications = function ({inboxFolder, readInbox, verifyMailbox}) {
  const byId = id => document.getElementById(id);
  const offer = byId('notification-offer'), settings = byId('notification-settings');
  const status = byId('notification-status'), toggle = byId('notification-toggle');
  const hosted = /\bVeyroMailDesktop\/\d+/.test(navigator.userAgent);
  const supported = window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator &&
    typeof Notification.requestPermission === 'function' && typeof ServiceWorkerRegistration !== 'undefined' &&
    typeof ServiceWorkerRegistration.prototype.showNotification === 'function';
  let active = null;

  function render() {
    const box = active;
    settings.hidden = !box || hosted;
    offer.hidden = true;
    if (settings.hidden) return;
    if (!supported) {
      status.textContent = 'Denne browser understøtter ikke mailnotifikationer her.';
      toggle.hidden = true;
      return;
    }
    const blocked = Notification.permission === 'denied';
    const enabled = box.preference === 'on' && Notification.permission === 'granted';
    offer.hidden = !box.key || !!box.preference || blocked || box.busy;
    toggle.hidden = blocked;
    toggle.disabled = box.busy || !box.key;
    byId('notification-enable').disabled = box.busy;
    toggle.textContent = enabled ? 'Slå notifikationer fra' : 'Slå notifikationer til';
    status.textContent = blocked ? 'Notifikationer er blokeret. Tillad dem i browserens eller enhedens indstillinger for Veyro Mail.' :
      box.error || (enabled ? 'Du får besked om nye mails, mens denne postkasse er åben.' :
        'Få besked om nye mails, mens denne postkasse er åben.');
  }

  function save(box, value) {
    box.preference = value;
    try { localStorage.setItem(box.key, value); } catch {}
  }

  function cancelWatch(box) {
    box.request?.abort();
    box.request = null;
    box.baseline = null;
    box.lastPoll = 0;
    box.registration = null;
  }

  function closeAlerts(box) {
    box.registration?.getNotifications({tag:box.key}).then(list => list.forEach(n => n.close())).catch(() => {});
  }

  function changePreference(box, value) {
    if (value !== 'on') closeAlerts(box);
    cancelWatch(box);
    box.preference = value;
    box.error = '';
    if (value === 'on' && Notification.permission === 'granted') void startWatch(box);
    render();
  }

  async function startWatch(box) {
    try {
      await navigator.serviceWorker.register('/notification-worker.js', {scope:'/'});
      const registration = await navigator.serviceWorker.ready;
      if (active !== box || box.preference !== 'on' || Notification.permission !== 'granted') return;
      box.registration = registration;
      poll();
    } catch {
      if (active !== box || box.preference !== 'on') return;
      save(box, 'off');
      box.error = 'Browseren kunne ikke starte notifikationer. Du kan prøve igen her.';
      render();
    }
  }

  async function enable() {
    const box = active;
    if (!box?.key || box.busy || !supported || Notification.permission === 'denied') return;
    box.busy = true;
    save(box, 'off');
    render();
    try {
      // Android forwards this request to the app only while the original tap is active.
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (active !== box) return;
      const value = permission === 'granted' ? 'on' : 'off';
      save(box, value);
      changePreference(box, value);
    } catch {
      box.error = 'Notifikationer kunne ikke aktiveres.';
    } finally {
      box.busy = false;
      if (active === box) render();
    }
  }

  function disable() {
    if (!active?.key) return;
    save(active, 'off');
    changePreference(active, 'off');
  }

  byId('notification-enable').onclick = enable;
  byId('notification-dismiss').onclick = disable;
  toggle.onclick = () => active?.preference === 'on' && Notification.permission === 'granted' ? disable() : enable();
  window.addEventListener('focus', render);
  for (const button of document.querySelectorAll('[data-mail-settings]'))
    button.addEventListener('click', render);
  window.addEventListener('storage', event => {
    if (active?.key && (event.key === active.key || event.key === null)) {
      changePreference(active, event.newValue === 'on' ? 'on' : (event.newValue === 'off' ? 'off' : null));
    }
  });

  function stop() {
    if (active) {
      closeAlerts(active);
      cancelWatch(active);
    }
    active = null;
    render();
  }

  async function start(owner) {
    stop();
    const box = active = {owner, key:null, preference:null, baseline:null, busy:false, registration:null, error:''};
    render();
    if (hosted || !supported) return;
    const identity = location.pathname + '\n' + owner.email.trim().toLowerCase();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity)));
    if (active !== box) return;
    box.key = 'veyro-mail-notifications-' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
    let preference = null;
    try { preference = localStorage.getItem(box.key); } catch {}
    changePreference(box, preference === 'on' || preference === 'off' ? preference : null);
  }

  async function poll(inboxPage) {
    const box = active, folder = inboxFolder();
    if (!box?.registration || !folder || box.request || Notification.permission !== 'granted') return;
    if (!inboxPage && Date.now() - box.lastPoll < 30000) return;
    const request = box.request = new AbortController();
    try {
      const result = inboxPage || await readInbox(folder, request.signal);
      if (request.signal.aborted || box !== active || !Array.isArray(result.messages)) return;
      box.lastPoll = Date.now();
      const ids = result.messages.map(item => {
        const parts = /^(\d{1,10})\.(\d{1,10})$/.exec(item.id);
        return parts && {validity:parts[1], uid:Number(parts[2]), unread:item.unread === true};
      });
      if (ids.some(id => !id || id.validity !== ids[0].validity)) return;
      const before = box.baseline;
      if (!ids.length) {
        box.baseline ||= {validity:null, uid:0};
        return;
      }
      const validity = ids[0].validity;
      const sameGeneration = before && (!before.validity || before.validity === validity);
      const high = Math.max(...ids.map(id => id.uid), sameGeneration ? before.uid : 0);
      if (sameGeneration && ids.some(id => id.unread && id.uid > before.uid)) {
        await verifyMailbox(box.owner, request.signal);
        if (request.signal.aborted || box !== active || Notification.permission !== 'granted') return;
        // Generic lock-screen text protects message contents and recipient identity.
        await box.registration.showNotification('Ny mail i Veyro Mail', {
          body:'Åbn postkassen for at læse din mail.', icon:'/mail-icon-192.png',
          tag:box.key, data:{mailbox:location.pathname}
        });
      }
      box.baseline = {validity, uid:high};
    } catch {
      // A missed poll is retried at the next refresh without replaying the initial mailbox.
    } finally {
      if (box.request === request) box.request = null;
    }
  }
  return {start, stop, poll};
};
