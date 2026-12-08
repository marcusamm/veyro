'use strict';

window.createMailNotifications = function ({api, inboxFolder, readInbox, verifyMailbox}) {
  const byId = id => document.getElementById(id);
  const offer = byId('notification-offer'), settings = byId('notification-settings');
  const status = byId('notification-status'), toggle = byId('notification-toggle');
  const disableButton = byId('notification-disable');
  const hosted = /\bVeyroMailDesktop\/\d+/.test(navigator.userAgent);
  const supported = window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator &&
    typeof Notification.requestPermission === 'function' && typeof ServiceWorkerRegistration !== 'undefined' &&
    typeof ServiceWorkerRegistration.prototype.showNotification === 'function';
  const pushSupported = supported && 'PushManager' in window && 'pushManager' in ServiceWorkerRegistration.prototype;
  const mailbox = location.pathname;
  let active = null;

  async function tagFor(email) {
    const identity = mailbox + '\n' + email.trim().toLowerCase();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity)));
    return 'veyro-mail-notifications-' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
  }

  function render() {
    const box = active;
    settings.hidden = !box || hosted;
    offer.hidden = disableButton.hidden = true;
    if (settings.hidden) return;
    if (!supported) {
      status.textContent = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
        ? 'På iPhone og iPad skal du åbne Veyro Mail fra hjemmeskærmen for at slå notifikationer til. Det kræver iOS eller iPadOS 16.4 eller nyere.'
        : 'Denne browser understøtter ikke mailnotifikationer her.';
      toggle.hidden = true;
      return;
    }
    const blocked = Notification.permission === 'denied';
    const local = box.preference === 'on' && Notification.permission === 'granted';
    const background = box.preference === 'push' && box.verified && Notification.permission === 'granted';
    offer.hidden = !box.key || !!box.preference || blocked || box.busy;
    byId('notification-enable').textContent = pushSupported ? 'Vælg notifikationer' : 'Slå til';
    byId('notification-question').textContent = pushSupported ? 'Vil du have besked om nye mails, også når Veyro Mail er lukket?' :
      'Vil du have besked om nye mails, mens postkassen er åben?';
    const removing = box.preference === 'removing';
    toggle.hidden = blocked && !removing;
    toggle.disabled = box.busy || !box.key;
    disableButton.disabled = box.busy;
    disableButton.hidden = !(pushSupported && ((local || box.preference === 'push') && !background));
    if (removing) toggle.textContent = 'Prøv afmelding igen';
    else if (background || (local && !pushSupported)) toggle.textContent = 'Slå notifikationer fra';
    else if (pushSupported && !box.publicKey && box.error) toggle.textContent = 'Prøv igen';
    else toggle.textContent = pushSupported ? 'Slå baggrundsnotifikationer til' : 'Slå notifikationer til';
    const closed = 'Du får besked om nye mails, også når appen er lukket, så længe du er logget ind. Vælg “Forbliv logget ind” ved login for at modtage beskeder i længere tid.';
    const onlyOpen = 'Du får besked om nye mails, mens denne postkasse er åben.';
    status.textContent = removing ? box.error || 'Slår notifikationer fra …' : blocked ? 'Notifikationer er blokeret. Tillad dem i browserens eller enhedens indstillinger for Veyro Mail.' :
      box.error || (background ? closed : local ? onlyOpen : box.busy ? 'Kontrollerer notifikationer …' :
        pushSupported ? 'Få besked på denne enhed, også når Veyro Mail er lukket. På låseskærmen vises en besked uden mailens indhold.' :
        'Få besked om nye mails, mens denne postkasse er åben.');
  }

  function saved(key) {
    try { return localStorage.getItem(key); } catch { return null; }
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
  }

  function closeAlerts(box) {
    box.registration?.getNotifications({tag:box.key}).then(list => list.forEach(n => n.close())).catch(() => {});
  }

  async function registration(box) {
    await navigator.serviceWorker.register('/notification-worker.js', {scope:'/'});
    const result = await navigator.serviceWorker.ready;
    if (active !== box) throw Error('Postkassen er lukket.');
    box.registration = result;
    return result;
  }

  async function startWatch(box) {
    try {
      await registration(box);
      if (active === box && box.preference === 'on' && Notification.permission === 'granted') void poll();
    } catch {
      if (active === box && box.preference === 'on') {
        box.error = 'Browseren kunne ikke starte notifikationer. Du kan prøve igen her.';
        render();
      }
    }
  }

  async function bindSubscription(subscription) {
    const {subscribed} = await api('push/subscribe', {method:'POST', body:{subscription:subscription.toJSON(), mailbox}});
    if (subscribed !== true) throw Error('Tilmelding mislykkedes.');
  }

  // Fetch configuration and the existing device subscription before the permission button is tapped.
  // subscribe() can then run in the tap itself, including on iOS.
  async function prepare(box) {
    if (!box?.key || !pushSupported || box.busy || box.preference === 'removing' || Notification.permission === 'denied') return;
    const preference = box.preference;
    box.busy = true;
    box.error = '';
    box.verified = false;
    render();
    try {
      const {publicKey} = await api('push');
      if (active !== box) return;
      if (typeof publicKey !== 'string' || !/^[\w-]{87}$/.test(publicKey)) throw Error('Ugyldig nøgle.');
      const bytes = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      if (bytes.length !== 65 || bytes[0] !== 4) throw Error('Ugyldig nøgle.');
      const reg = await registration(box);
      const subscription = await reg.pushManager.getSubscription();
      if (active !== box) return;
      if (subscription) {
        let {subscribed} = await api('push/status', {method:'POST', body:{endpoint:subscription.endpoint, mailbox}});
        if (typeof subscribed !== 'boolean') throw Error('Ukendt tilmelding.');
        if (active !== box || box.preference !== preference) return;
        if (!subscribed && box.preference === 'push' && Notification.permission === 'granted') {
          // A fresh login may replace the old server binding for this same mailbox and device.
          await bindSubscription(subscription);
          if (active !== box) return;
          subscribed = true;
        }
        if (subscribed) {
          cancelWatch(box);
          save(box, 'push');
          box.verified = true;
        }
      }
      box.publicKey = bytes;
      if (!box.verified && box.preference === 'push') box.error = 'Tilmeld denne postkasse igen for at få besked, når appen er lukket.';
    } catch {
      if (active === box) {
        box.publicKey = null;
        box.error = 'Baggrundsnotifikationer kunne ikke kontrolleres. Prøv igen.' +
          (box.preference === 'on' ? ' Du får stadig kun besked, mens postkassen er åben.' : '');
      }
    } finally {
      box.busy = false;
      if (active === box) render();
    }
  }

  async function enable() {
    const box = active;
    if (!box?.key || box.busy || !supported || Notification.permission === 'denied') return;
    if (pushSupported && !box.publicKey) return prepare(box);
    box.busy = true;
    box.error = '';
    render();
    try {
      if (pushSupported) {
        const subscription = await box.registration.pushManager.subscribe({
          userVisibleOnly:true, applicationServerKey:box.publicKey,
        });
        if (active !== box) return;
        await bindSubscription(subscription);
        if (active !== box) return;
        cancelWatch(box);
        save(box, 'push');
        box.verified = true;
      } else {
        const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (active !== box) return;
        save(box, permission === 'granted' ? 'on' : 'off');
        if (permission === 'granted') await startWatch(box);
      }
    } catch {
      if (active === box) {
        if (Notification.permission === 'denied') save(box, 'off');
        box.error = 'Notifikationer blev ikke aktiveret. Prøv igen i indstillingerne.';
      }
    } finally {
      box.busy = false;
      if (active === box) render();
    }
  }

  async function disable() {
    const box = active;
    if (!box?.key || box.busy) return;
    box.busy = true;
    box.error = '';
    render();
    try {
      if (pushSupported) {
        // Remember the user's choice across a lost response; a reload must retry removal
        // instead of silently binding the endpoint again.
        save(box, 'removing');
        const reg = box.registration || await navigator.serviceWorker.getRegistration('/');
        const subscription = await reg?.pushManager.getSubscription();
        if (active !== box) return;
        if (subscription) {
          // Other mailboxes on this installation share the browser subscription.
          const {subscribed} = await api('push/unsubscribe', {method:'POST', body:{endpoint:subscription.endpoint, mailbox}});
          if (subscribed !== false) throw Error('Afmelding mislykkedes.');
          if (active !== box) return;
        }
      }
      closeAlerts(box);
      cancelWatch(box);
      box.verified = false;
      save(box, 'off');
    } catch {
      box.error = 'Afmeldingen kunne ikke bekræftes. Prøv igen.';
    } finally {
      box.busy = false;
      if (active === box) render();
    }
  }

  byId('notification-enable').onclick = () => {
    if (!pushSupported) return enable();
    byId('mail-settings').showModal();
    void prepare(active);
  };
  byId('notification-dismiss').onclick = disable;
  disableButton.onclick = disable;
  toggle.onclick = () => {
    if (active?.preference === 'removing') return disable();
    if ((active?.verified || (!pushSupported && active?.preference === 'on')) && Notification.permission === 'granted') return disable();
    return enable();
  };
  window.addEventListener('focus', render);
  for (const button of document.querySelectorAll('[data-mail-settings]'))
    button.addEventListener('click', () => { render(); void prepare(active); });
  window.addEventListener('storage', event => {
    const box = active;
    if (!box?.key || (event.key !== box.key && event.key !== null)) return;
    cancelWatch(box);
    box.error = '';
    box.preference = saved(box.key);
    box.verified = false;
    if (box.preference === 'push') void prepare(box);
    if (box.preference === 'on') void startWatch(box);
    render();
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
    const key = await tagFor(owner.email);
    if (active !== box) return;
    box.key = key;
    box.preference = saved(key);
    if (box.preference === 'on' && Notification.permission === 'granted') void startWatch(box);
    if (box.preference === 'removing') void disable();
    else if (box.preference === 'push' || byId('mail-settings').open) void prepare(box);
    render();
  }

  async function poll(inboxPage) {
    const box = active, folder = inboxFolder();
    if (box?.preference !== 'on' || !box.registration || !folder || box.request || Notification.permission !== 'granted') return;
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
  return {start, stop, poll, tagFor};
};
