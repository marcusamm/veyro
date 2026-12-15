'use strict';
// Runs only in the packaged, sandboxed company inbox. All network operations
// still use the mailbox's own session. An offline snapshot cannot authorize a write.
window.createCompanyDesktop = (root, login, {ApiError, reconnect, readDraft, restoreDraft, isSending}) => {
  const byId = id => document.getElementById(id);
  const store = window.createCompanyStore?.(root);
  const bar = document.createElement('div');
  bar.className = 'desktop-sync';
  const status = document.createElement('span');
  status.setAttribute('role','status');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'secondary';
  retry.textContent = 'Synkroniser';
  retry.onclick = () => sync();
  bar.append(status, retry);
  byId('account').before(bar);
  const draftStatus = document.createElement('span');
  draftStatus.className = 'desktop-save';
  draftStatus.setAttribute('role','status');
  byId('close-compose').before(draftStatus);
  const resume = document.createElement('button');
  resume.type = 'button';
  resume.className = 'desktop-resume';
  resume.textContent = 'Fortsæt kladde';
  resume.hidden = true;
  resume.onclick = () => byId('compose').click();
  byId('compose').after(resume);
  byId('compose').title = 'Skriv mail (⌘/Ctrl + N)';
  byId('search').title = 'Søg i mappen (⌘/Ctrl + F)';

  let owner, enabled = false, offline = false, saving, revision = 0, lastSync;
  let draftLabel = '';
  function setDraftSaved(saved) {
    byId('draft').toggleAttribute('data-saved', saved);
  }
  function showDraft(label) {
    draftLabel = label;
    draftStatus.textContent = offline ? 'Offline · ' + (label || 'Afsendelse kræver forbindelse') : label;
  }
  const transient = error => error instanceof TypeError || error.status >= 500 || error.name === 'TimeoutError';
  const time = new Intl.DateTimeFormat('da-DK', {dateStyle:'short', timeStyle:'short'});
  function showState() {
    bar.classList.toggle('offline', offline);
    const stamp = lastSync ? time.format(lastSync) : '';
    status.textContent = offline ? 'Offline · Lokale kopier' : 'Online';
    status.title = enabled ? 'Senest hentet ' + stamp + '. De seneste mailoversigter og åbnede mails gemmes krypteret på computeren.' :
      'Lokale kopier kræver et gemt login på denne computer.';
    byId('send').disabled = offline || isSending();
    showDraft(draftLabel);
  }
  async function sync() {
    if (!owner || retry.disabled) return;
    retry.disabled = true;
    try { await reconnect(); }
    finally { retry.disabled = false; }
  }
  function cacheKey(path) {
    if (path === 'folders' || path === 'labels') return path;
    if (/^messages\?folder=[^&]+$/.test(path)) return 'list:' + path;
    if (/^messages\/[^/?]+\?folder=[^&]+$/.test(path)) return 'message:' + path;
    return null;
  }
  async function sessionStart(profile, local) {
    const current = owner = profile;
    enabled = false;
    offline = local;
    lastSync = profile.syncedAt || Date.now();
    const remembered = await login?.remembered(profile.email);
    if (owner !== current) return;
    if (store && remembered) {
      const available = local || await store.identify(profile.email) && await store.put('profile',{email:profile.email, syncedAt:lastSync});
      if (owner !== current) return;
      enabled = available;
      if (enabled) {
        const draft = await store.get('draft');
        if (draft && owner === current) {
          restoreDraft(draft);
          resume.hidden = false;
          setDraftSaved(true);
          showDraft(draft.files ? 'Tekst gemt · Vælg filerne igen' : 'Gemt på computeren');
        }
      }
    } else if (store) await store.clear().catch(() => {});
    showState();
  }
  async function offlineProfile(error) {
    if (!store || !transient(error)) return null;
    const profile = await store.get('profile');
    if (!profile?.email || !await login?.remembered(profile.email)) return null;
    return profile;
  }
  function end() {
    owner = null;
    revision++;
    clearTimeout(saving);
    enabled = offline = false;
    setDraftSaved(false);
    resume.hidden = true;
    showDraft('');
    return store?.clear().catch(() => false);
  }
  async function request(path, options, fetchRemote) {
    const current = owner;
    if (!current) return fetchRemote();
    const key = (!options.method || options.method === 'GET') && cacheKey(path);
    if (!offline || path === 'session') {
      try {
        const data = await fetchRemote();
        if (owner === current && key && enabled && !options.signal?.aborted) {
          if (key.startsWith('list:')) {
            lastSync = Date.now();
            void store.put('profile', {email:current.email, syncedAt:lastSync});
            showState();
          }
          void store.put(key, data);
        }
        return data;
      } catch (error) {
        if (!key || !enabled || current !== owner || options.signal?.aborted || !transient(error)) throw error;
        offline = true;
        showState();
      }
    }
    const cached = key && enabled ? await store.get(key) : null;
    if (cached && current === owner) {
      if (key.startsWith('list:')) cached.nextCursor = null;
      return cached;
    }
    throw new ApiError(key ? 'Denne mail eller mappe er ikke gemt på computeren. Synkroniser, når du har forbindelse.' :
      'Du arbejder offline. Opret forbindelse for at fortsætte.', 503);
  }
  async function saveDraft(clear = false) {
    if (!enabled) return;
    const ticket = ++revision;
    clearTimeout(saving);
    const value = clear ? null : readDraft();
    const saved = await store.put('draft', value);
    if (ticket !== revision) return;
    resume.hidden = !value;
    setDraftSaved(saved && (!value?.files || !byId('draft-files').childElementCount));
    showDraft(!saved ? 'Kun i dette vindue' : !value ? '' :
      value.files ? 'Tekst gemt · Vedhæft igen efter genstart' : 'Gemt på computeren');
  }
  function edited() {
    if (!enabled) return;
    revision++;
    clearTimeout(saving);
    setDraftSaved(false);
    showDraft('Gemmer …');
    saving = setTimeout(() => saveDraft(), 250);
  }
  byId('draft').addEventListener('input', edited);
  byId('composer').addEventListener('close', () => saveDraft());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && byId('composer').open) void saveDraft();
  });
  window.addEventListener('offline', () => {
    if (owner && enabled) { offline = true; showState(); }
  });
  window.addEventListener('online', sync);
  setInterval(() => { if (offline && !document.hidden && navigator.onLine) void sync(); }, 30000);
  return {sessionStart, offlineProfile, end, request, edited, saveDraft, sync,
    get draftSaved() { return byId('draft').hasAttribute('data-saved'); },
    get offline() { return offline; },
    online() { offline = false; lastSync = Date.now(); showState(); }};
};
