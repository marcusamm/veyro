// Local company mail only. The Electron session isolates accounts, and each
// webmail slot within that session gets its own database and encryption key.
(() => {
  'use strict';
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const limits = {
    profile: 64 * 1024, folders: 512 * 1024, labels: 512 * 1024, draft: 2 * 1024 * 1024,
    message: 500 * 1024, list: 1024 * 1024,
  };
  const counts = {message: 50, list: 12};
  const sensitive = /^(?:password|appPassword|currentPassword|newPassword|authorization|cookie|csrf|token|csrfToken|accessToken|refreshToken|sessionToken|deviceToken|privateKey|clientSecret|session|secret)$/i;

  function kindOf(name) {
    if (typeof name !== 'string' || name.length > 8192) return null;
    if (/^(profile|folders|labels|draft)$/.test(name)) return name;
    return /^(message|list):.+/.exec(name)?.[1] || null;
  }

  async function seal(key, id, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:encoder.encode(id)}, key, bytes);
    return {iv, data};
  }

  async function unseal(key, id, box) {
    const bytes = await crypto.subtle.decrypt({name:'AES-GCM', iv:box.iv, additionalData:encoder.encode(id)}, key, box.data);
    return JSON.parse(decoder.decode(bytes));
  }

  window.createCompanyStore = root => {
    if (typeof root !== 'string' || !/^\/(?:u\/[a-f0-9]{32}\/)?$/.test(root) ||
        !globalThis.crypto?.subtle || !globalThis.indexedDB || !navigator.locks) return null;
    const name = 'veyro-company-mail-v1:' + root;
    let generation;

    // WebCrypto calls cannot keep an IndexedDB transaction alive. Serialize the
    // whole read/decrypt/write operation across documents, then commit changes
    // to the encrypted index and the records in one transaction.
    const locked = task => navigator.locks.request(name, async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('records');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      function transaction(mode, run) {
        return new Promise((resolve, reject) => {
          const tx = db.transaction('records', mode);
          tx.onabort = () => reject(tx.error || new Error('Det lokale maillager er utilgængeligt.'));
          try {
            const result = run(tx.objectStore('records'));
            tx.oncomplete = () => resolve(result?.result);
          } catch (error) { tx.abort(); reject(error); }
        });
      }
      try {
        const header = await transaction('readonly', store => store.get('index'));
        return await task(header, transaction);
      } finally { db.close(); }
    });

    return {
      async identify(email) {
        if (typeof email !== 'string' || !email.trim()) return false;
        const owner = email.trim().toLowerCase();
        return locked(async (header, transaction) => {
          generation = null;
          if (header && (await unseal(header.key, 'index', header.box)).owner === owner) {
            generation = header.id;
            return true;
          }
          const key = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
          const id = crypto.randomUUID();
          const box = await seal(key, 'index', encoder.encode(JSON.stringify({owner, entries:[]})));
          await transaction('readwrite', store => {
            store.clear();
            store.put({id, key, box}, 'index');
          });
          generation = id;
          return true;
        }).catch(() => false);
      },
      async get(name) {
        if (!kindOf(name)) return null;
        return locked(async (header, transaction) => {
          if (!header || (generation !== undefined && generation !== header.id)) return null;
          const index = await unseal(header.key, 'index', header.box);
          generation = header.id; // Bind a reopened, offline window to this account.
          const entry = index.entries.find(item => item.name === name);
          if (!entry) return null;
          const box = await transaction('readonly', store => store.get(entry.id));
          return box ? unseal(header.key, entry.id, box) : null;
        }).catch(() => null);
      },
      async put(name, value) {
        const kind = kindOf(name);
        if (!kind) return false;
        let bytes;
        if (value !== null) {
          // Snapshot before waiting for a lock. Never persist login fields.
          try {
            const json = JSON.stringify(value, (field, part) => sensitive.test(field.replace(/[-_]/g, '')) ? undefined : part);
            if (!json || json.length > limits[kind]) return false;
            bytes = encoder.encode(json);
            if (bytes.length > limits[kind]) return false;
          } catch { return false; }
        }
        return locked(async (header, transaction) => {
          if (!header || generation !== header.id) return false;
          const index = await unseal(header.key, 'index', header.box);
          const old = index.entries.find(item => item.name === name);
          if (!old && !bytes) return true;
          index.entries = index.entries.filter(item => item !== old);
          const group = index.entries.filter(item => item.kind === kind);
          const evicted = bytes && group.length >= (counts[kind] ?? 1) ? group[0] : null;
          if (evicted) index.entries = index.entries.filter(item => item !== evicted);
          const id = old?.id || crypto.randomUUID();
          if (bytes) index.entries.push({id, name, kind, savedAt:Date.now()});
          const record = bytes && await seal(header.key, id, bytes);
          header.box = await seal(header.key, 'index', encoder.encode(JSON.stringify(index)));
          await transaction('readwrite', store => {
            if (evicted) store.delete(evicted.id);
            if (record) store.put(record, id);
            else store.delete(id);
            store.put(header, 'index');
          });
          return true;
        }).catch(() => false);
      },
      async clear() {
        return locked(async (header, transaction) => {
          if (header && generation !== undefined && generation !== header.id) return false;
          generation = null;
          await transaction('readwrite', store => store.clear());
          return true;
        });
      },
    };
  };
})();
