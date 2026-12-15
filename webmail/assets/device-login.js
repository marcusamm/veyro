// A desktop profile keeps a non-exportable signing key. Only the server holds
// the encrypted mailbox credential and can revoke this installation's access.
(() => {
  'use strict';
  const desktop = /\bVeyroMailDesktop\//.test(navigator.userAgent) ||
    (matchMedia('(display-mode: standalone)').matches && !navigator.userAgentData?.mobile &&
      !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent));
  const enabled = desktop && !!(globalThis.crypto?.subtle && globalThis.indexedDB && navigator.locks);
  const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  async function stored(root, mode, perform) {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('veyro-mail-desktop-login', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('devices');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction('devices', mode);
        const request = perform(transaction.objectStore('devices'), root);
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error || new Error('Enhedsnøglen kunne ikke gemmes.'));
      });
    } finally { db.close(); }
  }
  window.createDesktopMailLogin = root => {
    if (!enabled || !/^\/(?:u\/[a-f0-9]{32}\/)?$/.test(root)) return null;
    const locked = fn => navigator.locks.request('veyro-mail-device:' + root, fn);
    const read = () => stored(root, 'readonly', (store, key) => store.get(key));
    const save = value => stored(root, 'readwrite', (store, key) => store.put(value, key));
    const forget = () => stored(root, 'readwrite', (store, key) => store.delete(key));
    // If device storage is temporarily locked during an explicit opt-out,
    // remember the opt-out separately until we can erase the old key.
    const disabledKey = 'veyro-mail-device-disabled:' + root;
    function disabled() { try { return localStorage.getItem(disabledKey) === '1'; } catch { return false; } }
    async function clearDevice() {
      try { await forget(); }
      catch {
        try { localStorage.setItem(disabledKey, '1'); return; }
        catch { throw Object.assign(new Error('Appen kunne ikke fjerne det gemte login. Kontrollér adgangen til computerens lokale lager.'), {status:503}); }
      }
      try { localStorage.removeItem(disabledKey); } catch { /* IndexedDB is already clear. */ }
    }
    async function availableDevice() {
      if (disabled()) { await clearDevice(); return null; }
      try { return await read(); }
      catch { return null; } // A locked profile must still show the login form.
    }
    async function request(path, body) {
      const res = await fetch(root + 'api/' + path, {method: body ? 'POST' : 'GET', mode:'same-origin',
        credentials:'same-origin', redirect:'error', cache:'no-store', referrerPolicy:'strict-origin',
        headers:body ? {'Content-Type':'application/json'} : {}, body:body ? JSON.stringify(body) : undefined});
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.error || 'Appens login kunne ikke gendannes.'), {status:res.status});
      return data;
    }
    let pending;
    return {
      async remembered(email) {
        const device = await availableDevice();
        return !!device?.id && device.email === email;
      },
      async roots() {
        try {
          return (await stored(root, 'readonly', store => store.getAllKeys())).filter(key =>
            typeof key === 'string' && /^\/(?:u\/[a-f0-9]{32}\/)?$/.test(key));
        } catch { return []; }
      },
      login(credentials, remember) {
        return locked(async () => {
          if (!remember) {
            const result = await request('login', credentials);
            await clearDevice();
            return result;
          }
          let device = await availableDevice();
          if (!device) {
            const keys = await crypto.subtle.generateKey({name:'ECDSA', namedCurve:'P-256'}, false, ['sign','verify']);
            device = {privateKey:keys.privateKey, publicKey:encode(await crypto.subtle.exportKey('raw', keys.publicKey))};
            try { await save(device); }
            catch { throw Object.assign(new Error('Appen kunne ikke gemme loginnøglen. Fjern markeringen ved “Forbliv logget ind” for at fortsætte.'), {status:503}); }
          }
          const result = await request('login', {...credentials, devicePublicKey:device.publicKey});
          if (/^[a-f0-9]{64}$/.test(result.deviceId)) await save({...device, id:result.deviceId, email:result.email});
          else await forget(); // Older deployments can still issue a normal session.
          return result;
        });
      },
      restore() {
        if (pending) return pending;
        pending = locked(async () => {
          const device = await availableDevice();
          if (!device?.id) return null;
          // Another app window may have refreshed the shared session while we waited.
          try { return await request('session'); }
          catch (error) { if (error.status !== 401) throw error; }
          try {
            const {challenge} = await request('login', {deviceId:device.id});
            if (!/^[\w-]{43}$/.test(challenge)) throw new Error('Ugyldig loginanmodning.');
            const proof = await crypto.subtle.sign({name:'ECDSA', hash:'SHA-256'}, device.privateKey,
              new TextEncoder().encode('Veyro Mail device login v1:' + challenge));
            return await request('login', {deviceId:device.id, challenge, signature:encode(proof)});
          } catch (error) {
            if (error.status !== 401) throw error;
            await forget();
            return null;
          }
        }).finally(() => { pending = null; });
        return pending;
      },
      forget() { return locked(clearDevice); },
    };
  };
  if (enabled && document.querySelector('script[data-resume-administration]')) {
    const app = window.createDesktopMailLogin(new URL('./', location.href).pathname);
    app?.restore().then(session => { if (session) location.reload(); }).catch(() => {});
  }
})();
