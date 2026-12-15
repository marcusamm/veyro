'use strict';
const {app, BrowserWindow, WebContentsView, ipcMain, protocol, session, dialog, shell, Menu, safeStorage, nativeTheme} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const policy = require('./security.cjs');
const {createVault} = require('./vault.cjs');
const {installCompanyAssets} = require('./company-assets.cjs');
const {createUpdater, UpdateError} = require('./app-updates.cjs');
const {confirmRestart} = require('./update-install.cjs');
const {RecentMessages, onlyOtherReadAcknowledgements} = require('./recent-messages.cjs');
const {MailReadAhead} = require('./mail-read-ahead.cjs');
const {gmailWebViewUrl, isGmailHost} = require('./provider-views.cjs');
const {createOAuth, providerAccount, verifiedGoogleProfile, googleAccountMatches} = require('./oauth.cjs');
const {loadOAuthRegistration} = require('./oauth-registration.cjs');

app.enableSandbox();
protocol.registerSchemesAsPrivileged([{scheme: 'veyro', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);

async function bootstrap(options = {}) {
  const testing = !app.isPackaged && process.env.VEYRO_DESKTOP_TEST === '1' && options.test === true;
  const origin = policy.resolveOrigin({isPackaged: app.isPackaged, testMode: testing, testOrigin: options.testOrigin});
  if (options.userData && testing) app.setPath('userData', options.userData);
  app.setName('Veyro Mail');
  if (!testing && !app.requestSingleInstanceLock()) { app.quit(); return; }
  const prompt = testing && options.dialog ? options.dialog : dialog;
  const openExternal = testing && options.openExternal ? options.openExternal : (url) => shell.openExternal(url);
  const accountsFile = path.join(app.getPath('userData'), 'accounts.json');
  const vault = createVault({safeStorage, directory: path.join(app.getPath('userData'), 'vault')});
  const oauthConfig = loadOAuthRegistration({isPackaged: app.isPackaged, resourcesPath: process.resourcesPath,
    explicitFile: process.env.VEYRO_OAUTH_CONFIG_FILE, template: require('./oauth-config.json')});
  const oauth = testing && options.oauth ? options.oauth : createOAuth({
    config: {
      google: {clientId: process.env.VEYRO_GOOGLE_CLIENT_ID || oauthConfig.google?.clientId, clientSecret: process.env.VEYRO_GOOGLE_CLIENT_SECRET || oauthConfig.google?.clientSecret},
      microsoft: {clientId: process.env.VEYRO_MICROSOFT_CLIENT_ID || oauthConfig.microsoft?.clientId},
    },
    // OAuth destinations are fixed in oauth.cjs and opened only by the explicit Connect action.
    openBrowser: openExternal,
  });
  const imapSessions = new Map();
  const newImapSession = () => {
    const {ImapSession} = require('./mail-connector.cjs');
    return new ImapSession();
  };
  const connectorFor = (account, imapSession) => (testing && options.createMailConnector ? options.createMailConnector : require('./mail-connector.cjs').createMailConnector)({account, imapSession});
  const views = new Map();
  const protectedSessions = new Map();
  const downloads = new Map();
  const accountQueues = new Map();
  const removing = new Set();
  const oauthAttempts = new Map();
  const messageViews = new Map();
  const themes = new Set(['dark', 'light', 'system']);
  const recentMessages = new RecentMessages();
  const readAhead = new MailReadAhead({makeSession: newImapSession, connectorFor, cache: recentMessages});
  let window, accounts = [], activeId, dialogOpen = false, promptOpen = false, toast = '', shuttingDown = false, googleAddition;
  let mutation = Promise.resolve();
  let activeMailWrites = 0, updateLocked = false;
  const updater = createUpdater({currentVersion:app.getVersion(), enabled:app.isPackaged, userData:app.getPath('userData'),
    execPath:process.execPath, publish, readyToRestart, lockEditors:locked => { updateLocked = locked; layout(); }, quit:() => app.quit()});
  async function readyToRestart() {
    if (shuttingDown || googleAddition || activeMailWrites || promptOpen || [...downloads.values()].some(items => items.size))
      throw new UpdateError('Vent på at den igangværende handling er afsluttet, og prøv igen.');
    // The company editor also retains its draft when its dialog is closed. Only
    // return a boolean from each trusted document, never its draft or mail text.
    for (const {view,native} of views.values()) {
      const wc = view.webContents;
      if (wc.isDestroyed() || wc.isCrashed()) continue;
      const trusted = native ? policy.trustedDocument(wc.getURL(),policy.CLIENT_URL) : policy.allowedRemote(wc.getURL(),origin);
      if (!trusted) continue;
      const dirty = await wc.executeJavaScript(native ? "Boolean(document.querySelector('#compose-dialog[open]'))" :
        "Boolean(document.querySelector('#composer[open], #post-dialog[open]') || document.getElementById('message-text')?.value || (!document.querySelector('#draft[data-saved]') && ['recipient','cc','subject','body'].some(id => document.getElementById(id)?.value)))");
      if (dirty) throw new UpdateError('Du har en åben kladde eller usendt tekst. Gem, send eller kassér den før genstart.');
    }
  }

  function sessionFor(id) {
    if (!window || window.isDestroyed() || shuttingDown || removing.has(id)) return;
    if (!imapSessions.has(id)) imapSessions.set(id, newImapSession());
    return imapSessions.get(id);
  }
  function retireSession(id) {
    readAhead.cancel(id);
    const entry = views.get(id);
    if (entry) entry.listPage = null;
    imapSessions.get(id)?.close();
    imapSessions.delete(id);
    recentMessages.clear(id);
  }
  function accountById(id) {
    const account = accounts.find((item) => item.id === id);
    if (!account) throw new Error('Kontoen findes ikke længere.');
    return account;
  }
  async function saveAccounts(theme = nativeTheme.themeSource) {
    await fs.mkdir(path.dirname(accountsFile), {recursive: true, mode: 0o700});
    await fs.writeFile(`${accountsFile}.tmp`, JSON.stringify({version: 1, accounts, activeId, theme}), {mode: 0o600});
    await fs.rename(`${accountsFile}.tmp`, accountsFile);
  }
  async function loadAccounts() {
    try {
      const data = JSON.parse(await fs.readFile(accountsFile, 'utf8'));
      if (!Array.isArray(data.accounts)) throw new Error('Invalid accounts');
      nativeTheme.themeSource = themes.has(data.theme) ? data.theme : 'dark';
      const ids = new Set();
      accounts = data.accounts.slice(0, 30).map((item) => {
        if (!policy.UUID.test(item.id) || ids.has(item.id) || !['veyro', 'external'].includes(item.kind)) throw new Error('Invalid account');
        ids.add(item.id);
        return {id: item.id, label: policy.normalizeLabel(item.label), kind: item.kind};
      });
      activeId = accounts.some((item) => item.id === data.activeId) ? data.activeId : accounts[0]?.id;
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Kontolisten kunne ikke læses. Dine gemte kontodata er bevaret.');
      nativeTheme.themeSource = 'dark';
      accounts = [];
      activeId = undefined;
      await saveAccounts();
    }
  }
  function state() {
    const entry = views.get(activeId);
    return {accounts, activeId, status: entry?.status || 'empty', section: entry?.section || 'mail', dialogOpen, toast,
      oauth: oauth.availability(), googleConnecting: !!googleAddition, theme: nativeTheme.themeSource, version: app.getVersion(), update:updater.snapshot()};
  }
  function publish() {
    if (window && !window.isDestroyed()) window.webContents.send('veyro:state', state());
  }
  function layout() {
    if (!window || window.isDestroyed()) return;
    const [width, height] = window.getContentSize();
    for (const [id, entry] of views) {
      entry.view.setBounds({x: 112, y: 0, width: Math.max(0, width - 112), height});
      const visible = id === activeId && !dialogOpen && !updateLocked && entry.status === 'ready';
      entry.view.setVisible(visible);
      if (entry.native) {
        const listAvailable = visible && window.isVisible() && !window.isMinimized();
        if (entry.listAvailable !== listAvailable) {
          entry.listAvailable = listAvailable;
          if (listAvailable) entry.view.webContents.send('veyro:measure-list');
          else readAhead.cancel(id);
        }
      }
    }
  }
  function notify(message) { toast = message; publish(); }
  function invalidateOAuth(id) {
    const generation = (oauthAttempts.get(id) || 0) + 1;
    oauthAttempts.set(id, generation);
    oauth.cancel(id);
    return generation;
  }
  function beginGoogle() {
    if (googleAddition) throw new Error('Et Google-login er allerede i gang.');
    if (!oauth.availability().google.available) throw new Error('Google-login er ikke aktiveret i denne version.');
    const attempt = {id: randomUUID(), cancelled: false, committed: false};
    googleAddition = attempt;
    publish();
    return attempt;
  }
  function cancelGoogle() {
    if (googleAddition && !googleAddition.committed) {
      googleAddition.cancelled = true;
      oauth.cancel(googleAddition.id);
      googleAddition = undefined;
      publish();
    }
    return state();
  }
  function enqueueAccount(id, operation, readAcknowledgement) {
    const queue = accountQueues.get(id) || {tail: Promise.resolve(), pending: new Map()};
    const result = queue.tail.then(operation);
    queue.pending.set(result, readAcknowledgement);
    const finished = () => {
      queue.pending.delete(result);
      if (!queue.pending.size) accountQueues.delete(id);
    };
    queue.tail = result.then(finished, finished);
    accountQueues.set(id, queue);
    return result;
  }
  async function addGoogle(attempt) {
    const assertAttempt = () => {
      if (attempt.cancelled || shuttingDown || googleAddition !== attempt) throw new Error('Login blev annulleret.');
    };
    try {
      assertAttempt();
      if (!(await vault.available())) throw new Error('Operativsystemets sikre nøglering er ikke tilgængelig.');
      assertAttempt();
      const tokens = await oauth.connect(attempt.id, 'google');
      assertAttempt();
      const profile = verifiedGoogleProfile({...tokens.identity, email_verified: true});
      const account = {...providerAccount('google', profile.email, profile.name), oauthSubject: profile.sub};
      await connectorFor({...account, id: attempt.id, imap: {...account.imap, accessToken: tokens.accessToken}, smtp: {...account.smtp, accessToken: tokens.accessToken}}).verify();
      assertAttempt();
      // New configuration IPC is blocked during this flow. Drain pre-existing
      // account work before choosing a duplicate, then serialize its vault write
      // with drafts and token refreshes so those cannot be overwritten.
      await Promise.all([...accountQueues.values()].map(queue => queue.tail));
      assertAttempt();
      let duplicate;
      for (const metadata of accounts.filter((item) => item.kind === 'external')) {
        const saved = await vault.read(metadata.id);
        if (googleAccountMatches(saved.account, profile)) { duplicate = metadata; break; }
      }
      assertAttempt();
      if (!duplicate && accounts.length >= 30) throw new Error('Du kan have op til 30 konti.');
      const id = duplicate?.id || randomUUID();
      await enqueueAccount(id, async () => {
        assertAttempt();
        const saved = duplicate ? await vault.read(id) : {drafts: []};
        if (duplicate && !googleAccountMatches(saved.account, profile)) throw new Error('Kontoen blev ændret. Prøv at logge ind igen.');
        const previousActive = activeId;
        let listed = false;
        try {
          await vault.write(id, {...saved, account: {...account, id}, oauth: tokens});
          assertAttempt();
          if (!duplicate) {
            accounts.push({id, label: policy.normalizeLabel((profile.name || profile.email).slice(0, 64)), kind: 'external'});
            listed = true;
            await saveAccounts();
            assertAttempt();
          }
          attempt.committed = true;
        } catch (error) {
          if (duplicate) await vault.write(id, saved); else await vault.remove(id);
          if (listed) { accounts = accounts.filter((item) => item.id !== id); activeId = previousActive; await saveAccounts(); }
          throw error;
        }
        retireSession(id);
        clearMessageViews(id);
      });
      await switchAccount(id);
      // Existing native renderers retain a public identity snapshot until reload.
      if (duplicate) views.get(id)?.view.webContents.reload();
      if (googleAddition === attempt) { googleAddition = undefined; publish(); }
      return state();
    } finally {
      if (googleAddition === attempt) { googleAddition = undefined; publish(); }
    }
  }
  function messageView(url, accountId) {
    if (typeof url !== 'string' || !/^veyro:\/\/message\/[a-f0-9-]{36}$/.test(url)) return undefined;
    const record = messageViews.get(url);
    if (!record || record.accountId !== accountId || Date.now() - record.createdAt > 30 * 60 * 1000) return undefined;
    return record;
  }
  function clearMessageViews(accountId) {
    for (const [url, record] of messageViews) if (record.accountId === accountId) messageViews.delete(url);
  }
  function openMessageView(id, result) {
    clearMessageViews(id);
    const {html, remoteImages, ...message} = result;
    if (!html || typeof html !== 'string') return message;
    const images = new Set((remoteImages || []).filter((value) => {
      try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; }
    }));
    const htmlUrl = `veyro://message/${randomUUID()}`;
    messageViews.set(htmlUrl, {accountId: id, html, images, enabled: false, createdAt: Date.now()});
    return {...message, htmlUrl, hasRemoteImages: images.size > 0, richAvailable: true};
  }
  function messageImageAllowed(details, id) {
    const record = messageView(details.frame?.url, id);
    return !!record?.enabled && details.resourceType === 'image'
      && details.webContentsId === views.get(id)?.view.webContents.id
      && record.images.has(details.url);
  }
  async function confirmExternal(value) {
    const url = policy.externalURL(value);
    if (!url || promptOpen || !window || window.isDestroyed()) return;
    promptOpen = true;
    try {
      const result = await prompt.showMessageBox(window, {
        type: 'question', title: 'Åbn link uden for Veyro Mail?',
        message: 'Vil du åbne dette link i en anden app?', detail: url,
        buttons: ['Annuller', 'Åbn link'], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (result.response === 1) await openExternal(url);
    } catch { notify('Linket kunne ikke åbnes.'); }
    finally { promptOpen = false; }
  }
  function secureContents(contents, {remote = false, expected, accountId} = {}) {
    contents.setWindowOpenHandler(({url}) => {
      if (remote && policy.allowedRemote(url, origin)) void contents.loadURL(url).catch(() => {});
      else void confirmExternal(url);
      return {action: 'deny'};
    });
    const guard = (event, target) => {
      const url = typeof target === 'string' ? target : target.url;
      if ((remote && policy.allowedRemote(url, origin)) || (!remote && policy.trustedDocument(url, expected))) return;
      event.preventDefault();
      void confirmExternal(url);
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.on('will-frame-navigate', (event) => {
      const details = event;
      if (details.isMainFrame) return;
      if (remote && (policy.allowedRemote(details.url, origin) || ['about:blank', 'about:srcdoc'].includes(details.url))) return;
      if (!remote && messageView(details.url, accountId)) return;
      event.preventDefault();
      void confirmExternal(details.url);
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  }
  function configureSession(id, native = false) {
    if (protectedSessions.has(id)) return protectedSessions.get(id);
    const ses = session.fromPartition(policy.partitionFor(id));
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
    // Block cross-origin document loads even when navigation starts outside a click handler.
    ses.webRequest.onBeforeRequest((details, callback) => {
      if (native) {
        callback({cancel: !details.url.startsWith('veyro://mail/') && !messageView(details.url, id) && !messageImageAllowed(details, id)});
      } else if (['mainFrame', 'subFrame'].includes(details.resourceType)) {
        callback({cancel: !policy.allowedRemote(details.url, origin) && !['about:blank', 'about:srcdoc'].includes(details.url)});
      } else {
        const url = policy.parseURL ? policy.parseURL(details.url) : new URL(details.url);
        callback({cancel: ['file:', 'veyro:'].includes(url.protocol) || (url.protocol === 'http:' && !testing)});
      }
    });
    if (native) {
      ses.webRequest.onBeforeSendHeaders((details, callback) => {
        const headers = {...details.requestHeaders};
        if (details.url.startsWith('https:')) for (const key of Object.keys(headers)) {
          if (['cookie', 'authorization', 'referer', 'origin'].includes(key.toLowerCase())) delete headers[key];
        }
        callback({requestHeaders: headers});
      });
      ses.webRequest.onHeadersReceived((details, callback) => {
        const headers = {...details.responseHeaders};
        if (details.url.startsWith('https:')) for (const key of Object.keys(headers)) if (key.toLowerCase() === 'set-cookie') delete headers[key];
        callback({responseHeaders: headers});
      });
    }
    ses.on('will-download', (event, item, contents) => {
      const owner = views.get(id);
      const url = item.getURL();
      const allowed = policy.allowedRemote(url, origin) || (url.startsWith('blob:') && policy.allowedRemote(url.slice(5), origin));
      if (native || !owner || owner.view.webContents !== contents || !allowed) { event.preventDefault(); return; }
      const items = downloads.get(id) || new Set();
      items.add(item); downloads.set(id, items);
      item.setSaveDialogOptions({
        title: 'Gem vedhæftning',
        defaultPath: path.join(app.getPath('downloads'), policy.safeFilename(item.getFilename())),
        properties: ['showOverwriteConfirmation', 'createDirectory'],
      });
      item.once('done', (_event, status) => {
        items.delete(item);
        if (status === 'completed') notify('Vedhæftningen er gemt.');
        else if (status !== 'cancelled') notify('Download mislykkedes. Prøv igen.');
      });
    });
    protectedSessions.set(id, ses);
    return ses;
  }
  async function installProtocol(ses, accountId) {
    const files = new Map([
      ['shell/index.html', ['shell.html', 'text/html']], ['shell/shell.js', ['shell.js', 'text/javascript']],
      ['shell/shell.css', ['shell.css', 'text/css']], ['shell/logo.svg', ['assets/logo.svg', 'image/svg+xml']],
      ['shell/manrope.woff2', ['assets/manrope.woff2', 'font/woff2']],
      ['mail/index.html', ['mail-client.html', 'text/html']],
      ['mail/mail-client.js', ['mail-client.js', 'text/javascript']], ['mail/mail-client.css', ['mail-client.css', 'text/css']],
      ['mail/manrope.woff2', ['assets/manrope.woff2', 'font/woff2']], ['mail/logo.svg', ['assets/logo.svg', 'image/svg+xml']],
      ['shell/theme.css', ['theme.css', 'text/css']], ['mail/theme.css', ['theme.css', 'text/css']],
    ]);
    await ses.protocol.handle('veyro', async (request) => {
      const url = new URL(request.url);
      if (url.hostname === 'message') {
        const record = messageView(url.href, accountId);
        if (!record || request.method !== 'GET') return new Response('Not found', {status: 404});
        return new Response(record.html, {headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': `default-src 'none'; sandbox; script-src 'none'; style-src 'unsafe-inline'; img-src data:${record.enabled ? ' https:' : ''}; font-src 'none'; frame-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`,
          'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
        }});
      }
      const file = files.get(`${url.hostname}${url.pathname}`);
      if (!file || url.search || url.username || url.password || request.method !== 'GET') return new Response('Not found', {status: 404});
      try {
        return new Response(await fs.readFile(path.join(__dirname, file[0])), {headers: {
          'Content-Type': `${file[1]}; charset=utf-8`,
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src veyro://message; object-src 'none'; base-uri 'none'; form-action 'none'",
          'X-Content-Type-Options': 'nosniff',
        }});
      } catch { return new Response('Not found', {status: 404}); }
    });
  }
  async function createView(account) {
    const native = account.kind === 'external';
    const ses = configureSession(account.id, native);
    if (native && !(await ses.protocol.isProtocolHandled('veyro'))) await installProtocol(ses, account.id);
    // Keep the existing cookie and device-key partition. The UI ships in
    // app.asar, and company pages still have no preload or privileged bridge.
    if (!native) await installCompanyAssets(ses, origin);
    const preferences = {...policy.secureWebPreferences, session: ses};
    if (native) preferences.preload = path.join(__dirname, 'mail-preload.cjs');
    const view = new WebContentsView({webPreferences: preferences});
    const entry = {view, native, status: 'loading', section: 'mail', failed: false};
    views.set(account.id, entry);
    window.contentView.addChildView(view);
    view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#20211f' : '#faf9f6');
    if (!native) view.webContents.setUserAgent(view.webContents.getUserAgent() + ' VeyroMailDesktop/' + app.getVersion());
    secureContents(view.webContents, {remote: !native, expected: policy.CLIENT_URL, accountId: account.id});
    // The loading spinner also runs for the sandboxed message iframe. Only a
    // new top-level document replaces the account view.
    view.webContents.on('did-start-navigation', (event) => {
      if (!event.isMainFrame || event.isSameDocument) return;
      entry.listPage = null;
      readAhead.cancel(account.id);
      entry.failed = false; entry.status = 'loading'; layout(); publish();
    });
    view.webContents.on('did-finish-load', () => { if (!entry.failed) entry.status = 'ready'; layout(); publish(); });
    view.webContents.on('did-stop-loading', () => {
      // A download can stop navigation without finishing a new document.
      if (!entry.failed && entry.status === 'loading' && view.webContents.getURL()) { entry.status = 'ready'; layout(); publish(); }
    });
    view.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) { entry.failed = true; entry.status = 'offline'; layout(); publish(); }
    });
    view.webContents.on('render-process-gone', () => { entry.status = 'offline'; layout(); publish(); });
    function updateSection(url) {
      const parsed = new URL(url);
      const path = parsed.pathname.replace(/^\/u\/[0-9a-f]{32}\//, '/');
      if (path === '/team') entry.section = parsed.hash === '#intranet' ? 'intranet' : 'chat';
      else entry.section = path === '/calendar' ? 'calendar' : 'mail';
      publish();
    }
    view.webContents.on('did-navigate', (_event, url) => updateSection(url));
    view.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) updateSection(url); });
    layout();
    void view.webContents.loadURL(native ? policy.CLIENT_URL : origin).catch(() => {});
    return entry;
  }
  async function switchAccount(id) {
    const account = accountById(id);
    if (activeId && activeId !== id) readAhead.cancel(activeId);
    activeId = id;
    if (!views.has(id)) await createView(account);
    await saveAccounts();
    layout(); publish();
  }
  async function removeAccount(id) {
    const account = accountById(id);
    const result = await prompt.showMessageBox(window, {
      type: 'warning', title: 'Fjern konto', message: `Fjern “${account.label}” fra denne computer?`,
      detail: 'Login, cookies, cache og lokale kladder slettes for denne konto. Mails på serveren bliver ikke slettet.',
      buttons: ['Annuller', 'Fjern konto'], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (result.response !== 1) return state();
    removing.add(id);
    readAhead.cancel(id);
    invalidateOAuth(id);
    // Finish any in-flight account operation before deleting its credential vault.
    await accountQueues.get(id)?.tail;
    retireSession(id);
    for (const download of downloads.get(id) || []) download.cancel();
    downloads.delete(id);
    const entry = views.get(id);
    if (entry) { window.contentView.removeChildView(entry.view); entry.view.webContents.close(); views.delete(id); }
    const ses = configureSession(id, account.kind === 'external');
    await ses.closeAllConnections();
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
    await vault.remove(id);
    clearMessageViews(id);
    accountQueues.delete(id);
    accounts = accounts.filter((item) => item.id !== id);
    if (activeId === id) activeId = accounts[0]?.id;
    if (activeId) await switchAccount(activeId); else await saveAccounts();
    removing.delete(id);
    layout(); publish();
    return state();
  }
  function assertSender(event, expected, contents) {
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || !policy.trustedDocument(event.senderFrame?.url, expected)) {
      throw new Error('Denne side har ikke adgang til desktop-funktioner.');
    }
  }
  async function shellAction(action, payload = {}, googleAttempt) {
    switch (action) {
      case 'state': return state();
      case 'setTheme':
        if (!themes.has(payload.theme)) throw new Error('Vælg et gyldigt tema.');
        await saveAccounts(payload.theme);
        nativeTheme.themeSource = payload.theme;
        publish();
        return state();
      case 'checkUpdate': await updater.check(); return state();
      case 'installUpdate': await updater.apply(); return state();
      case 'dialog': dialogOpen = payload.open === true; layout(); publish(); return state();
      case 'addGoogle': return addGoogle(googleAttempt || beginGoogle());
      case 'cancelGoogle': return cancelGoogle();
      case 'add': {
        if (accounts.length >= 30) throw new Error('Du kan have op til 30 konti.');
        if (!['veyro', 'external'].includes(payload.kind)) throw new Error('Vælg en kontotype.');
        const account = {id: randomUUID(), label: policy.normalizeLabel(payload.label), kind: payload.kind};
        accounts.push(account);
        await switchAccount(account.id);
        return state();
      }
      case 'rename': accountById(payload.id).label = policy.normalizeLabel(payload.label); await saveAccounts(); publish(); return state();
      case 'switch': await switchAccount(payload.id); return state();
      case 'remove': return removeAccount(payload.id);
      case 'section': {
        const account = accountById(activeId);
        if (account.kind !== 'veyro' && payload.section !== 'mail') throw new Error('Dette område kræver adgang til en Veyro-firmakonto.');
        const routes = {mail: '/', calendar: '/calendar', chat: '/team#chat', intranet: '/team#intranet'};
        if (!Object.hasOwn(routes, payload.section)) throw new Error('Ukendt område.');
        const entry = views.get(activeId);
        entry.section = payload.section;
        const currentURL = entry.view.webContents.getURL();
        const slot = policy.allowedRemote(currentURL, origin) && /^\/u\/[0-9a-f]{32}(?=\/)/.exec(new URL(currentURL).pathname);
        const accountPrefix = slot ? slot[0] : '';
        void entry.view.webContents.loadURL(account.kind === 'external' ? policy.CLIENT_URL : `${origin}${accountPrefix}${routes[payload.section]}`).catch(() => {});
        publish(); return state();
      }
      case 'retry': {
        const entry = views.get(activeId);
        if (entry) {
          // A retry may begin before Chromium finishes the failed navigation;
          // in that case did-start-loading need not fire again.
          entry.failed = false;
          entry.status = 'loading';
          layout(); publish();
          entry.view.webContents.reload();
        }
        return state();
      }
      case 'dismiss': toast = ''; publish(); return state();
      default: throw new Error('Ukendt desktop-handling.');
    }
  }
  function publicAccount(account) {
    if (!account) return undefined;
    const endpoint = (value) => ({host: value.host, port: value.port, secure: value.secure, user: value.user});
    return {email: account.email, name: account.name, saveSent: account.saveSent, authType: account.authType, oauthProvider: account.oauthProvider,
      imap: endpoint(account.imap), smtp: endpoint(account.smtp)};
  }
  async function authenticatedAccount(id, saved) {
    if (!saved.account) throw new Error('Forbind først din mailkonto.');
    if (saved.account.authType !== 'oauth') return saved.account;
    const tokens = await oauth.fresh(saved.oauth);
    if (tokens !== saved.oauth) await vault.write(id, {...saved, oauth: tokens});
    return {...saved.account, imap: {...saved.account.imap, accessToken: tokens.accessToken}, smtp: {...saved.account.smtp, accessToken: tokens.accessToken}};
  }
  function warmVisibleRows(id, payload) {
    const entry = views.get(id);
    const page = entry?.listPage;
    if (id !== activeId || dialogOpen || !entry?.listAvailable || !page || page.pageToken !== payload?.pageToken ||
        page.folder !== payload.folder || page.uidValidity !== payload.uidValidity) return;
    if (!Array.isArray(payload.uids) || payload.uids.length > page.rows.size) return;
    const messages = [...new Set(payload.uids)].map(uid => page.rows.get(uid)).filter(Boolean);
    if (!messages.length) {
      readAhead.cancel(id);
      return;
    }
    // Only credential refresh joins the account queue. Background mail traffic
    // uses its own connection and cannot delay a send or a click.
    const getAccount = () => enqueueAccount(id, async () => {
      if (id !== activeId || !entry.listAvailable || entry.listPage !== page || shuttingDown || removing.has(id)) throw new Error('Postkassen er lukket.');
      return authenticatedAccount(id, await vault.read(id));
    });
    void readAhead.schedule(id, getAccount, page.folder, {uidValidity: page.uidValidity, messages});
  }
  async function mailAction(id, action, payload = {}, oauthGeneration) {
    const metadata = accountById(id);
    if (metadata.kind !== 'external') throw new Error('Ikke en ekstern mailkonto.');
    const requestWindow = window;
    const requestIsOpen = () => requestWindow && requestWindow === window && !shuttingDown && !removing.has(id);
    if (action === 'message') {
      if (!requestIsOpen()) throw new Error('Postkassen er lukket.');
      const recent = recentMessages.get(id, payload);
      if (recent) return openMessageView(id, recent);
      const pendingRead = readAhead.inFlight(id, payload);
      if (pendingRead) {
        await pendingRead;
        if (!requestIsOpen()) throw new Error('Postkassen er lukket.');
        const prepared = recentMessages.get(id, payload);
        if (prepared) return openMessageView(id, prepared);
      }
    }
    const saved = await vault.read(id);
    const identity = (account = saved.account) => ({id, label: metadata.label, configured: !!account, account: publicAccount(account), oauth: oauth.availability()});
    if (action === 'bootstrap') return identity();
    if (action === 'messageImages') {
      const previous = messageView(payload.htmlUrl, id);
      if (!previous) throw new Error('Åbn mailen igen for at vise billeder.');
      messageViews.delete(payload.htmlUrl);
      const htmlUrl = `veyro://message/${randomUUID()}`;
      messageViews.set(htmlUrl, {...previous, enabled: payload.enabled === true, createdAt: Date.now()});
      return {htmlUrl, hasRemoteImages: previous.images.size > 0, richAvailable: true};
    }
    if (action === 'oauthConnect') {
      const assertAttempt = () => {
        if (removing.has(id) || shuttingDown || (oauthGeneration !== undefined && oauthAttempts.get(id) !== oauthGeneration)) throw new Error('Login blev annulleret.');
      };
      assertAttempt();
      const tokens = await oauth.connect(id, payload.provider, payload.provider === 'google' ? undefined : payload.email);
      assertAttempt();
      const profile = payload.provider === 'google' ? verifiedGoogleProfile({...tokens.identity, email_verified: true}) : undefined;
      if (profile && saved.account && !googleAccountMatches(saved.account, profile)) throw new Error('Du valgte en anden Google-konto. Brug Tilføj konto for at beholde kontiene hver for sig.');
      const account = {...providerAccount(payload.provider, profile?.email || payload.email, profile?.name || payload.name), id,
        ...(profile ? {oauthSubject: profile.sub} : {})};
      const authenticated = {...account, imap: {...account.imap, accessToken: tokens.accessToken}, smtp: {...account.smtp, accessToken: tokens.accessToken}};
      await connectorFor(authenticated).verify();
      assertAttempt();
      try {
        await vault.write(id, {...saved, account, oauth: tokens});
        assertAttempt();
      } catch (error) { await vault.write(id, saved); throw error; }
      retireSession(id);
      clearMessageViews(id);
      return identity(account);
    }
    if (action === 'configure') {
      const account = {id, email: payload.email, name: payload.name, saveSent: payload.saveSent,
        imap: policy.accountEndpoint(payload.imap, saved.account?.imap, payload.email, saved.account?.email),
        smtp: policy.accountEndpoint(payload.smtp, saved.account?.smtp, payload.email, saved.account?.email),
      };
      const connector = connectorFor(account);
      await connector.verify();
      await vault.write(id, {...saved, account, oauth: undefined});
      retireSession(id);
      clearMessageViews(id);
      return identity(account);
    }
    if (action === 'drafts') return saved.drafts || [];
    if (action === 'saveDraft') {
      if (!payload || typeof payload !== 'object' || JSON.stringify(payload).length > 35 * 1024 * 1024) throw new Error('Kladden er for stor.');
      const draft = {...payload, id: policy.UUID.test(payload.id) ? payload.id : randomUUID(), updatedAt: new Date().toISOString()};
      const drafts = (saved.drafts || []).filter((item) => item.id !== draft.id);
      if (drafts.length >= 50) throw new Error('Du kan gemme op til 50 lokale kladder.');
      await vault.write(id, {...saved, drafts: [...drafts, draft]});
      return draft;
    }
    if (action === 'deleteDraft') {
      await vault.write(id, {...saved, drafts: (saved.drafts || []).filter((item) => item.id !== payload.id)});
      return {ok: true};
    }
    if (!saved.account) throw new Error('Forbind først din mailkonto.');
    if (action === 'message') {
      if (!requestIsOpen()) throw new Error('Postkassen er lukket.');
      const recent = recentMessages.get(id, payload);
      if (recent) return openMessageView(id, recent);
      readAhead.exclude(id, payload);
    }
    if (action === 'openProviderView') {
      if (!isGmailHost(saved.account.imap.host)) throw new Error('Denne visning kræver Gmail.');
      const url = gmailWebViewUrl(payload.webView, saved.account.email);
      if (!url) throw new Error('Ukendt Gmail-visning.');
      await openExternal(url);
      return {ok: true};
    }
    if (action === 'action') readAhead.exclude(id, payload);
    const authenticated = await authenticatedAccount(id, saved);
    const connector = connectorFor(authenticated, sessionFor(id));
    if (action === 'saveAttachment') {
      const attachment = await connector.attachment(payload);
      const result = await prompt.showSaveDialog(window, {title: 'Gem vedhæftning', defaultPath: path.join(app.getPath('downloads'), policy.safeFilename(attachment.filename)), properties: ['showOverwriteConfirmation', 'createDirectory']});
      if (result.canceled || !result.filePath) return {saved: false};
      await fs.writeFile(result.filePath, attachment.data);
      return {saved: true};
    }
    if (action === 'manageLabel' || action === 'messageLabel') {
      // Each Gmail label can expose the same message with a different IMAP UID.
      // A partial server write must also invalidate those alternate copies.
      readAhead.cancel(id);
      const view = views.get(id);
      if (view) view.listPage = null;
      try {
        return await connector[action](payload);
      } finally {
        recentMessages.clear(id);
      }
    }
    if (action === 'action') {
      try {
        const result = await connector.action(payload);
        recentMessages.applyAction(id, payload);
        return result;
      } catch (error) {
        // The server may have committed a write before the connection dropped.
        readAhead.cancel(id);
        recentMessages.clear(id);
        throw error;
      }
    }
    if (!['folders', 'sidebar', 'messages', 'message', 'send'].includes(action)) throw new Error('Ukendt mailhandling.');
    const result = await connector[action](payload);
    if (action === 'messages' && requestIsOpen()) {
      const folder = payload.folder ?? 'INBOX';
      recentMessages.refreshFolder(id, folder, result);
      const entry = views.get(id);
      if (entry) {
        const pageToken = randomUUID();
        entry.listPage = {folder, pageToken, uidValidity: result.uidValidity,
          rows: new Map(result.messages.map(({uid, size}) => [uid, {uid, size}]))};
        readAhead.cancel(id);
        return {...result, pageToken};
      }
    }
    if (action === 'message') {
      if (!requestIsOpen()) throw new Error('Postkassen er lukket.');
      recentMessages.remember(id, payload, result);
      return openMessageView(id, result);
    }
    return result;
  }
  await app.whenReady();
  await loadAccounts();
  nativeTheme.on('updated', () => {
    const dark = nativeTheme.shouldUseDarkColors;
    if (window && !window.isDestroyed()) window.setBackgroundColor(dark ? '#20211f' : '#f4f2ec');
    for (const {view} of views.values()) view.setBackgroundColor(dark ? '#20211f' : '#faf9f6');
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  await installProtocol(session.defaultSession);
  ipcMain.handle('veyro:shell', (event, action, payload) => {
    assertSender(event, policy.SHELL_URL, window?.webContents);
    if (updateLocked) return state();
    if (action === 'cancelGoogle') return cancelGoogle();
    // Pure UI state remains responsive while an OAuth/mail-server operation is
    // awaiting the network; account mutations still use the serialized queue.
    if (action === 'state' || action === 'dialog') return shellAction(action, payload);
    const googleAttempt = action === 'addGoogle' ? beginGoogle() : undefined;
    const result = mutation.then(() => shellAction(action, payload, googleAttempt));
    mutation = result.catch(() => {});
    return result;
  });
  ipcMain.handle('veyro:mail', (event, action, payload) => {
    const entry = [...views.entries()].find(([, candidate]) => candidate.view.webContents === event.sender);
    if (!entry) throw new Error('Ukendt konto.');
    assertSender(event, policy.CLIENT_URL, entry[1].view.webContents);
    if (updateLocked) throw new Error('Appen genstarter for at installere opdateringen.');
    if (removing.has(entry[0])) throw new Error('Kontoen bliver fjernet.');
    if (action === 'oauthCancel') { invalidateOAuth(entry[0]); return {cancelled: true}; }
    if (googleAddition && ['configure', 'oauthConnect'].includes(action)) throw new Error('Afslut eller annuller først dit Google-login.');
    if (typeof action !== 'string' || payload === null || (typeof payload !== 'object' && payload !== undefined)) throw new Error('Ugyldig mailhandling.');
    const id = entry[0];
    if (action === 'visibleMessages') return warmVisibleRows(id, payload);
    const pending = accountQueues.get(id)?.pending;
    if (action === 'message' && window && !shuttingDown && onlyOtherReadAcknowledgements(pending, payload)) {
      // A read acknowledgement for a different message cannot change this body or its flags.
      const recent = recentMessages.get(id, payload);
      if (recent) return openMessageView(id, recent);
    }
    const acknowledgement = action === 'action' && payload?.action === 'read' ? {folder: payload.folder, uidValidity: payload.uidValidity, uid: payload.uid} : undefined;
    const generation = action === 'oauthConnect' ? invalidateOAuth(id) : undefined;
    const writes = ['configure','oauthConnect','saveDraft','deleteDraft','send','manageLabel','messageLabel','saveAttachment'].includes(action) ||
      action === 'action' && !acknowledgement;
    if (writes) activeMailWrites++;
    const operation = enqueueAccount(id, () => mailAction(id, action, payload, generation), acknowledgement);
    return writes ? operation.finally(() => { activeMailWrites--; }) : operation;
  });
  function currentContents() { return views.get(activeId)?.view.webContents; }
  function mailShortcut(action) {
    const entry = views.get(activeId);
    if (dialogOpen || promptOpen || updateLocked || entry?.section !== 'mail') return;
    const contents = entry.view.webContents;
    if (contents.isDestroyed()) return;
    const url = contents.getURL();
    if (entry.native ? !policy.trustedDocument(url, policy.CLIENT_URL) :
      !policy.allowedRemote(url, origin) || !/^\/(?:[ue]\/[0-9a-f]{32}\/)?$/.test(new URL(url).pathname)) return;
    const operation = action === 'compose' ? "document.getElementById('compose')?.click()" :
      "document.getElementById('search')?.select()";
    void contents.executeJavaScript("if (!document.querySelector('dialog[open]') && document.getElementById('compose')?.getClientRects().length) " + operation).catch(() => {});
  }
  function buildMenu() {
    const active = () => currentContents();
    const template = [
      ...(process.platform === 'darwin' ? [{role: 'appMenu', label: 'Veyro Mail'}] : []),
      {label: 'Konto', submenu: [
        {label: 'Ny mail', accelerator: 'CmdOrCtrl+N', click: () => mailShortcut('compose')},
        {label: 'Søg i mappen', accelerator: 'CmdOrCtrl+F', click: () => mailShortcut('search')},
        {label: 'Tilføj konto…', accelerator: 'CmdOrCtrl+Shift+A', click: () => { dialogOpen = true; layout(); window.webContents.send('veyro:open-add'); }},
        {type: 'separator'}, {role: process.platform === 'darwin' ? 'close' : 'quit'},
      ]},
      {label: 'Rediger', submenu: [{role: 'undo'}, {role: 'redo'}, {type: 'separator'}, {role: 'cut'}, {role: 'copy'}, {role: 'paste'}, {role: 'selectAll'}]},
      {label: 'Vis', submenu: [
        {label: 'Genindlæs', accelerator: 'CmdOrCtrl+R', click: () => active()?.reload()},
        {label: 'Genindlæs uden cache', accelerator: 'CmdOrCtrl+Shift+R', click: () => active()?.reloadIgnoringCache()},
        {type: 'separator'},
        {label: 'Zoom ind', accelerator: 'CmdOrCtrl+Plus', click: () => { const c = active(); if (c) c.setZoomLevel(Math.min(c.getZoomLevel() + 0.5, 3)); }},
        {label: 'Zoom ud', accelerator: 'CmdOrCtrl+-', click: () => { const c = active(); if (c) c.setZoomLevel(Math.max(c.getZoomLevel() - 0.5, -2)); }},
        {label: 'Faktisk størrelse', accelerator: 'CmdOrCtrl+0', click: () => active()?.setZoomLevel(0)},
        {type: 'separator'}, {role: 'togglefullscreen'},
      ]},
      {label: 'Vindue', submenu: [{role: 'minimize'}, {role: 'zoom'}]},
      {label: 'Hjælp', submenu: [{label: 'Om Veyro Mail', click: () => prompt.showMessageBox(window, {title: 'Veyro Mail', message: `Veyro Mail ${app.getVersion()}`, detail: 'Mail, chat og intranet — samlet på dit skrivebord.\nDenne betaversion er ikke signeret med et verificeret udgivercertifikat.'})}]},
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }
  async function createWindow() {
    window = new BrowserWindow({title: 'Veyro Mail', width: 1440, height: 960, minWidth: 920, minHeight: 640, show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#20211f' : '#f4f2ec', icon: path.join(__dirname, 'assets/icon.png'),
      webPreferences: {...policy.secureWebPreferences, preload: path.join(__dirname, 'preload.cjs')},
    });
    secureContents(window.webContents, {expected: policy.SHELL_URL});
    window.on('resize', layout);
    for (const event of ['hide', 'show', 'restore', 'minimize']) window.on(event, layout);
    window.on('closed', () => {
      cancelGoogle();
      readAhead.clear();
      for (const id of imapSessions.keys()) retireSession(id);
      for (const entry of views.values()) if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
      views.clear(); messageViews.clear(); recentMessages.clear(); window = undefined;
    });
    await window.loadURL(policy.SHELL_URL);
    if (activeId) await switchAccount(activeId);
    buildMenu();
    if (!options.hidden) window.show();
    publish();
  }
  await createWindow();
  if (app.isPackaged && process.platform === 'darwin')
    await confirmRestart(app.getPath('userData'),app.getVersion(),process.argv).catch(() => {});
  updater.start();
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.on('activate', () => { if (!window && !shuttingDown) void createWindow(); else window?.show(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => {
    shuttingDown = true;
    updater.stop();
    readAhead.clear();
    oauth.cancelAll();
    for (const id of imapSessions.keys()) retireSession(id);
  });
  // Only an unpackaged test harness receives these references. This is never exposed to a page.
  if (testing) return {get window() { return window; }, views, messageViews, messageImageAllowed, state, shellAction, mailAction, assertSender, configureSession, vault, origin};
}

if (require.main === module) bootstrap().catch((error) => {
  dialog.showErrorBox('Veyro Mail kunne ikke starte', error.message);
  app.quit();
});
module.exports = {bootstrap};
