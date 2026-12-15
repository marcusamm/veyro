// All message content is untrusted. The reader builds its own DOM from allowed values.
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const node = (tag, className, value) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value != null) el.textContent = value;
    return el;
  };
  const icons = {
    inbox: '<path d="m3 12 3-7h12l3 7v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 13h5l2 3h4l2-3h5"/>',
    sent: '<path d="m3 10 17-6-5 16-4-7zM11 13l9-9"/>',
    archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11h14V8m-10 4h6"/>',
    search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/>',
    drafts: '<path d="M6 3h8l4 4v14H6zM14 3v5h4m-9 4h6m-6 4h6"/>',
    trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
    junk: '<path d="m8 3-5 5v8l5 5h8l5-5V8l-5-5zM12 7v6m0 3v.5"/>',
    other: '<path d="M3 6h6l2 2h10v11H3z"/>',
    write: '<path d="m13 6 5 5M4 20l4-1 12-12a2 2 0 0 0-4-4L4 16z"/>',
    close: '<path d="m5 5 14 14M19 5 5 19"/>',
    refresh: '<path d="M19 8a8 8 0 1 0 1 7M19 3v6h-6"/>',
    back: '<path d="m10 5-7 7 7 7M3 12h18"/>',
    reply: '<path d="m10 5-7 7 7 7M3 12h10q7 0 8 7"/>',
    replyAll: '<path d="m8 6-6 6 6 6m6-12-6 6 6 6m-6-6h6q6 0 8 6"/>',
    forward: '<path d="m14 5 7 7-7 7m7-7h-9q-7 0-9 7"/>',
    more: '<circle cx="4" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="20" cy="12" r="1.5"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    tag: '<path d="M3 4h10l8 8-9 9-9-9z"/><circle cx="8" cy="9" r="1"/>',
    external: '<path d="M13 3h8v8m0-8L10 14m0-9H4v15h15v-6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    next: '<path d="m9 5 7 7-7 7"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    clip: '<path d="m9 13 6-6a2 2 0 0 1 3 3l-8 8a4 4 0 1 1-6-6l9-9"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    starred: '<path d="m12 3 2.8 5.8 6.4.9-4.6 4.6 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.6 6.4-.9z"/>',
    important: '<path d="M3 6h12l6 6-6 6H3l5-6z"/>',
    purchases: '<path d="M4 8h16l-1 13H5zM8 8V6a4 4 0 0 1 8 0v2"/>',
    social: '<circle cx="10" cy="7" r="3"/><path d="M3 20v-2a7 7 0 0 1 14 0v2zM17 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
    updates: '<circle cx="12" cy="12" r="9"/><path d="M12 10v6m0-9v.3"/>',
    forums: '<path d="M3 4h14v10H7l-4 4zM9 17h8l4 4V9h-2"/>',
    promotions: '<path d="M3 11V4h7l11 11-7 7z"/><circle cx="7" cy="8" r="1"/>',
    all: '<path d="M3 8h18v12H3zM5 5h14m-13 7 6 4 6-4"/>',
    subscriptions: '<path d="M3 5h18v13H3zM3 6l9 7 9-7M16 21h6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
  };
  function icon(name) {
    const el = node('span', 'glyph');
    el.setAttribute('aria-hidden', 'true');
    // Only the static paths above enter the SVG template.
    const path = Object.hasOwn(icons, name) ? icons[name] : icons.other;
    el.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + path + '</svg>';
    return el;
  }
  document.querySelectorAll('[data-icon]').forEach(el => el.replaceWith(icon(el.dataset.icon)));

  const scopedSlot = /^\/([ue])\/([0-9a-f]{32})\/$/.exec(location.pathname);
  if (location.pathname !== '/' && !scopedSlot) {
    byId('connection-status').textContent = 'Postkasselinket er ugyldigt.';
    return;
  }
  const external = scopedSlot?.[1] === 'e';
  const mailboxRoot = location.pathname;
  const desktopLogin = !external && window.createDesktopMailLogin?.(mailboxRoot);
  for (const link of document.querySelectorAll('a[data-mailbox-page]')) {
    if (external) link.hidden = true;
    else link.setAttribute('href', mailboxRoot + link.getAttribute('href'));
  }
  if (external) {
    byId('entry-lead').textContent = 'Forbind din eksisterende postkasse med Veyro Mail.';
    byId('open-password').hidden = byId('schedule-toggle').hidden = true;
    byId('choose-mail-view').textContent = 'Mapper';
  } else {
    byId('choose-provider').textContent = 'Brug Gmail, Outlook eller en anden mailudbyder';
  }

  const folderNames = {inbox: 'Indbakke', sent: 'Sendt', drafts: 'Kladder', archive: 'Arkiv', junk: 'Spam', trash: 'Papirkurv'};
  const companyViews = {
    starred: ['Stjernemarkerede', 'starred'], snoozed: ['Udsatte', 'clock'], important: ['Vigtige', 'important'],
    purchases: ['Køb', 'purchases'], social: ['Sociale medier', 'social'], updates: ['Opdateringer', 'updates'],
    forums: ['Fora', 'forums'], promotions: ['Promoveringer', 'promotions'], scheduled: ['Planlagt', 'clock'],
    all: ['Alle mails', 'all'], subscriptions: ['Abonnementer', 'subscriptions']
  };
  const primaryNav = ['inbox', 'starred', 'snoozed', 'important', 'sent', 'drafts', 'purchases', 'social', 'updates', 'forums', 'promotions'];
  const extraNav = ['scheduled', 'all', 'archive', 'junk', 'trash', 'subscriptions'];
  let sidebarView = '', sidebarLabel = '', extraExpanded = true;
  const folderNav = byId('folders').closest('nav');
  function showMobileFolders(show) {
    folderNav.dataset.expanded = String(show);
    if (show) folderNav.scrollTop = 0;
    byId('choose-mail-view').setAttribute('aria-expanded', String(show));
  }
  byId('choose-mail-view').onclick = () => showMobileFolders(folderNav.dataset.expanded !== 'true');
  const shortDate = new Intl.DateTimeFormat('da-DK', {day: 'numeric', month: 'short'});
  const dateTime = new Intl.DateTimeFormat('da-DK', {dateStyle: 'long', timeStyle: 'short'});
  const clock = new Intl.DateTimeFormat('da-DK', {timeStyle: 'short'});
  const count = new Intl.NumberFormat('da-DK');
  let session = null;
  const sessionChanges = typeof BroadcastChannel === 'function' ? new BroadcastChannel('veyro-mail' + mailboxRoot) : null;
  let folders = [], folder = null, messages = [], cursor = null, selected = null, reply = null;
  let listRequest, detailRequest, folderRequest, retryList, searchTimer, noticeTimer;
  let sending = false;
  let sendAttempt = null;
  let draftFiles = [];
  const maxDraftFiles = 30;
  const maxDraftFileBytes = 16 * 1024 * 1024;
  const mailNotifications = window.createMailNotifications?.({
    inboxFolder: () => folders.find(item => item.role === 'inbox')?.id,
    readInbox: (id, signal) => api('messages?' + new URLSearchParams({folder:id}), {signal}),
    verifyMailbox: verifyCurrentMailbox,
  });
  let catalog = {labels:[], hidden:[], pending:[]};
  let readerItem = null, senderFilter = '', availableLabels = [];
  let pendingLink = new URLSearchParams(location.hash.slice(1));

  class ApiError extends Error {
    constructor(message, status, loginRequired = false) {
      super(message);
      this.status = status;
      this.loginRequired = loginRequired;
    }
  }
  function message(error) {
    return error instanceof ApiError || (desktopLogin && error instanceof Error && Number.isInteger(error.status))
      ? error.message : 'Forbindelsen blev afbrudt. Kontrollér din forbindelse.';
  }
  const desktop = !external && window.createCompanyDesktop?.(mailboxRoot, desktopLogin,
    {ApiError, reconnect, readDraft, restoreDraft, isSending: () => sending});
  function api(path, options = {}) {
    if (desktop && path === 'session' && !options.signal)
      options = {...options, signal:AbortSignal.timeout(10000)};
    const request = () => fetchApi(path, options);
    return desktop ? desktop.request(path, options, request) : request();
  }
  async function fetchApi(path, options) {
    const {body, signal, idempotencyKey, method = 'GET'} = options;
    const anonymous = path === 'recovery/request';
    const current = anonymous ? null : session;
    const headers = {Accept: 'application/json'};
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && current) headers['X-CSRF-Token'] = current.csrfToken;
    // Send the site's Origin on writes even when the login page suppresses referrers.
    const response = await fetch(mailboxRoot + 'api/' + path, {method, headers, signal, mode: 'same-origin',
      referrerPolicy: method === 'POST' ? 'strict-origin' : undefined, redirect: 'error',
      credentials: anonymous ? 'omit' : 'same-origin', cache: 'no-store', body: body === undefined ? undefined : JSON.stringify(body)});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && path !== 'login' && !anonymous && current === session && !options.restored) {
        const renewed = desktopLogin ? await desktopLogin.restore() : null;
        if (renewed && current === session && (!current || renewed.email === current.email)) {
          if (current) current.csrfToken = renewed.csrfToken;
          if (path === 'session') return renewed;
          if (method === 'GET' || path === 'logout') return fetchApi(path, {...options, restored:true});
          throw new ApiError('Appen er forbundet igen. Prøv handlingen igen.', 409);
        }
        if (current && session === current) loggedOut('Din session er udløbet. Log ind igen.');
      }
      throw new ApiError(typeof data.error === 'string' ? data.error : 'Postkassen kunne ikke behandle anmodningen.',
        response.status, data.loginRequired === true);
    }
    return data;
  }
  function setError(id, value = '') {
    byId(id).textContent = value;
    byId(id).hidden = !value;
    if (value && byId('composer').open && byId('draft').contains(byId(id)))
      byId(id).scrollIntoView({block:'nearest'});
  }
  function dismissNotice() {
    clearTimeout(noticeTimer);
    byId('notice').hidden = true;
    byId('notice-text').replaceChildren();
    byId('show-sent').hidden = true;
  }
  byId('close-notice').onclick = dismissNotice;
  byId('show-sent').onclick = () => {
    const sent = folders.find(f => f.role === 'sent');
    dismissNotice();
    if (!sent) return notify('Mappen Sendt er ikke længere tilgængelig.');
    chooseFolder(sent);
    byId('folder-title').focus({preventScroll:true});
  };
  function notify(value, kind = '', showSent = false) {
    dismissNotice();
    byId('notice').dataset.kind = kind;
    byId('notice').hidden = false;
    if (kind === 'sent') byId('notice-text').append(icon('check'));
    byId('notice-text').append(value);
    byId('show-sent').hidden = !showSent || !folders.some(f => f.role === 'sent');
    if (kind !== 'warning') noticeTimer = setTimeout(dismissNotice, kind ? 12000 : 7000);
  }
  function resetDraft() {
    if (desktop) void desktop.saveDraft(true);
    missingAttachments = false;
    byId('draft').reset();
    toggleSchedule(false);
    reply = null; sendAttempt = null;
    byId('forward-files').hidden = true;
    draftFiles = [];
    renderDraftFiles();
    setError('attachment-error');
    setError('send-error');
  }
  function revealPassword(visible) {
    byId('password').type = visible ? 'text' : 'password';
    byId('show-password').setAttribute('aria-pressed', String(visible));
    byId('show-password').title = visible ? 'Skjul adgangskode' : 'Vis adgangskode';
  }
  byId('show-password').onclick = () => revealPassword(byId('password').type === 'password');
  function loggedOut(reason = '') {
    if (desktop) void desktop.end();
    mailNotifications?.stop();
    if (reason && session && hasDraft()) reason += ' Den usendte kladde i denne fane blev kasseret, da sessionen ophørte.';
    session = null;
    sidebarView = sidebarLabel = ''; extraExpanded = true; showMobileFolders(false);
    closeMenu(false);
    if (byId('label-dialog').open) byId('label-dialog').close();
    if (byId('snooze-dialog').open) byId('snooze-dialog').close();
    labelTarget = snoozeTarget = null;
    if (byId('label-manager').open) byId('label-manager').close();
    catalog = {labels:[], hidden:[], pending:[]};
    readerItem = null; senderFilter = ''; availableLabels = [];
    byId('account').open = false;
    if (recoveryDialog.open) recoveryDialog.close();
    recoveryForm.reset();
    if (byId('password-dialog').open) byId('password-dialog').close();
    byId('password-form').reset();
    document.body.classList.add('entry');
    folderRequest?.abort(); listRequest?.abort(); detailRequest?.abort();
    clearTimeout(searchTimer); dismissNotice();
    if (byId('composer').open) byId('composer').close();
    resetDraft();
    folders = []; folder = null; messages = []; cursor = null; selected = null;
    byId('paper').replaceChildren(); byId('messages').replaceChildren(); byId('folders').replaceChildren();
    drawFilters(); listState('');
    byId('mail-count').textContent = ''; byId('folder-title').textContent = 'Indbakke';
    byId('back-folder').textContent = 'Tilbage til mappen'; byId('older').hidden = true;
    byId('address').textContent = ''; byId('search').value = '';
    byId('account').hidden = byId('workspace').hidden = byId('connecting').hidden = true;
    byId('gate').hidden = byId('choose-provider').hidden = false;
    byId('external-login').hidden = !external;
    byId('login').hidden = external;
    byId('external-password').value = '';
    byId('external-remember').checked = false;
    byId('password').value = '';
    byId('remember-me').checked = !!desktopLogin;
    if (desktopLogin) byId('remember-hint').textContent = desktop
      ? 'Husk login, og gem seneste mails og en tekstkladde krypteret på computeren, indtil du logger ud.'
      : 'Husk denne computer, indtil du logger ud.';
    revealPassword(false);
    document.title = 'Log ind · Veyro Mail';
    setError(external ? 'external-error' : 'login-error', reason ||
      (external && new URLSearchParams(location.search).get('error') === 'oauth' ? 'Login hos udbyderen blev ikke fuldført. Vælg din udbyder, og prøv igen.' : ''));
    setError('login-status');
    refreshMailboxLinks();
    if (external) refreshProviderAvailability();
    if (matchMedia('(min-width: 46.01rem)').matches && document.activeElement === document.body) byId(external ? 'provider' : 'email').focus({preventScroll: true});
  }
  async function loggedIn(data, offline = false) {
    if (typeof data.email !== 'string' || !data.email.trim() || (!offline && (typeof data.csrfToken !== 'string' || !data.csrfToken)) || external !== (data.external === true)) throw new ApiError('Postkassen returnerede en ugyldig session.', 502);
    if (!external && location.hash === '#calendar-login') {
      location.replace(mailboxRoot + 'calendar');
      return;
    }
    const owner = session = {email: data.email, csrfToken: data.csrfToken, canManageLabels: !external && data.canManageLabels === true,
      canSendAttachments: data.capabilities?.sendAttachments === true};
    if (desktop) await desktop.sessionStart(data, offline);
    if (session !== owner) return;
    if (!offline) void mailNotifications?.start(session);
    updateAttachmentPicker();
    clearMailboxLinks();
    byId('external-password').value = '';
    byId('open-recovery-settings').hidden = offline || external || data.canManageRecovery === false;
    byId('open-administration').hidden = external || data.canManageOrganizations !== true;
    if (forgotDialog.open) forgotDialog.close();
    document.body.classList.remove('entry');
    byId('password').value = '';
    byId('address').textContent = data.email;
    byId('gate').hidden = true;
    byId('account').hidden = byId('workspace').hidden = false;
    clearReader();
    loadFolders();
    refreshLabelCatalog().catch(error => notify(message(error)));
  }
  async function reconnect() {
    const current = session;
    if (!current) return;
    try {
      const data = await api('session');
      if (session !== current) return;
      if (data.email !== current.email || typeof data.csrfToken !== 'string' || !data.csrfToken || data.external)
        return loggedOut('Postkassen er skiftet. Log ind igen.');
      current.csrfToken = data.csrfToken;
      current.canSendAttachments = data.capabilities?.sendAttachments === true;
      current.canManageLabels = data.canManageLabels === true;
      byId('open-recovery-settings').hidden = data.canManageRecovery === false;
      byId('open-administration').hidden = data.canManageOrganizations !== true;
      desktop.online();
      updateAttachmentPicker();
      await loadFolders(!!folder);
      if (session !== current) return;
      if (folder && !changing.size) await loadList(false, true);
      if (session === current) await refreshLabelCatalog();
    } catch (error) {
      if (session === current && error.status === 403) return loggedOut('Adgangen til postkassen blev afvist.');
      if (session === current) notify(message(error));
    }
  }
  async function connect() {
    byId('connect-again').hidden = true;
    byId('connection-status').textContent = 'Henter din postkasse …';
    try {
      await loggedIn(await api('session'));
      sessionChanges?.postMessage('changed');
    }
    catch (error) {
      if (error.status === 401) return loggedOut();
      if (desktop && error.status === 403) return loggedOut('Adgangen til postkassen blev afvist.');
      const local = desktop && await desktop.offlineProfile(error);
      if (local) return loggedIn(local, true);
      byId('connection-status').textContent = message(error);
      byId('connect-again').hidden = false;
      if (scopedSlot) {
        byId('choose-provider').hidden = false;
        refreshMailboxLinks();
      }
    }
  }
  byId('connect-again').onclick = connect;
  byId('login').onsubmit = async event => {
    event.preventDefault();
    const button = byId('login-submit');
    if (button.disabled) return;
    button.disabled = true; setError('login-error'); setError('login-status');
    try {
      const credentials = {email:byId('email').value.trim(), password:byId('password').value};
      const remember = byId('remember-me').checked;
      const result = desktopLogin ? await desktopLogin.login(credentials, remember)
        : await api('login', {method:'POST', body:{...credentials, rememberMe:remember}});
      await loggedIn(result);
      if (desktopLogin && remember && !result.deviceId) notify('Du er logget ind for denne session. Vedvarende login afventer en serveropdatering.');
      sessionChanges?.postMessage('changed');
    }
    catch (error) { setError('login-error', message(error)); }
    finally { button.disabled = false; }
  };
  const providerSelect = byId('provider');
  const externalEmail = byId('external-email'), externalPassword = byId('external-password');
  const oauthButton = byId('provider-oauth'), manualButton = byId('use-app-password');
  const providerHints = {
    google: 'Opret en appadgangskode til Veyro Mail på din Google-konto. Det kræver totrinsbekræftelse og en konto, der tillader appadgangskoder.',
    icloud: 'Brug en appspecifik adgangskode fra din Apple-konto.',
    yahoo: 'Brug en appadgangskode fra kontosikkerhed hos Yahoo.',
    fastmail: 'Brug en appadgangskode fra Fastmail med adgang til mail via IMAP og SMTP.',
    onecom: 'Brug den adgangskode, du logger ind med i one.com Webmail.',
    custom: 'Brug den adgangskode eller appadgangskode, din mailudbyder kræver til IMAP og SMTP.'
  };
  let googleManual = false, providerAvailability, providerRequest;
  async function refreshProviderAvailability() {
    providerRequest?.abort();
    const request = providerRequest = new AbortController();
    const timeout = setTimeout(() => request.abort(), 4500);
    providerAvailability = undefined;
    showProviderFields();
    try {
      const flags = await api('providers', {signal: request.signal});
      if (providerRequest === request && typeof flags.google === 'boolean' && typeof flags.microsoft === 'boolean')
        providerAvailability = flags;
    } catch { /* The individual login endpoint remains available for a direct attempt. */ }
    finally {
      clearTimeout(timeout);
      if (providerRequest === request) {
        providerRequest = null;
        showProviderFields();
      }
    }
  }
  function showProviderFields() {
    const provider = providerSelect.value;
    const oauth = provider === 'google' || provider === 'microsoft';
    const unavailable = oauth && providerAvailability?.[provider] === false;
    const manual = Boolean(provider) && (!oauth || (provider === 'google' && (googleManual || unavailable)));
    let status = '';
    if (unavailable) status = provider === 'google' ? 'Google-login er ikke tilgængeligt. Du kan forbinde Gmail med en appadgangskode.'
      : 'Microsoft-login afventer registrering hos Microsoft. Prøv igen senere.';
    else if (oauth && providerRequest && !manual) status = 'Kontrollerer login hos udbyderen …';
    setError('external-provider-status', status);
    byId('external-options').hidden = !provider;
    externalEmail.required = manual || (provider === 'microsoft' && !unavailable);
    byId('external-address-field').hidden = !externalEmail.required;
    byId('external-remember').closest('label').hidden = unavailable && !manual;
    externalPassword.required = manual;
    byId('external-servers').hidden = provider !== 'custom';
    byId('external-imap').required = byId('external-smtp').required = provider === 'custom';
    byId('app-password-fields').hidden = !manual;
    byId('google-password-help').hidden = provider !== 'google';
    byId('external-password-label').textContent = provider === 'onecom' ? 'Adgangskode til one.com Webmail' :
      provider === 'custom' ? 'Adgangskode eller appadgangskode' : 'Appadgangskode';
    byId('app-password-hint').textContent = providerHints[provider] || '';
    oauthButton.hidden = !oauth || manual || unavailable;
    oauthButton.disabled = Boolean(providerRequest);
    oauthButton.textContent = provider === 'microsoft' ? 'Log ind med Microsoft' : 'Log ind med Google';
    manualButton.hidden = provider !== 'google' || unavailable;
    manualButton.textContent = manual ? 'Brug Google-login' : 'Brug en appadgangskode';
    manualButton.setAttribute('aria-expanded', String(manual));
  }
  providerSelect.onchange = () => {
    googleManual = false;
    externalEmail.value = externalPassword.value = '';
    byId('external-imap').value = byId('external-smtp').value = ''; byId('external-port').value = '465';
    setError('external-error'); showProviderFields();
  };
  manualButton.onclick = () => {
    googleManual = !googleManual;
    externalPassword.value = '';
    setError('external-error'); showProviderFields();
    (googleManual ? externalEmail : oauthButton).focus();
  };
  if (external) {
    providerSelect.value = new URLSearchParams(location.search).get('provider') || '';
    showProviderFields();
  }
  async function submitExternal(useOAuth) {
    if (!external || session || providerSelect.disabled) return;
    const provider = providerSelect.value;
    if (!provider || (useOAuth && (oauthButton.hidden || oauthButton.disabled)) || (!useOAuth && byId('app-password-fields').hidden)) return;
    if (!byId('external-login').reportValidity()) return;
    const remember = byId('external-remember').checked, address = externalEmail.value.trim();
    const body = useOAuth ? {provider, remember} : {provider, address, password: externalPassword.value, remember};
    if (useOAuth && provider === 'microsoft') body.address = address;
    if (provider === 'custom') {
      const imap = byId('external-imap').value.trim(), smtp = byId('external-smtp').value.trim();
      // The server also verifies the resolved addresses immediately before each TLS connection.
      if ([imap, smtp].some(host => !host.includes('.') || /^\d+(?:\.\d+){3}$/.test(host) ||
        /[\s\/:@?#\\]/.test(host) || /(?:^|\.)(?:localhost|local)\.?$/i.test(host))) {
        setError('external-error', 'Indtast et offentligt servernavn, f.eks. imap.eksempel.dk og smtp.eksempel.dk.');
        return;
      }
      body.servers = {imap, smtp, smtpPort: Number(byId('external-port').value)};
    }
    const controls = Array.from(byId('external-login').elements);
    controls.forEach(control => { control.disabled = true; });
    setError('external-error');
    try {
      if (useOAuth) {
        const {url} = await api('oauth/start', {method: 'POST', body});
        const dest = new URL(url);
        const approved = provider === 'google'
          ? dest.origin === 'https://accounts.google.com' && dest.pathname === '/o/oauth2/v2/auth'
          : dest.origin === 'https://login.microsoftonline.com' && /^\/[a-zA-Z0-9.-]+\/oauth2\/v2\.0\/authorize$/.test(dest.pathname);
        if (!approved || dest.username || dest.password) throw new ApiError('Udbyderens loginadresse kunne ikke bekræftes.', 502);
        location.assign(dest.href);
      } else {
        await loggedIn(await api('login', {method: 'POST', body}));
        sessionChanges?.postMessage('changed');
      }
    } catch (error) {
      let reason = message(error);
      if (useOAuth && error.status === 503) reason = provider === 'google'
        ? 'Google-login er ikke tilgængeligt lige nu. Brug en appadgangskode, hvis din Google-konto tillader det, eller prøv igen senere.'
        : 'Microsoft-login er ikke tilgængeligt lige nu. Kontakt Veyros mailadministrator, eller prøv igen senere.';
      setError('external-error', reason);
    } finally { controls.forEach(control => { control.disabled = false; }); }
  }
  oauthButton.onclick = () => submitExternal(true);
  byId('external-login').onsubmit = event => {
    event.preventDefault();
    submitExternal(byId('app-password-fields').hidden);
  };
  byId('sign-out').onclick = async () => {
    if (hasDraft() && !confirm('Log ud og kassér din åbne kladde?')) return;
    const button = byId('sign-out');
    button.disabled = true;
    try {
      await api('logout', {method:'POST', body:{}});
      if (desktopLogin) await desktopLogin.forget();
      sessionChanges?.postMessage('changed'); loggedOut(); byId(external ? 'provider' : 'email').focus();
    }
    catch (error) { if (session) notify(message(error)); }
    finally { button.disabled = false; }
  };
  const account = byId('account');
  let slotRequest;
  const addDialog = byId('add-account-dialog');
  function openAccountChooser() {
    account.open = false;
    for (const link of addDialog.querySelectorAll('a[data-add-kind]')) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const slot = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      link.href = '/' + link.dataset.addKind + '/' + slot + '/' + (link.dataset.provider ? '?provider=' + link.dataset.provider : '');
    }
    addDialog.showModal();
  }
  byId('add-mailbox').onclick = byId('choose-provider').onclick = openAccountChooser;
  byId('cancel-add-account').onclick = () => addDialog.close();
  addDialog.onclose = () => byId(session ? 'account-toggle' : 'choose-provider').focus();
  async function verifyCurrentMailbox(owner, signal) {
    // An offline profile has no CSRF token. Revalidate it before comparing live sessions.
    if (desktop?.offline && session === owner) return desktop.sync();
    const data = await api('session', {signal});
    if (session === owner && (data.email !== owner.email || data.csrfToken !== owner.csrfToken ||
        external !== (data.external === true))) {
      loggedOut('Postkassen er ændret i en anden fane. Genindlæs siden for at åbne den aktuelle postkasse.');
    }
  }
  if (sessionChanges) sessionChanges.onmessage = event => {
    if (session && event.data === 'changed') verifyCurrentMailbox(session).catch(() => {});
  };
  function clearMailboxLinks() {
    slotRequest?.abort();
    byId('login-accounts').hidden = byId('retry-accounts').hidden = true;
    byId('account-slots').replaceChildren();
    byId('login-account-links').replaceChildren();
    setError('account-slots-status');
    setError('login-accounts-status');
  }
  async function refreshMailboxLinks() {
    clearMailboxLinks();
    const owner = session;
    const target = byId(owner ? 'account-slots' : 'login-account-links');
    const status = owner ? 'account-slots-status' : 'login-accounts-status';
    const request = slotRequest = new AbortController();
    const options = {signal: request.signal, credentials: 'same-origin', mode: 'same-origin',
      cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', headers: {Accept: 'application/json'}};
    if (owner) {
      const current = node('span', 'current-slot');
      current.setAttribute('aria-current', 'true');
      current.append(icon('check'), node('span', '', owner.email), node('small', 'slot-kind', external ? 'Ekstern' : 'Veyro'));
      target.append(current);
      setError(status, 'Henter postkasser …');
    }
    try {
      const response = await fetch('/api/browser-accounts', options);
      if (!response.ok) throw new Error();
      const {slots, externalSlots = []} = await response.json();
      if (!Array.isArray(slots) || !Array.isArray(externalSlots)) throw new Error();
      const roots = [];
      if (slots.includes('default')) roots.push('/');
      for (const [kind, ids] of [['u', slots], ['e', externalSlots]]) {
        for (const id of new Set(ids)) {
          if (typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)) roots.push('/' + kind + '/' + id + '/');
        }
      }
      const savedRoots = desktopLogin ? await desktopLogin.roots() : [];
      const others = [...new Set([...roots, ...savedRoots])].filter(root => root !== mailboxRoot);
      let unavailable = false;
      if (owner && roots.includes(mailboxRoot)) {
        try { await verifyCurrentMailbox(owner, request.signal); }
        catch { unavailable = true; }
        if (request.signal.aborted || session !== owner) return;
      }
      for (let start = 0; start < others.length; start += 4) {
        const verified = await Promise.all(others.slice(start, start + 4).map(async root => {
          try {
            const result = await fetch(root + 'api/session', options);
            let data;
            if (result.status === 401) {
              if (!savedRoots.includes(root) || request.signal.aborted) return;
              data = await window.createDesktopMailLogin(root)?.restore();
              if (!data) return;
            } else {
              if (!result.ok) throw new Error();
              data = await result.json();
            }
            if (typeof data.email !== 'string' || !data.email.trim() || root.startsWith('/e/') !== (data.external === true))
              throw new Error();
            return {root, email: data.email};
          } catch { unavailable = true; }
        }));
        if (request.signal.aborted || session !== owner) return;
        for (const identity of verified) {
          if (!identity) continue;
          const link = node('a', 'switch-mailbox', identity.email);
          link.href = identity.root + (!identity.root.startsWith('/e/') && location.hash === '#calendar-login' ? '#calendar-login' : '');
          const kind = identity.root.startsWith('/e/') ? 'Ekstern' : 'Veyro';
          link.setAttribute('aria-label', identity.email);
          link.setAttribute('aria-description', kind === 'Ekstern' ? 'Ekstern postkasse' : 'Veyro-postkasse');
          link.append(node('small', 'slot-kind', kind));
          target.append(link);
        }
        if (!owner && target.childElementCount) byId('login-accounts').hidden = false;
      }
      if (request.signal.aborted) return;
      setError(status, unavailable ? 'En postkasse kunne ikke hentes.' : '');
      if (unavailable && !owner) byId('login-accounts').hidden = byId('retry-accounts').hidden = false;
    } catch {
      if (request.signal.aborted) return;
      if (owner) setError(status, 'Andre postkasser kunne ikke hentes. Åbn menuen igen for at prøve igen.');
      else if (scopedSlot) {
        setError(status, 'Andre postkasser kunne ikke hentes.');
        byId('login-accounts').hidden = byId('retry-accounts').hidden = false;
      }
    }
  }
  byId('retry-accounts').onclick = refreshMailboxLinks;
  account.ontoggle = () => {
    if (account.open && session) refreshMailboxLinks();
    else if (session) clearMailboxLinks();
  };
  function guardAccountNavigation(event) {
    const link = event.target.closest('a.switch-mailbox, a[data-add-kind]');
    if (!link || event.defaultPrevented) return;
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!sending && desktop?.draftSaved) return;
    if (sending || (hasDraft() && !confirm('Skift postkasse og kassér kladden i denne fane?'))) {
      event.preventDefault();
      return;
    }
    // Consent above covers this navigation, including the native beforeunload guard.
    if (hasDraft()) resetDraft();
  }
  account.addEventListener('click', guardAccountNavigation);
  addDialog.addEventListener('click', guardAccountNavigation);
  const passwordDialog = byId('password-dialog');
  const passwordForm = byId('password-form');
  const forgotDialog = byId('forgot-dialog');
  const forgotForm = byId('forgot-form');
  const recoveryDialog = byId('recovery-dialog');
  const recoveryForm = byId('recovery-form');
  const recoveryEmail = byId('recovery-email');
  const recoveryCode = byId('recovery-code');
  let forgotRequest, enrollmentRequest;
  document.addEventListener('click', event => {
    if (account.open && !account.contains(event.target)) account.open = false;
  });
  account.onkeydown = event => {
    if (account.open && event.key === 'Escape') {
      account.open = false; byId('account-toggle').focus();
    }
  };
  account.onfocusout = event => {
    if (event.relatedTarget && !account.contains(event.relatedTarget)) account.open = false;
  };
  byId('forgot-password').onclick = () => {
    forgotForm.reset(); setError('forgot-error');
    forgotForm.hidden = false;
    byId('forgot-result').hidden = true;
    byId('forgot-hint').hidden = false;
    byId('forgot-email').value = byId('email').value.trim();
    forgotDialog.showModal(); byId('forgot-email').focus();
  };
  byId('cancel-forgot').onclick = byId('back-to-login').onclick = () => forgotDialog.close();
  forgotDialog.onclose = () => {
    forgotRequest?.abort(); forgotRequest = null;
    forgotForm.reset(); byId('send-reset').disabled = false;
    if (!session) byId('forgot-password').focus();
  };
  forgotForm.onsubmit = async event => {
    event.preventDefault();
    if (forgotRequest) return;
    const request = forgotRequest = new AbortController();
    byId('send-reset').disabled = true; setError('forgot-error');
    try {
      await api('recovery/request', {method: 'POST', signal: request.signal, body: {email: byId('forgot-email').value.trim()}});
      if (!forgotDialog.open || request.signal.aborted) return;
      forgotForm.hidden = byId('forgot-hint').hidden = true;
      byId('forgot-result').hidden = false; byId('back-to-login').focus();
    } catch (error) {
      if (forgotDialog.open && !request.signal.aborted) setError('forgot-error', message(error));
    } finally {
      if (forgotRequest === request) { forgotRequest = null; byId('send-reset').disabled = false; }
    }
  };
  function enrollmentStep(verify) {
    byId('recovery-verification').hidden = !verify;
    recoveryEmail.readOnly = verify;
    recoveryCode.required = verify;
    recoveryCode.disabled = !verify;
    recoveryCode.value = '';
    byId('recovery-instruction').textContent = verify ? 'Vi har sendt en kode til ' + recoveryEmail.value + '. Den er gyldig i 10 minutter.' : '';
    byId('save-recovery').textContent = verify ? 'Bekræft adresse' : 'Send kode';
  }
  byId('open-recovery-settings').onclick = () => {
    account.open = false; recoveryForm.reset();
    byId('recovery-account').value = session.email;
    enrollmentStep(false); setError('recovery-error');
    recoveryDialog.showModal(); recoveryEmail.focus();
  };
  byId('restart-enrollment').onclick = () => {
    if (!enrollmentRequest) { enrollmentStep(false); setError('recovery-error'); recoveryEmail.focus(); }
  };
  byId('cancel-recovery').onclick = () => recoveryDialog.close();
  recoveryDialog.onclose = () => {
    enrollmentRequest?.abort(); enrollmentRequest = null;
    recoveryForm.reset(); enrollmentStep(false);
    byId('save-recovery').disabled = false;
    if (session) byId('account-toggle').focus();
  };
  recoveryForm.onsubmit = async event => {
    event.preventDefault();
    const current = session;
    if (!current || enrollmentRequest) return;
    const request = enrollmentRequest = new AbortController();
    const verifying = !byId('recovery-verification').hidden;
    const body = {email: recoveryEmail.value.trim(), currentPassword: byId('recovery-password').value};
    if (verifying) body.code = recoveryCode.value.trim();
    recoveryEmail.readOnly = true;
    byId('save-recovery').disabled = true; setError('recovery-error');
    try {
      await api('recovery/enroll/' + (verifying ? 'confirm' : 'start'), {method: 'POST', body, signal: request.signal});
      if (request.signal.aborted || session !== current || !recoveryDialog.open) return;
      if (verifying) {
        recoveryDialog.close();
        notify('Gendannelsesmailen er bekræftet og gemt.');
      } else {
        enrollmentStep(true); recoveryCode.focus();
      }
    } catch (error) {
      if (!request.signal.aborted && session === current && recoveryDialog.open) setError('recovery-error', message(error));
    } finally {
      if (enrollmentRequest === request) {
        enrollmentRequest = null;
        recoveryEmail.readOnly = !byId('recovery-verification').hidden;
        byId('save-recovery').disabled = false;
      }
    }
  };
  byId('open-password').onclick = () => {
    account.open = false;
    passwordForm.reset(); setError('change-error');
    byId('password-account').value = session.email;
    byId('password-draft-note').hidden = !hasDraft();
    byId('repeat-password').removeAttribute('aria-invalid');
    passwordDialog.showModal(); byId('current-password').focus();
  };
  byId('cancel-password').onclick = () => passwordDialog.close();
  passwordDialog.oncancel = event => { if (byId('save-password').disabled) event.preventDefault(); };
  passwordDialog.onclose = () => {
    passwordForm.reset(); setError('change-error');
    if (session) byId('account-toggle').focus();
  };
  passwordForm.oninput = () => {
    byId('repeat-password').removeAttribute('aria-invalid');
    setError('change-error');
  };
  function returnToPasswordLogin(current, statusText) {
    if (session && session !== current) return;
    sessionChanges?.postMessage('changed');
    loggedOut();
    byId('email').value = current.email;
    setError('login-status', statusText);
    byId('password').focus();
  }
  passwordForm.onsubmit = async event => {
    event.preventDefault();
    const current = session;
    const repeat = byId('repeat-password');
    if (!current || byId('save-password').disabled) return;
    if (byId('new-password').value !== repeat.value) {
      setError('change-error', 'De nye adgangskoder er forskellige. Skriv den samme adgangskode i begge felter.');
      repeat.setAttribute('aria-invalid', 'true'); repeat.focus(); return;
    }
    if (hasDraft() && !confirm('Skift adgangskoden, og kassér din usendte kladde?')) return;
    const controls = Array.from(passwordForm.elements);
    controls.forEach(el => { el.disabled = true; });
    setError('change-error');
    try {
      const result = await api('password', {method: 'POST', body: {
        currentPassword: byId('current-password').value,
        newPassword: byId('new-password').value,
      }});
      if (!result.ok) throw new ApiError('Adgangskodeskiftet kunne ikke bekræftes.', 502);
      returnToPasswordLogin(current, 'Din adgangskode er ændret. Log ind med din nye adgangskode.');
    } catch (error) {
      if (error.status === 503 && error.loginRequired) {
        returnToPasswordLogin(current, error.message);
      } else if (session === current) {
        setError('change-error', error instanceof ApiError ? message(error) :
          'Forbindelsen blev afbrudt. Hvis du allerede er blevet logget ud, kan du prøve at logge ind med din nye adgangskode.');
      }
    } finally { controls.forEach(el => { el.disabled = false; }); }
  };
  function nameOf(f) { return Object.hasOwn(folderNames, f.role) ? folderNames[f.role] : f.name; }
  function selectedCompanyLabel() { return sidebarView === 'labels' ? sidebarLabel : ''; }
  function sourceOf(item) { return item?.folder ? folders.find(f => f.id === item.folder) : folder; }
  function mailKey(item) { return JSON.stringify([item.folder || folder?.id, item.id]); }
  function selectCompanyLabel(label) {
    const inbox = folders.find(f => f.role === 'inbox');
    if (inbox) chooseFolder(inbox, 'labels', label);
  }
  function folderButton(id, title, glyph, current, click, unread) {
    const button = node('button', 'folder');
    button.type = 'button'; button.dataset.id = id; button.title = title;
    button.setAttribute('aria-current', String(current));
    button.setAttribute('aria-label', title + (unread ? ', ' + count.format(unread) + ' ulæste' : ''));
    button.append(icon(glyph), node('span', 'folder-label', title));
    if (unread > 0) button.append(node('span', 'folder-count', count.format(unread)));
    button.onclick = click;
    return button;
  }
  function drawFolders() {
    const nav = byId('folders');
    const focused = nav.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    const inbox = folders.find(f => f.role === 'inbox');
    const physical = f => folderButton(f.id, nameOf(f), f.role,
      !sidebarView && folder?.id === f.id, () => chooseFolder(f), f.unread);
    const used = new Set();
    const fragment = document.createDocumentFragment();
    function addView(id, parent) {
      if (Object.hasOwn(companyViews, id)) {
        if (external || !inbox) return;
        const [name, glyph] = companyViews[id];
        parent.append(folderButton('view:' + id, name, glyph, sidebarView === id, () => chooseFolder(inbox, id)));
      } else {
        const mailbox = folders.find(f => f.role === id);
        if (mailbox) { used.add(mailbox.id); parent.append(physical(mailbox)); }
      }
    }
    primaryNav.forEach(id => addView(id, fragment));
    const extra = node('div', 'folder-extra'); extra.id = 'company-more-views';
    extraNav.forEach(id => addView(id, extra));
    folders.filter(f => !used.has(f.id)).forEach(f => extra.append(physical(f)));
    if (extra.childElementCount) {
      const more = folderButton('more', extraExpanded ? 'Vis færre' : 'Vis flere', 'down', false, () => {
        extraExpanded = !extraExpanded; drawFolders();
      });
      more.removeAttribute('aria-current'); more.classList.add('folder-disclosure');
      more.setAttribute('aria-expanded', String(extraExpanded)); more.setAttribute('aria-controls', extra.id);
      extra.hidden = !extraExpanded;
      fragment.append(more, extra);
    }
    nav.replaceChildren(fragment);
    if (focused) Array.from(nav.querySelectorAll('button')).find(b => b.dataset.id === focused)?.focus({preventScroll:true});
    drawCompanyLabels();
  }
  function listState(text, retry = null) {
    byId('list-state').textContent = text;
    byId('retry-list').hidden = !retry;
    retryList = retry;
  }
  byId('retry-list').onclick = () => retryList?.();
  async function loadFolders(countsOnly = false) {
    folderRequest?.abort();
    const request = folderRequest = new AbortController();
    if (!countsOnly) listState('Henter mapper …');
    try {
      const result = await api('folders', {signal: request.signal});
      if (request.signal.aborted) return;
      const rank = f => Object.hasOwn(folderNames, f.role) ? Object.keys(folderNames).indexOf(f.role) : 99;
      const updated = (result.folders || []).sort((a, b) => rank(a) - rank(b));
      if (countsOnly && JSON.stringify(folders) === JSON.stringify(updated)) return;
      folders = updated;
      const linkedFolder = pendingLink.get('folder'), linkedMessage = pendingLink.get('mail');
      if (linkedFolder && linkedMessage) {
        const linkedOwner = pendingLink.get('account');
        pendingLink = new URLSearchParams();
        const target = linkedOwner === session.email && folders.find(f => f.id === linkedFolder);
        if (target) {
          chooseFolder(target);
          openMail(linkedMessage, target);
          return;
        }
        notify('Mailen i linket tilhører en anden eller utilgængelig postkasse.');
      }
      const current = folders.find(f => f.id === folder?.id);
      if (current) {
        folder = current; drawFolders();
        if (!countsOnly) return loadList();
        return;
      }
      const first = folders.find(f => f.role === 'inbox') || folders[0];
      if (!first) { drawFolders(); return listState('Postkassen har ingen mapper.', loadFolders); }
      chooseFolder(first);
    } catch (error) {
      if (!request.signal.aborted && !countsOnly) listState(message(error), loadFolders);
    } finally { if (folderRequest === request) folderRequest = null; }
  }
  function chooseFolder(f, view = '', label = '') {
    clearTimeout(searchTimer);
    byId('list-scroll').closest('.mailbox').scrollTop = 0;
    sidebarView = view; sidebarLabel = label;
    showMobileFolders(false);
    senderFilter = ''; availableLabels = [];
    folder = f; byId('search').value = ''; byId('folder-view').value = '';
    if (Object.hasOwn(categories,view) || view === 'snoozed') byId('folder-view').value = view;
    byId('label-filter').replaceChildren(); drawFilters(label);
    const title = view === 'labels' ? companyLabelName(label) : companyViews[view]?.[0] || nameOf(f);
    byId('folder-title').textContent = title;
    byId('back-folder').textContent = 'Tilbage til ' + title;
    document.title = title + ' · Veyro Mail';
    drawFolders();
    loadList();
  }
  function dateValue(value, full) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) return '';
    if (full) return dateTime.format(date);
    return (date.toDateString() === new Date().toDateString() ? clock : shortDate).format(date);
  }
  function person(header) {
    const text = String(header || '').trim();
    const match = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(text);
    return match ? {name: match[1].replace(/^"|"$/g, '') || match[2], address: match[2]} : {name: text, address: text};
  }
  const categories = {primary: 'Primær', purchases: 'Køb', forums: 'Fora', updates: 'Opdateringer', social: 'Sociale medier', promotions: 'Promoveringer'};
  function drawFilters(label = '') {
    const select = byId('label-filter');
    const values = visibleLabels(label ? [label] : []);
    select.replaceChildren(new Option('Alle etiketter', ''), ...values.map(value => new Option(value, value)));
    select.value = label;
    byId('label-filter-wrap').hidden = !values.length;
    const inbox = folder?.role === 'inbox';
    byId('folder-view').parentElement.hidden = !!sidebarView;
    if (sidebarView === 'labels') byId('label-filter-wrap').hidden = true;
    drawCompanyLabels();
    byId('category-filters').disabled = byId('category-filters').hidden = !inbox;
    byId('snoozed-option').disabled = byId('snoozed-option').hidden = !inbox;
    const chip = byId('sender-filter');
    chip.hidden = !senderFilter;
    chip.textContent = 'Fra ' + senderFilter + ' ×';
    chip.setAttribute('aria-label', 'Fjern afsenderfilter for ' + senderFilter);
  }
  byId('label-filter').onchange = byId('folder-view').onchange = () => loadList();
  byId('sender-filter').onclick = () => {
    senderFilter = ''; drawFilters(byId('label-filter').value); loadList();
    byId('search').focus();
  };
  function labelChips(labels) {
    const group = node('span', 'mail-labels');
    for (const value of labels) group.append(node('span', 'mail-label', value));
    return group;
  }
  function messageRow(item) {
    const li = node('li');
    li.dataset.mail = item.id; li.dataset.key = mailKey(item);
    const b = node('button', 'message-row' + (item.unread ? ' unread' : ''));
    b.type = 'button'; b.dataset.id = item.id; b.dataset.key = mailKey(item); b.dataset.folder = item.folder;
    b.setAttribute('aria-pressed', String(mailKey(item) === selected));
    b.setAttribute('aria-controls', 'paper');
    const sent = ['sent', 'drafts'].includes(sourceOf(item)?.role);
    const author = person(sent ? item.to : item.from).name;
    b.append(node('span', 'row-sender', (sent ? 'Til ' : '') + (author || 'Ukendt')));
    const stamp = node('span', 'row-time');
    for (const [visible, glyph, description] of [[item.starred, 'starred', 'Stjernemarkeret'], [item.important, 'important', 'Vigtig'], [item.hasAttachments, 'clip', 'Vedhæftede filer']]) {
      if (!visible) continue;
      const mark = icon(glyph);
      mark.removeAttribute('aria-hidden'); mark.setAttribute('role', 'img'); mark.setAttribute('aria-label', description);
      mark.title = description; stamp.append(mark);
    }
    stamp.append(node('time', '', dateValue(item.date)));
    b.append(stamp, node('strong', 'row-title', item.subject || '(Intet emne)'));
    if (item.snippet) b.append(node('span', 'row-snippet', item.snippet));
    if (item.labels?.length) b.append(labelChips(item.labels));
    if (item.unread) b.append(node('span', 'visually-hidden', 'Ulæst'));
    li.append(b, menuTrigger(item));
    return li;
  }
  function clearReader() {
    detailRequest?.abort();
    closeMenu(false); readerItem = null;
    selected = null; byId('workspace').dataset.reader = 'false';
    const empty = node('div', 'reader-empty');
    const mark = node('img'); mark.src = '/favicon.svg'; mark.alt = '';
    empty.append(mark, node('h2', '', 'Vælg en mail'));
    byId('paper').replaceChildren(empty);
    byId('reader').scrollTop = 0;
  }
  // Keep the same buttons for unchanged messages, including the keyboard user's active row.
  function reconcileRows(items) {
    const list = byId('messages');
    const previous = new Map(messages.map(item => [mailKey(item), item]));
    const rows = new Map(Array.from(list.children, row => [row.dataset.key, row]));
    const active = document.activeElement;
    const activeKey = active.closest('#messages li')?.dataset.key;
    const focusSelector = active.matches('.more-actions') ? '.more-actions' : '.message-row';
    let position = list.firstElementChild;
    for (const item of items) {
      const key = mailKey(item);
      let row = rows.get(key);
      if (!row) row = messageRow(item);
      else if (JSON.stringify(previous.get(key)) !== JSON.stringify(item)) {
        const updated = messageRow(item);
        if (position === row) position = updated;
        row.replaceWith(updated);
        row = updated;
      }
      rows.delete(key);
      if (row !== position) list.insertBefore(row, position);
      position = row.nextElementSibling;
    }
    for (const row of rows.values()) row.remove();
    if (activeKey && document.activeElement !== active)
      (rowFor(activeKey)?.closest('li').querySelector(focusSelector) || byId('folder-title')).focus({preventScroll:true});
  }
  async function loadList(more = false, quietly = false, rebuildCursor = false) {
    if (!folder || (more && !cursor)) return;
    listRequest?.abort();
    const request = listRequest = new AbortController();
    const special = sidebarView === 'scheduled' || sidebarView === 'subscriptions';
    byId('search').closest('label').hidden = special;
    byId('folder-view').closest('.list-filters').hidden = special || external;
    if (special) {
      clearReader(); messages = []; cursor = null; listExtended = false;
      byId('mail-count').textContent = ''; byId('older').hidden = true;
      byId('messages').replaceChildren(); listState('');
      try {
        await window.VeyroMailOrganizer.render(sidebarView, {api, list:byId('messages'), notice:notify, signal:request.signal});
      } catch (error) {
        if (!request.signal.aborted) {
          byId('messages').replaceChildren();
          listState(message(error), () => loadList());
        }
      } finally { if (listRequest === request) listRequest = null; }
      return;
    }
    const params = new URLSearchParams({folder: folder.id});
    const query = byId('search').value.trim();
    if (query) params.set('q', query);
    if (senderFilter) params.set('sender', senderFilter);
    const label = selectedCompanyLabel() || byId('label-filter').value;
    if (label) params.set('label', label);
    const view = sidebarView || byId('folder-view').value;
    if (view) params.set(Object.hasOwn(categories, view) ? 'category' : 'view', view);
    if (more && !rebuildCursor) params.set('cursor', cursor);
    else if (!more && !quietly) {
      listExtended = false; retainedKeys.clear();
      clearReader(); cursor = null; messages = [];
      byId('messages').replaceChildren(); byId('mail-count').textContent = ''; byId('list-scroll').scrollTop = 0;
    }
    if (!quietly) {
      byId('older').hidden = true;
      listState(more ? 'Henter ældre mails …' : 'Henter mails …');
    }
    try {
      const items = more && !rebuildCursor ? messages.filter(item => !retainedKeys.has(mailKey(item))) : [];
      const seen = new Set(items.map(mailKey));
      let result, pagesFetched = 0;
      // A head refresh can leave older pages on screen. Resume from its fresh
      // server cursor and traverse those pages on demand before extending the list.
      do {
        result = await api('messages?' + params, {signal: request.signal});
        if (request.signal.aborted) return;
        if (folder.role === 'inbox' && params.size === 1) void mailNotifications?.poll(result);
        for (const item of result.messages || []) {
          if (['all','important','starred','labels'].includes(view) && (!item.folder || !sourceOf(item)))
            throw new ApiError('Mailens oprindelige mappe mangler. Opdater visningen.', 409);
          item.folder ||= folder.id;
          const key = mailKey(item);
          if (!seen.has(key)) { seen.add(key); items.push(item); }
        }
        pagesFetched++;
        if (result.nextCursor) params.set('cursor', result.nextCursor);
      } while (more && result.nextCursor && items.length <= messages.length && pagesFetched < 4);
      availableLabels = result.availableLabels || [];
      drawFilters(label);
      let nextCursor = result.nextCursor || null;
      const remaining = new Set();
      if ((quietly || more) && result.nextCursor && (listExtended || byId('messages').contains(document.activeElement))) {
        // Rows after the last overlap may have shifted to the next page. Keep
        // them visible while using the new cursor for future requests.
        let end = messages.length;
        while (end && !seen.has(mailKey(messages[end - 1]))) end--;
        // An overlap with the previously loaded range joins the two pages.
        // Its older cursor remains valid across new arrivals, even after a shift.
        const joined = quietly && end > 0 && end < messages.length && !retainedKeys.has(mailKey(messages[end - 1]));
        if (joined) nextCursor = cursor;
        for (const item of messages.slice(end)) {
          const key = mailKey(item);
          if (!joined || retainedKeys.has(key)) remaining.add(key);
          items.push(item);
        }
      }
      retainedKeys = remaining;
      if (more || retainedKeys.size) listExtended = true;
      reconcileRows(items);
      messages = items;
      cursor = nextCursor;
      byId('mail-count').textContent = count.format(messages.length) + (cursor ? '+' : '') + (messages.length === 1 && !cursor ? ' mail' : ' mails');
      listState(messages.length ? '' : query || senderFilter || label || view ? 'Ingen mails matcher dit filter.' : 'Mappen er tom.');
      byId('older').hidden = !cursor;
    } catch (error) {
      if (request.signal.aborted) return;
      if (more && !rebuildCursor && error.status === 409) return loadList(true, false, true);
      listState(quietly ? 'Mailoversigten kunne ikke opdateres. ' + message(error)
        : message(error), () => loadList(more, quietly));
    } finally { if (listRequest === request) listRequest = null; }
  }
  document.addEventListener('veyro:schedule-changed', () => { if (sidebarView === 'scheduled') loadList(); });
  byId('older').onclick = () => loadList(true);
  byId('refresh').onclick = () => loadFolders();
  byId('search').oninput = () => {
    clearTimeout(searchTimer);
    listRequest?.abort();
    byId('older').hidden = true;
    searchTimer = setTimeout(() => loadList(), 240);
  };
  byId('messages').onclick = event => {
    const row = event.target.closest('button[data-id]');
    if (row && (row.dataset.key !== selected || (!detailRequest && !readerItem))) openMail(row.dataset.id, folders.find(f => f.id === row.dataset.folder));
  };
  function rowFor(key) {
    return Array.from(byId('messages').querySelectorAll('.message-row')).find(row => row.dataset.key === key);
  }
  const menu = byId('mail-menu');
  let menuTarget = null, menuAnchor = null, menuPoint = null, submenu = false;
  let labelTarget, snoozeTarget, listExtended = false;
  let retainedKeys = new Set();
  function menuTrigger(item) {
    const button = node('button', 'icon-button more-actions');
    button.type = 'button';
    button.title = 'Flere handlinger';
    button.setAttribute('aria-label', 'Flere handlinger for ' + (item.subject || 'mail uden emne'));
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-controls', 'mail-menu');
    button.setAttribute('aria-expanded', 'false');
    button.append(icon('more'));
    button.onclick = () => openMenu(item, button);
    return button;
  }
  function closeMenu(restore = true) {
    if (menu.hidden) return;
    const original = menuAnchor;
    menu.hidden = true; menu.replaceChildren();
    original?.setAttribute('aria-expanded', 'false');
    menuTarget = menuAnchor = menuPoint = null;
    if (restore && original?.isConnected) original.focus({preventScroll: true});
  }
  function positionMenu() {
    if (menu.hidden || matchMedia('(max-width: 46rem)').matches) return;
    const rect = menuAnchor.getBoundingClientRect();
    const x = menuPoint?.x ?? rect.right - menu.offsetWidth;
    const y = menuPoint?.y ?? rect.bottom + 4;
    menu.style.left = Math.max(6, Math.min(x, document.documentElement.clientWidth - menu.offsetWidth - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - menu.offsetHeight - 6)) + 'px';
  }
  function openMenu(item, button, point = null) {
    closeMenu(false);
    const source = sourceOf(item);
    if (!session) return;
    if (!source) return notify('Mailens mappe er ikke længere tilgængelig. Opdater postkassen.');
    menuTarget = {item, source, owner: session};
    menuAnchor = button; menuPoint = point;
    button.setAttribute('aria-expanded', 'true');
    menu.hidden = false; mainMenu();
  }
  function option(title, glyph, action, more = false) {
    const button = node('button', 'menu-option');
    button.type = 'button'; button.tabIndex = -1; button.setAttribute('role', 'menuitem');
    button.append(icon(glyph), node('span', '', title));
    if (more) {
      button.dataset.submenu = 'true';
      button.setAttribute('aria-haspopup', 'menu');
      button.append(icon('next'));
    }
    button.onclick = () => {
      const target = menuTarget;
      if (!more) closeMenu();
      try {
        Promise.resolve(action(target)).catch(error => { if (session === target.owner) notify(message(error)); });
      } catch (error) { if (session === target.owner) notify(message(error)); }
    };
    menu.append(button);
  }
  function section() {
    const line = node('hr'); line.setAttribute('role', 'separator'); menu.append(line);
  }
  function choices(title, fill) {
    submenu = true; menu.replaceChildren();
    option('Tilbage', 'back', mainMenu, true);
    menu.append(node('span', 'menu-heading', title));
    fill(); finishMenu();
  }
  function finishMenu() {
    menu.scrollTop = 0; positionMenu();
    menu.querySelector('button')?.focus({preventScroll: true});
  }
  function moveOption(source) {
    if (source.canMove !== false && folders.some(f => f.id !== source.id)) option('Flyt til mappe', 'other', () => choices('Flyt til mappe', () => {
      for (const dest of folders.filter(f => f.id !== source.id))
        option(nameOf(dest), dest.role, target => changeMail(target, {action: 'move', target: dest.id}, 'Flyttet til ' + nameOf(dest) + '.'));
    }), true);
  }
  function messageWindowOption(item, source) {
    option('Åbn i et nyt vindue', 'external', () => {
      const url = new URL(mailboxRoot, location.origin);
      url.hash = new URLSearchParams({account: session.email, folder: source.id, mail: item.id}).toString();
      window.open(url.href, '_blank', 'noopener,noreferrer');
    });
  }
  function mainMenu() {
    submenu = false; menu.replaceChildren();
    const {item, source} = menuTarget;
    if (source.role === 'drafts') option('Rediger som ny mail', 'write', target => composeAction(target, 'copy'));
    option('Svar', 'reply', target => composeAction(target, 'reply'));
    option('Svar alle', 'replyAll', target => composeAction(target, 'replyAll'));
    option('Videresend', 'forward', target => composeAction(target, 'forward'));
    option('Videresend som vedhæftet fil', 'clip', target => composeAction(target, 'attachment'));
    section();
    if (source.gmailArchive || (source.canMove !== false && source.role !== 'archive' && folders.some(f => f.role === 'archive')))
      option('Arkivér', 'archive', target => changeMail(target, {action: 'archive'}, 'Mailen er arkiveret.'));
    if (source.canMove !== false && source.role !== 'trash' && folders.some(f => f.role === 'trash'))
      option('Slet', 'trash', target => changeMail(target, {action: 'trash'}, 'Mailen er flyttet til papirkurven.'));
    option(item.unread ? 'Markér som læst' : 'Markér som ulæst', 'mail', target => changeMail(target,
      {action: item.unread ? 'read' : 'unread'}, item.unread ? 'Markeret som læst.' : 'Markeret som ulæst.'));
    option(item.starred ? 'Fjern stjerne' : 'Stjernemarkér', 'starred', target => changeMail(target,
      {action:item.starred ? 'unstar' : 'star'}, item.starred ? 'Stjernen er fjernet.' : 'Mailen er stjernemarkeret.'));
    if (external) {
      moveOption(source);
      messageWindowOption(item, source);
      finishMenu();
      return;
    }
    option(item.important ? 'Fjern vigtigmarkering' : 'Markér som vigtig', 'important', target => changeMail(target,
      {action:item.important ? 'unimportant' : 'important'}, item.important ? 'Vigtigmarkeringen er fjernet.' : 'Mailen er markeret som vigtig.'));
    if (source.role === 'inbox') {
      if (byId('folder-view').value === 'snoozed' || item.snoozedUntil) option('Flyt tilbage til indbakken nu', 'inbox',
        target => updateMessage(target, 'snooze', {until: null}, 'Mailen er tilbage i indbakken.'));
      else option('Udsæt', 'clock', openSnooze);
    }
    option(item.task ? 'Fjern fra huskeliste' : 'Føj til huskeliste', 'check', target => changeMail(target,
      {action: item.task ? 'untask' : 'task'}, item.task ? 'Fjernet fra huskelisten.' : 'Føjet til huskelisten.'));
    section();
    moveOption(source);
    if (source.role === 'inbox') option('Flyt til fane', 'inbox', () => choices('Flyt til fane', () => {
      for (const [category, name] of Object.entries(categories))
        option(name, (item.category || 'primary') === category ? 'check' : 'inbox', target => changeMail(target, {action: 'category', category}, 'Flyttet til ' + name + '.'));
    }), true);
    option('Etiketter', 'tag', () => choices('Etiketter', () => {
      option('Ny etiket', 'plus', openLabel);
      for (const label of visibleLabels(item.labels || [])) {
        const present = item.labels?.includes(label);
        option((present ? 'Fjern ' : 'Tilføj ') + label, present ? 'check' : 'tag', target => changeMail(target,
          {action: present ? 'unlabel' : 'label', label}, present ? 'Etiketten er fjernet.' : 'Etiketten er tilføjet.'));
      }
    }), true);
    if (source.role === 'inbox' || item.muted)
      option(item.muted ? 'Vis mail i indbakken igen' : 'Skjul mail i indbakken', 'mail', target => changeMail(target,
        {action: item.muted ? 'unmute' : 'mute'}, item.muted ? 'Mailen vises igen.' : 'Mailen er skjult i indbakken.'));
    section();
    const sender = item.senderAddress || person(item.from).address;
    if (sender) option('Find mails fra ' + sender, 'search', () => {
      senderFilter = sender; byId('search').value = ''; byId('folder-view').value = '';
      drawFilters(); loadList(); byId('search').focus();
    });
    messageWindowOption(item, source);
    finishMenu();
  }
  menu.onkeydown = event => {
    const items = [...menu.querySelectorAll('button')], pos = items.indexOf(document.activeElement);
    if (event.key === 'Escape' || event.key === 'ArrowLeft') {
      event.preventDefault(); if (submenu) mainMenu(); else closeMenu();
    } else if (event.key === 'Tab') closeMenu();
    else if (event.key === 'ArrowRight' && document.activeElement?.dataset.submenu) {
      event.preventDefault(); document.activeElement.click();
    } else {
      const next = {ArrowDown: (pos + 1) % items.length, ArrowUp: (pos + items.length - 1) % items.length, Home: 0, End: items.length - 1};
      if (Object.hasOwn(next, event.key)) { event.preventDefault(); items[next[event.key]].focus(); }
    }
  };
  function contextMenu(event) {
    const row = event.target.closest('li[data-mail]');
    const article = event.target.closest('#reader')?.querySelector('.letter');
    if (!row && !article || event.target.closest('a,input,textarea') || window.getSelection()?.toString()) return;
    const item = row ? messages.find(m => mailKey(m) === row.dataset.key) : readerItem;
    if (!item) return;
    event.preventDefault();
    const point = event.type === 'contextmenu' && (event.clientX || event.clientY) ? {x: event.clientX, y: event.clientY} : null;
    openMenu(item, (row || article).querySelector('.more-actions'), point);
  }
  byId('workspace').oncontextmenu = contextMenu;
  byId('workspace').addEventListener('keydown', event => {
    if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') contextMenu(event);
  });
  document.addEventListener('pointerdown', event => {
    if (!menu.hidden && !menu.contains(event.target) && !menuAnchor?.contains(event.target)) closeMenu(false);
  });
  document.addEventListener('focusin', event => {
    if (!menu.hidden && !menu.contains(event.target) && event.target !== menuAnchor) closeMenu(false);
  });
  window.addEventListener('resize', positionMenu);
  function changeMail(target, body, notice) { return updateMessage(target, 'action', body, notice); }
  function reflectChange(item, body, endpoint) {
    const {action, label} = body;
    const view = sidebarView || byId('folder-view').value;
    const key = mailKey(item);
    const stored = messages.find(m => mailKey(m) === key) || item;
    const changes = {};
    if (action === 'read' || action === 'unread') changes.unread = action === 'unread';
    if (action === 'task' || action === 'untask') changes.task = action === 'task';
    if (action === 'mute' || action === 'unmute') changes.muted = action === 'mute';
    if (action === 'star' || action === 'unstar') changes.starred = action === 'star';
    if (action === 'important' || action === 'unimportant') changes.important = action === 'important';
    if (action === 'category') changes.category = body.category;
    if (action === 'label' || action === 'unlabel') {
      const labels = new Set(stored.labels);
      if (action === 'label') { labels.add(label); availableLabels = [...new Set([...availableLabels, label])]; }
      else labels.delete(label);
      changes.labels = [...labels]; drawFilters(byId('label-filter').value);
    }
    Object.assign(stored, changes);
    const remove = endpoint === 'snooze' || ['archive', 'trash', 'move'].includes(action) ||
      action === 'category' && Object.hasOwn(categories, view) && body.category !== view ||
      action === 'unstar' && view === 'starred' || action === 'unimportant' && view === 'important' ||
      action === 'untask' && view === 'tasks' || action === 'unmute' && view === 'muted' ||
      action === 'mute' && (!view || Object.hasOwn(categories, view)) && folder.role === 'inbox' ||
      action === 'unlabel' && byId('label-filter').value === label;
    const row = rowFor(key)?.closest('li');
    const focusInRow = row?.contains(document.activeElement);
    if (selected === key) {
      if (remove || action === 'unread') clearReader();
      else if (readerItem) { Object.assign(readerItem, changes); renderMail(readerItem, false); }
    }
    if (remove) {
      const next = row?.nextElementSibling || row?.previousElementSibling;
      messages = messages.filter(m => mailKey(m) !== key);
      row?.remove();
      if (focusInRow) (next?.querySelector('.message-row') || byId('folder-title')).focus({preventScroll: true});
      if (!messages.length && cursor) { loadList(true); return; }
      if (!messages.length) listState('Ingen mails i denne visning.');
      byId('mail-count').textContent = count.format(messages.length) + (cursor ? '+' : '') + (messages.length === 1 && !cursor ? ' mail' : ' mails');
    } else if (row) {
      const updated = messageRow(stored); row.replaceWith(updated);
      if (focusInRow) updated.querySelector('.more-actions').focus({preventScroll: true});
    }
  }
  const changing = new Set();
  async function updateMessage(target, endpoint, body, notice) {
    const {source, item, owner} = target;
    const key = JSON.stringify([owner.csrfToken, source.id, item.id]);
    if (session !== owner) return;
    if (changing.has(key)) {
      if (body.action === 'label' || body.action === 'unlabel') throw new ApiError('Mailen opdateres. Prøv igen.', 409);
      return;
    }
    changing.add(key);
    try {
      await api('messages/' + encodeURIComponent(item.id) + '/' + endpoint + '?' + new URLSearchParams({folder: source.id}), {method: 'POST', body});
      if (session !== owner) return;
      notify(notice);
      if (messages.some(m => mailKey(m) === mailKey(item)) || selected === mailKey(item)) {
        reflectChange(item, body, endpoint);
        if (['all','labels','starred','important'].includes(sidebarView) && ['archive','trash','move'].includes(body.action)) loadList(false,true);
        if (['read', 'unread', 'archive', 'trash', 'move'].includes(body.action)) loadFolders(true);
      }
    } finally { changing.delete(key); }
  }
  function visibleLabels(extra = []) {
    const hidden = new Set([...catalog.hidden, ...catalog.pending.map(p => p.newName).filter(Boolean)]);
    return [...new Set([...catalog.labels, ...availableLabels, ...extra])]
      .filter(name => !hidden.has(name)).sort((a, b) => a.localeCompare(b, 'da'));
  }
  function companyLabelName(name) { return name; }
  function drawCompanyLabels() {
    const panel = byId('sidebar-labels');
    const names = visibleLabels();
    panel.hidden = !session || !session.canManageLabels;
    if (panel.hidden) { panel.replaceChildren(); return; }
    const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    const title = node('h2', '', 'Etiketter');
    const fragment = document.createDocumentFragment();
    fragment.append(title);
    for (const name of names)
      fragment.append(folderButton('label:' + name, name, 'tag', selectedCompanyLabel() === name, () => selectCompanyLabel(name)));
    fragment.append(folderButton('create-label', 'Opret ny etiket', 'plus', false, () => openManager(true)),
      folderButton('manage-labels', 'Administrer etiketter', 'tag', false, () => openManager(false)));
    panel.replaceChildren(fragment);
    if (focused) [...panel.querySelectorAll('button')].find(el => el.dataset.id === focused)?.focus({preventScroll:true});
  }
  let catalogVersion = 0;
  async function refreshLabelCatalog() {
    const owner = session;
    if (!owner?.canManageLabels) return;
    const version = ++catalogVersion;
    const data = await api('labels');
    if (session === owner && version === catalogVersion) {
      catalog = data; drawFilters(byId('label-filter').value);
    }
  }
  let selectedLabels = new Set(), originalLabels = new Set();
  function renderChoices() {
    const area = byId('label-choices');
    area.replaceChildren();
    for (const name of visibleLabels([...originalLabels, ...selectedLabels])) {
      const row = node('label'), check = node('input');
      check.type = 'checkbox'; check.checked = selectedLabels.has(name);
      check.onchange = () => check.checked ? selectedLabels.add(name) : selectedLabels.delete(name);
      row.append(check, node('span', '', name)); area.append(row);
    }
  }
  function openLabel(target) {
    labelTarget = target;
    originalLabels = new Set(target.item.labels || []); selectedLabels = new Set(originalLabels);
    byId('label-form').reset(); setError('label-error'); renderChoices();
    byId('label-dialog').showModal();
    (byId('label-choices').querySelector('input') || byId('new-label')).focus();
  }
  function stageLabel() {
    const input = byId('new-label');
    const name = input.value.trim().normalize('NFC');
    if (!name) { input.focus(); return; }
    selectedLabels.add(name); input.value = '';
    if (catalog.hidden.includes(name)) {
      // A previously deleted name can be recreated explicitly in the catalog.
      selectedLabels.delete(name);
      setError('label-error', 'Opret først etiketten igen under Opret ny etiket.');
      return;
    }
    setError('label-error'); renderChoices();
  }
  byId('stage-label').onclick = stageLabel;
  let editCatalog = {operation:'create'}, savingCatalog = false;
  function catalogMode(operation = 'create', name = '') {
    editCatalog = {operation, name};
    const input = byId('catalog-name');
    input.hidden = operation === 'delete'; input.required = !input.hidden;
    input.value = operation === 'rename' ? name : '';
    byId('catalog-prompt').textContent = operation === 'delete' ? 'Fjern etiketten «' + name + '» fra alle mails?' :
      operation === 'rename' ? 'Nyt navn til «' + name + '»' : 'Ny etiket';
    byId('save-catalog').textContent = operation === 'delete' ? 'Fjern etiket' : operation === 'rename' ? 'Gem navn' : 'Opret';
    setError('catalog-error');
  }
  function drawManager() {
    const rows = byId('managed-labels');
    rows.replaceChildren();
    for (const name of visibleLabels()) {
      const row = node('div', 'managed-label'), text = node('strong', '', name);
      const pending = catalog.pending.find(p => p.name === name);
      row.append(text);
      if (pending) {
        const resume = node('button', 'text-button', 'Fortsæt');
        resume.type = 'button'; resume.onclick = () => saveCatalog(pending); row.append(resume);
      } else {
        for (const [op, caption] of [['rename', 'Omdøb'], ['delete', 'Fjern']]) {
          const button = node('button', 'text-button', caption);
          button.type = 'button'; button.setAttribute('aria-label', caption + ' ' + name);
          button.onclick = () => {
            catalogMode(op, name);
            byId(op === 'delete' ? 'save-catalog' : 'catalog-name').focus();
          };
          row.append(button);
        }
      }
      rows.append(row);
    }
  }
  function openManager(create) {
    byId('label-manager-title').textContent = create ? 'Opret ny etiket' : 'Administrer etiketter';
    byId('managed-labels').hidden = create;
    catalogMode(); drawManager(); byId('label-manager').showModal();
    if (create) byId('catalog-name').focus();
    refreshLabelCatalog().then(() => { if (byId('label-manager').open) drawManager(); })
      .catch(error => { if (byId('label-manager').open) setError('catalog-error', message(error)); });
  }
  async function saveCatalog(data) {
    if (savingCatalog) return;
    const owner = session;
    savingCatalog = true; byId('save-catalog').disabled = true; setError('catalog-error');
    ++catalogVersion;
    try {
      const result = await api('labels', {method:'POST', body:data});
      if (session !== owner) return;
      ++catalogVersion; catalog = result;
      const activeLabel = selectedCompanyLabel();
      const oldFilter = byId('label-filter').value;
      const changed = data.operation !== 'create';
      availableLabels = availableLabels.filter(name => !catalog.hidden.includes(name) && !(changed && name === data.name));
      drawFilters(changed && oldFilter === data.name ? data.newName || '' : oldFilter);
      if (changed) {
        if (activeLabel === data.name && data.newName) selectCompanyLabel(data.newName);
        else if (activeLabel === data.name) chooseFolder(folders.find(f => f.role === 'inbox') || folder);
        else if (folder) loadList();
      }
      catalogMode(); drawManager();
      if (byId('managed-labels').hidden && byId('label-manager').open) byId('label-manager').close();
      notify(data.operation === 'create' ? 'Etiketten er oprettet.' : data.operation === 'rename' ? 'Etiketten er omdøbt.' : 'Etiketten er fjernet.');
    } catch (error) {
      if (session === owner) {
        setError('catalog-error', message(error));
        try { await refreshLabelCatalog(); drawManager(); } catch { /* Retrying the action remains possible. */ }
      }
    } finally { savingCatalog = false; byId('save-catalog').disabled = false; }
  }
  byId('catalog-form').onsubmit = event => {
    event.preventDefault();
    const data = {...editCatalog};
    const name = byId('catalog-name').value.trim().normalize('NFC');
    if (data.operation === 'create') data.name = name;
    if (data.operation === 'rename') data.newName = name;
    return saveCatalog(data);
  };
  byId('close-catalog').onclick = () => byId('label-manager').close();
  function openSnooze(target) {
    snoozeTarget = target; setError('snooze-error');
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(9, 0, 0, 0);
    const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000);
    byId('snooze-until').value = local.toISOString().slice(0, 16);
    byId('snooze-dialog').showModal(); byId('snooze-until').focus();
  }
  function setupActionForm(name, run) {
    const dialog = byId(name + '-dialog'), submit = byId('save-' + name);
    byId('cancel-' + name).onclick = () => dialog.close();
    byId(name + '-form').onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true; setError(name + '-error');
      try { await run(); if (dialog.open) dialog.close(); }
      catch (error) { if (dialog.open) setError(name + '-error', message(error)); }
      finally { submit.disabled = false; }
    };
  }
  setupActionForm('label', async () => {
    if (byId('new-label').value.trim()) stageLabel();
    if (!byId('label-error').hidden) throw new ApiError(byId('label-error').textContent, 400);
    const target = labelTarget;
    for (const name of new Set([...selectedLabels, ...originalLabels])) {
      const add = selectedLabels.has(name);
      if (add === originalLabels.has(name)) continue;
      if (session !== target.owner) return;
      await changeMail(target, {action:add ? 'label' : 'unlabel', label:name}, 'Etiketter opdateret.');
      if (session !== target.owner) return;
      if (add) originalLabels.add(name); else originalLabels.delete(name);
    }
    if (session === target.owner && session.canManageLabels)
      refreshLabelCatalog().catch(error => notify(message(error)));
  });
  setupActionForm('snooze', () => {
    const until = new Date(byId('snooze-until').value);
    if (!(until.getTime() > Date.now())) throw new ApiError('Vælg et tidspunkt i fremtiden.', 400);
    return updateMessage(snoozeTarget, 'snooze', {until: until.toISOString()}, 'Udsat til ' + dateTime.format(until) + '.');
  });
  function refreshInbox() {
    if (desktop && desktop.offline) return;
    if (document.hidden || !session || !folder || document.querySelector('dialog[open]')) {
      void mailNotifications?.poll();
      return;
    }
    if (!folderRequest) loadFolders(true);
    if (!listRequest && !changing.size && menu.hidden && !['scheduled', 'subscriptions'].includes(sidebarView))
      void loadList(false, true).finally(() => mailNotifications?.poll());
    else void mailNotifications?.poll();
  }
  window.addEventListener('focus', refreshInbox);
  window.addEventListener('online', refreshInbox);
  document.addEventListener('visibilitychange', refreshInbox);
  window.setInterval(refreshInbox, 60000);
  byId('back').onclick = () => {
    const before = selected;
    clearReader();
    const row = rowFor(before);
    row?.setAttribute('aria-pressed', 'false');
    (row || byId('folder-title')).focus();
  };
  function sizeText(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return count.format(bytes) + ' B';
    if (bytes < 1048576) return count.format(Math.ceil(bytes / 1024)) + ' kB';
    return new Intl.NumberFormat('da-DK', {maximumFractionDigits: 1}).format(bytes / 1048576) + ' MB';
  }
  async function downloadFile(link, name, status) {
    if (link.getAttribute('aria-busy') === 'true') return;
    const current = session;
    link.setAttribute('aria-busy', 'true');
    status.textContent = 'Henter ' + name + ' …';
    try {
      const response = await fetch(link.href, {mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error'});
      if (!response.ok) {
        if (response.status === 401 && session === current) return loggedOut('Din session er udløbet. Log ind igen.');
        const data = await response.json().catch(() => ({}));
        throw new ApiError(data.error || 'Filen kunne ikke hentes.', response.status);
      }
      const file = await response.blob();
      if (session !== current) return;
      const url = URL.createObjectURL(file);
      const save = node('a');
      save.href = url; save.download = name.replace(/[\\/]/g, '_');
      document.body.append(save); save.click(); save.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      status.textContent = '';
    } catch (error) { status.textContent = message(error); }
    finally { link.removeAttribute('aria-busy'); }
  }
  const scanLabels = {
    unknown: 'Ingen scanningsstatus for denne mail',
    clean: 'Scannet · Ingen kendte tegn på svindel',
    suspicious: 'Mulig svindel',
    dangerous: 'Advarsel · Farlig mail',
  };
  let activeMailFrame = null;
  window.addEventListener('message', event => {
    const current = activeMailFrame;
    if (!current || !current.frame.isConnected || event.source !== current.frame.contentWindow ||
        event.data?.token !== current.token) return;
    if (event.data.type === 'veyro-mail-contextmenu') {
      const anchor = current.frame.closest('.letter')?.querySelector('.more-actions');
      if (!readerItem || !anchor) return;
      const {x, y} = event.data;
      let point = null;
      if (x !== null || y !== null) {
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) ||
            x < 0 || y < 0 || x > current.frame.clientWidth || y > current.frame.clientHeight) return;
        const rect = current.frame.getBoundingClientRect();
        point = {x: rect.left + x, y: rect.top + y};
      }
      openMenu(readerItem, anchor, point);
      return;
    }
    if (event.data.type !== 'veyro-mail-size') return;
    const height = event.data.height;
    if (typeof height !== 'number' || !Number.isFinite(height)) return;
    // Very long messages retain their own scroll area instead of making the app unusable.
    current.frame.style.height = Math.max(80, Math.min(16000, Math.ceil(height))) + 'px';
    current.frame.removeAttribute('aria-busy');
  });

  function mailLinkUrl(value) {
    if (!value || value.length > 8192 || /[\s\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) return null;
    try {
      const url = new URL(value);
      if (/^https?:\/\/[^/\\]/i.test(value) && url.hostname && !url.username && !url.password) return url;
      if (url.protocol === 'mailto:' && /^[^@/?#%\\,;:\s]+@[^@/?#%\\,;:\s]+$/u.test(url.pathname) &&
          !url.hash && !/%(?:00|0a|0d)/i.test(value) && [...url.searchParams.keys()].every(key => /^(?:subject|body)$/i.test(key))) return url;
    } catch { /* An incomplete or unsupported address stays readable as text. */ }
    return null;
  }

  function appendMailLink(parent, value, label, status) {
    const url = mailLinkUrl(value);
    if (!url) { parent.append(label); return; }
    const destination = url.host || url.pathname;
    const caption = label || destination;
    if (status === 'dangerous') {
      parent.append(caption);
    } else {
      const anchor = node('a', 'body-link', caption);
      anchor.href = url.href;
      if (url.protocol !== 'mailto:') anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.referrerPolicy = 'no-referrer';
      parent.append(anchor);
    }
    // Show where a labelled link leads, even when its text resembles another site's address.
    const displayed = mailLinkUrl(caption);
    if ((displayed?.href !== url.href && caption !== destination) || status === 'suspicious' ||
        status === 'dangerous' || url.hostname.includes('xn--')) {
      parent.append(node('span', 'link-destination', ' (' + destination + ')'));
    }
  }

  function trimMailUrl(value) {
    let end = value.length;
    while (end && '.,!?:;'.includes(value[end - 1])) end--;
    const pairs = {')': '(', ']': '[', '}': '{'};
    const balance = {')': 0, ']': 0, '}': 0};
    for (const char of value.slice(0, end)) {
      if (Object.hasOwn(pairs, char)) balance[char]++;
      else if (char === '(') balance[')']--;
      else if (char === '[') balance[']']--;
      else if (char === '{') balance['}']--;
    }
    while (end && balance[value[end - 1]] > 0) {
      balance[value[end - 1]]--;
      end--;
    }
    return value.slice(0, end);
  }

  function appendMailText(parent, text, status) {
    const links = /(^|[\s([{<"'«“])((?:https?:\/\/|mailto:)[^\s<>"'»”]+)/giu;
    let offset = 0;
    for (const match of text.matchAll(links)) {
      const start = match.index + match[1].length;
      const value = trimMailUrl(match[2]);
      parent.append(text.slice(offset, start));
      appendMailLink(parent, value, value, status);
      offset = start + value.length;
    }
    parent.append(text.slice(offset));
  }

  function messageBody(item, status) {
    const body = node('div', 'letter-body');
    activeMailFrame = null;
    if (typeof item.html === 'string' && item.html && status !== 'dangerous') {
      body.classList.add('letter-rich');
      const tools = node('div', 'mail-view-tools');
      const remote = item.has_external_images === true || /data-veyro-src\s*=|<img\b[^>]*\bsrc\s*=\s*["']?https?:/i.test(item.html);
      const imageNote = node('span', 'mail-image-note', 'Eksterne billeder er skjult.');
      const showImages = node('button', 'secondary', 'Vis billeder'); showImages.type = 'button';
      const toggle = node('button', 'text-button', 'Vis som tekst'); toggle.type = 'button';
      let images = false, textOnly = false;
      const content = node('div', 'mail-view-content');
      function showFrame() {
        const frame = node('iframe', 'mail-frame');
        const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
        frame.title = 'Mailens indhold';
        frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
        frame.referrerPolicy = 'no-referrer';
        frame.setAttribute('aria-busy', 'true');
        frame.src = '/message-frame?v=1' + (images ? '&images=1' : '');
        frame.addEventListener('load', () => {
          if (activeMailFrame?.frame !== frame || !frame.isConnected) return;
          // The sandbox intentionally has an opaque origin. Only this frame receives the content.
          frame.contentWindow.postMessage({type:'veyro-mail-init', token, html:item.html, images}, '*');
        }, {once:true});
        activeMailFrame = {frame, token};
        content.replaceChildren(frame);
      }
      if (remote) {
        tools.append(imageNote, showImages);
        showImages.onclick = () => {
          images = true;
          imageNote.textContent = 'Billeder vises i denne mail.';
          showImages.remove();
          if (!textOnly) showFrame();
        };
      }
      toggle.onclick = () => {
        textOnly = !textOnly; toggle.textContent = textOnly ? 'Vis original opsætning' : 'Vis som tekst';
        if (textOnly) {
          activeMailFrame = null;
          const plain = node('div', 'mail-plain');
          appendMailText(plain, item.text || '', status); content.replaceChildren(plain);
        } else showFrame();
      };
      tools.append(toggle); body.append(tools, content); showFrame();
      return body;
    }
    appendMailText(body, typeof item.text === 'string' ? item.text : '', status);
    return body;
  }

  function scanNotice(security, status) {
    const notice = node('div', 'mail-scan ' + status);
    notice.append(node('strong', '', scanLabels[status]));
    if (status !== 'clean' && Array.isArray(security?.reasons)) {
      const reasons = security.reasons.filter(reason => typeof reason === 'string' && reason.trim());
      if (reasons.length) notice.append(node('p', '', reasons.join(' ')));
    }
    if (status === 'dangerous') notice.append(node('p', '', 'Links i denne mail vises som tekst.'));
    return notice;
  }

  function renderMail(item, focus = true) {
    const source = sourceOf(item);
    if (!source) { clearReader(); notify('Mailens mappe er ikke længere tilgængelig. Opdater postkassen.'); return; }
    const article = node('article', 'letter');
    const title = node('h2', '', item.subject || '(Intet emne)');
    title.tabIndex = -1;
    const sender = person(item.from);
    const area = node('div', 'sender'), detail = node('div', 'sender-detail');
    const initials = sender.name.split('@')[0].split(/[\s.]+/).filter(Boolean).slice(0,2).map(s => Array.from(s)[0]).join('').toLocaleUpperCase('da');
    const avatar = node('span', 'avatar', initials || '·'); avatar.setAttribute('aria-hidden','true');
    detail.append(node('strong', '', sender.name || 'Ukendt afsender'));
    if (sender.address && sender.address !== sender.name) detail.append(node('span', '', sender.address));
    if (item.to) detail.append(node('span', '', 'Til ' + item.to));
    if (item.cc) detail.append(node('span', '', 'Cc ' + item.cc));
    const head = node('div', 'letter-head');
    const tools = node('div', 'letter-tools'), editLabels = node('button', 'secondary reader-labels');
    editLabels.type = 'button'; editLabels.append(icon('tag'), document.createTextNode('Etiketter'));
    editLabels.onclick = () => openLabel({item, source:sourceOf(item), owner:session});
    if (!external) tools.append(editLabels);
    tools.append(menuTrigger(item));
    head.append(title, tools);
    area.append(avatar, detail); article.append(head, area);
    if (item.labels?.length) article.append(labelChips(item.labels));
    const stamp = dateValue(item.date, true);
    if (stamp) article.append(node('time', 'letter-date', stamp));
    const scanStatus = Object.hasOwn(scanLabels, item.security?.status) ? item.security.status : 'unknown';
    article.append(scanNotice(item.security, scanStatus), messageBody(item, scanStatus));
    if (item.attachments?.length) {
      const files = node('ul', 'attachments'); files.setAttribute('aria-label', 'Vedhæftede filer');
      const status = node('p', 'download-status'); status.setAttribute('role', 'status');
      for (const file of item.attachments) {
        const link = node('a'), li = node('li');
        const size = sizeText(file.size);
        const name = file.name || 'Vedhæftet fil';
        link.href = mailboxRoot + 'api/messages/' + encodeURIComponent(item.id) + '/attachments/' + encodeURIComponent(file.id) + '?' + new URLSearchParams({folder: source.id});
        link.onclick = event => { event.preventDefault(); downloadFile(link, name, status); };
        link.append(icon('clip'), node('span', '', name + (size ? ' (' + size + ')' : '')));
        li.append(link); files.append(li);
      }
      article.append(files, status);
    }
    const actions = node('div', 'letter-actions');
    const target = {item, source, owner: session};
    const quick = source.role === 'drafts' ? [['copy', 'write', 'Rediger som ny mail']] :
      [['reply', 'reply', 'Svar'], ['forward', 'forward', 'Videresend']];
    for (const [kind, glyph, text] of quick) {
      const button = node('button', 'secondary');
      button.type = 'button'; button.append(icon(glyph), document.createTextNode(text));
      button.onclick = () => composeAction(target, kind).catch(error => { if (session === target.owner) notify(message(error)); });
      actions.append(button);
    }
    article.append(actions);
    byId('paper').replaceChildren(article);
    if (focus) title.focus({preventScroll: true});
  }
  async function openMail(id, source) {
    if (!source) return notify('Mailens mappe er ikke længere tilgængelig. Opdater postkassen.');
    const key = mailKey({id,folder:source.id});
    detailRequest?.abort();
    const request = detailRequest = new AbortController();
    readerItem = null;
    rowFor(selected)?.setAttribute('aria-pressed', 'false');
    selected = key; byId('workspace').dataset.reader = 'true';
    rowFor(key)?.setAttribute('aria-pressed', 'true');
    const waiting = node('p', '', 'Åbner mail …'); waiting.setAttribute('role', 'status');
    byId('paper').replaceChildren(waiting); byId('reader').scrollTop = 0;
    try {
      const item = await api('messages/' + encodeURIComponent(id) + '?' + new URLSearchParams({folder:source.id}), {signal:request.signal});
      if (request.signal.aborted) return;
      item.folder = source.id;
      const existing = messages.find(m => mailKey(m) === key);
      if (existing?.unread && item.unread === false) {
        existing.unread = false; source.unread = Math.max(0, (source.unread || 0) - 1);
        rowFor(key)?.closest('li')?.replaceWith(messageRow(existing)); drawFolders();
      }
      readerItem = item; renderMail(item);
    } catch (error) {
      if (request.signal.aborted) return;
      const text = node('p', 'reader-error', message(error)); text.setAttribute('role', 'alert');
      const retry = node('button', 'secondary', 'Prøv igen'); retry.type = 'button'; retry.onclick = () => openMail(id, source);
      byId('paper').replaceChildren(text, retry);
    } finally {
      if (detailRequest === request) detailRequest = null;
    }
  }
  function renderDraftFiles() {
    const list = byId('draft-files');
    list.replaceChildren(...draftFiles.map(({file}, index) => {
      const row = node('li');
      const remove = node('button', 'icon-button');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Fjern ' + file.name);
      remove.title = 'Fjern ' + file.name;
      remove.append(icon('close'));
      remove.onclick = () => {
        if (sending) return;
        draftFiles.splice(index, 1);
        sendAttempt = null;
        setError('attachment-error');
        renderDraftFiles();
        if (desktop) desktop.edited();
        const buttons = list.querySelectorAll('button');
        (buttons[index] || buttons[index - 1] || byId('attach-files')).focus();
      };
      row.append(node('span', 'filename', file.name), node('span', 'filesize', sizeText(file.size)), remove);
      return row;
    }));
    list.hidden = !draftFiles.length;
    byId('body').required = !draftFiles.length && reply?.kind !== 'attachment';
  }
  function updateAttachmentPicker() {
    const supported = session?.canSendAttachments === true;
    for (const id of ['attach-files', 'attachment-input', 'attach-photos', 'photo-input'])
      byId(id).disabled = sending || !supported;
    byId('attachment-limit').textContent = supported ? 'Maks. 30 filer og 16 MiB i alt' : 'Vedhæftninger er midlertidigt utilgængelige.';
  }
  async function refreshAttachmentCapability(owner) {
    let data;
    try { data = await api('session'); }
    catch (error) {
      if (session === owner) { owner.canSendAttachments = false; updateAttachmentPicker(); }
      throw error;
    }
    if (session !== owner) return false;
    if (data.email !== owner.email || data.csrfToken !== owner.csrfToken || external !== (data.external === true)) {
      loggedOut('Postkassen er skiftet. Log ind igen.');
      return false;
    }
    owner.canSendAttachments = data.capabilities?.sendAttachments === true;
    updateAttachmentPicker();
    return owner.canSendAttachments;
  }
  byId('attach-files').onclick = () => { if (session?.canSendAttachments) byId('attachment-input').click(); };
  byId('attach-photos').onclick = () => { if (session?.canSendAttachments) byId('photo-input').click(); };
  byId('photo-input').onchange = byId('attachment-input').onchange = event => {
    const picked = Array.from(event.target.files);
    event.target.value = '';
    if (!session?.canSendAttachments || sending || !picked.length) return;
    if (picked.some(file => !file.name.trim() || file.name === '.' || file.name === '..' ||
        Array.from(file.name).length > 255 || /[\x00-\x1f\x7f/\\]/.test(file.name)))
      return setError('attachment-error', 'Et filnavn er ugyldigt. Omdøb filen og vælg den igen. Det seneste valg blev ikke tilføjet.');
    if (draftFiles.length + picked.length > maxDraftFiles)
      return setError('attachment-error', 'Du kan vedhæfte højst 30 filer. Det seneste valg blev ikke tilføjet.');
    const total = draftFiles.reduce((sum, item) => sum + item.file.size, 0) + picked.reduce((sum, file) => sum + file.size, 0);
    if (total > maxDraftFileBytes)
      return setError('attachment-error', 'De vedhæftede filer må højst fylde 16 MiB i alt. Det seneste valg blev ikke tilføjet.');
    for (const file of picked) draftFiles.push({file, content: null});
    sendAttempt = null;
    setError('attachment-error');
    renderDraftFiles();
    if (desktop) desktop.edited();
  };
  function readDraftFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.slice(reader.result.lastIndexOf(',') + 1));
      reader.onerror = reader.onabort = () => reject(new ApiError('Kunne ikke læse ' + file.name + '. Fjern filen og vælg den igen.', 400));
      reader.readAsDataURL(file);
    });
  }
  function hasDraft() {
    return Boolean(reply || draftFiles.length || !byId('schedule-controls').hidden || byId('recipient').value || byId('cc').value || byId('subject').value || byId('body').value);
  }
  async function composeAction(target, kind) {
    const {source, owner} = target;
    let {item} = target;
    if (kind === 'forward' || kind === 'copy') {
      if (typeof item.text !== 'string') {
        await openMail(item.id, source);
        if (session !== owner || readerItem?.folder !== source.id || readerItem?.id !== item.id) return;
        item = readerItem;
      }
    }
    const replyTo = item.replyAddresses?.join(', ') || (source.role === 'sent' ? item.to : item.replyTo || item.from) || '';
    const subject = item.subject || '';
    const draft = {kind, id: item.id, folder: source.id, to: '', cc: '', subject, text: '', files: false};
    if (kind === 'copy') {
      draft.to = item.to || ''; draft.cc = item.cc || ''; draft.text = item.text || '';
      draft.files = Boolean(item.attachments?.length);
    } else if (kind === 'reply' || kind === 'replyAll') {
      draft.to = kind === 'replyAll' ? item.replyAllTo?.join(', ') || replyTo : replyTo;
      if (kind === 'replyAll') draft.cc = item.replyAllCc?.join(', ') || '';
      if (!/^(re|sv):/i.test(subject)) draft.subject = 'Re: ' + subject;
    } else {
      if (!/^(fw|fwd|vs):/i.test(subject)) draft.subject = 'Fwd: ' + subject;
      if (kind === 'forward') {
        draft.text = ['', '', '---------- Videresendt mail ----------', 'Fra: ' + (item.from || ''),
          'Dato: ' + dateValue(item.date, true), 'Emne: ' + subject, 'Til: ' + (item.to || ''),
          ...(item.cc ? ['Cc: ' + item.cc] : []), '', item.text || ''].join('\n');
        draft.files = Boolean(item.attachments?.length);
      }
    }
    openCompose(draft);
  }
  // Mobile keyboards can shrink and pan the visual viewport without changing 100dvh.
  const composer = byId('composer');
  function fitComposer() {
    const view = window.visualViewport;
    if (!composer.open || !view || view.scale !== 1) return;
    composer.style.setProperty('--compose-height', view.height + 'px');
    composer.style.setProperty('--compose-top', view.offsetTop + 'px');
  }
  window.visualViewport?.addEventListener('resize', fitComposer);
  window.visualViewport?.addEventListener('scroll', fitComposer);
  let missingAttachments = false;
  function readDraft() {
    if (!hasDraft() && !missingAttachments) return null;
    return {
      recipient:byId('recipient').value, cc:byId('cc').value, subject:byId('subject').value, text:byId('body').value,
      reply:reply && {kind:reply.kind, id:reply.id, folder:reply.folder, files:reply.files},
      files:missingAttachments || draftFiles.length > 0,
      schedule:byId('schedule-controls').hidden ? '' : byId('schedule-at').value,
      attempt:draftFiles.length ? null : sendAttempt,
    };
  }
  function restoreDraft(saved) {
    byId('recipient').value = saved.recipient;
    byId('cc').value = saved.cc;
    byId('subject').value = saved.subject;
    byId('body').value = saved.text;
    reply = saved.reply;
    sendAttempt = saved.attempt;
    missingAttachments = saved.files;
    if (saved.schedule) { byId('schedule-at').value = saved.schedule; toggleSchedule(true); }
    if (reply?.files || reply?.kind === 'attachment') {
      byId('forward-files').hidden = false;
      byId('forward-files').textContent = reply.kind === 'attachment' ? 'Vedhæftet: Original mail (.eml)' : 'De oprindelige vedhæftede filer følger med.';
    }
    renderDraftFiles();
  }
  function openCompose(target) {
    if (!session) return;
    if (target && (target.id !== reply?.id || target.folder !== reply?.folder || target.kind !== reply?.kind)) {
      if (hasDraft() && !confirm('Kassér den åbne kladde og begynd på denne mail?')) return;
      resetDraft(); reply = target;
      byId('recipient').value = target.to;
      byId('cc').value = target.cc;
      byId('subject').value = target.subject;
      byId('body').value = target.text;
      byId('body').required = target.kind !== 'attachment';
      const note = byId('forward-files');
      note.hidden = target.kind !== 'attachment' && !target.files;
      note.textContent = target.kind === 'attachment' ? 'Vedhæftet: Original mail (.eml)' : 'De oprindelige vedhæftede filer følger med.';
    }
    const titles = {reply: 'Svar på mail', replyAll: 'Svar alle', forward: 'Videresend mail', attachment: 'Videresend som vedhæftet fil', copy: 'Rediger som ny mail'};
    byId('compose-title').textContent = reply ? titles[reply.kind] : 'Ny mail';
    if (session && !session.canSendAttachments && !desktop?.offline) refreshAttachmentCapability(session).catch(() => {});
    dismissNotice();
    composer.showModal();
    fitComposer();
    composer.querySelector('.draft-fields').scrollTop = 0;
    (byId('recipient').value ? byId('body') : byId('recipient')).focus();
    if (missingAttachments) setError('attachment-error','Kladdens tekst er gemt. Vælg filerne igen, før du sender.');
    if (target && desktop) desktop.edited();
  }
  function toggleSchedule(active) {
    byId('schedule-controls').hidden = !active;
    byId('schedule-at').required = active;
    byId('schedule-toggle').setAttribute('aria-expanded', String(active));
    byId('schedule-toggle').textContent = active ? 'Annuller planlægning' : 'Planlæg';
    byId('send-label').textContent = active ? 'Planlæg afsendelse' : 'Send mail';
    if (active) {
      const date = new Date(Date.now() + 3600000);
      if (!byId('schedule-at').value) byId('schedule-at').value = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
      byId('schedule-at').focus();
    }
  }
  byId('schedule-toggle').onclick = () => {
    toggleSchedule(byId('schedule-controls').hidden);
    if (desktop) desktop.edited();
  };
  document.addEventListener('veyro:unsubscribe-draft', event => {
    if (!session) return;
    const target = event.detail;
    openCompose({kind:'copy', id:target.id, folder:'subscriptions', to:target.value, cc:'', subject:target.subject, text:target.body});
  });
  byId('compose').onclick = () => openCompose();
  byId('close-compose').onclick = () => byId('composer').close();
  byId('composer').oncancel = event => { if (sending) event.preventDefault(); };
  byId('discard').onclick = () => {
    if (hasDraft() && !confirm('Kassér denne kladde?')) return;
    resetDraft(); byId('composer').close();
  };
  byId('draft').onsubmit = async event => {
    event.preventDefault();
    if (!session || sending || desktop?.offline) return;
    if (missingAttachments && !confirm('Kladden havde vedhæftninger før genstart. Send kun med de filer, der er valgt nu?')) return;
    const input = {to: byId('recipient').value.trim(), subject: byId('subject').value, text: byId('body').value};
    const cc = byId('cc').value.trim();
    if (cc) input.cc = cc;
    if (reply?.kind === 'reply' || reply?.kind === 'replyAll') { input.replyToId = reply.id; input.replyToFolder = reply.folder; }
    if (reply?.kind === 'attachment') input.forwardAttachment = {id: reply.id, folder: reply.folder};
    if (reply?.files) input.forwardFiles = {id: reply.id, folder: reply.folder};
    if (!input.to || !input.text.trim() && !input.forwardAttachment && !draftFiles.length)
      return setError('send-error', 'Angiv en modtager, og skriv en besked eller vedhæft en fil.');
    const schedule = !byId('schedule-controls').hidden;
    const at = schedule ? Math.floor(new Date(byId('schedule-at').value).getTime()/1000) : null;
    if (schedule && !(at > Date.now()/1000 && at <= Date.now()/1000 + 30*86400)) return setError('send-error', 'Vælg et tidspunkt inden for de næste 30 dage.');
    const body = schedule ? {at, message:input} : input;
    const payload = JSON.stringify(body);
    if (sendAttempt?.payload !== payload) sendAttempt = {payload, key: crypto.randomUUID()};
    if (desktop) void desktop.saveDraft();
    const owner = session;
    const files = draftFiles;
    sending = true; setError('send-error');
    byId('send-label').textContent = schedule ? 'Planlægger …' : 'Sender …';
    const controls = Array.from(byId('draft').elements);
    controls.forEach(el => { el.disabled = true; });
    try {
      if (files.length) {
        let supported;
        try { supported = await refreshAttachmentCapability(owner); }
        catch { supported = false; }
        if (session !== owner || files !== draftFiles) return;
        if (!supported) throw new ApiError('Mailserveren kunne ikke bekræfte støtte til vedhæftninger. Dine filer ligger stadig i kladden. Prøv igen.', 503);
        input.attachments = [];
        for (const item of files) {
          if (item.content === null) item.content = await readDraftFile(item.file);
          if (session !== owner || files !== draftFiles) return;
          input.attachments.push({filename:item.file.name, content:item.content});
        }
      }
      const result = await api(schedule ? 'scheduled' : 'send', {method: 'POST',
        body: files.length ? {attachmentSubmission:body} : body, idempotencyKey: sendAttempt.key});
      if (session !== owner || files !== draftFiles) return;
      if (schedule) {
        if (!result.id) throw new ApiError('Planlægningen kunne ikke bekræftes. Kontrollér listen Planlagt.',502);
        resetDraft(); byId('composer').close();
        notify(result.status === 'pending' ? 'Mailen er planlagt.' : 'Se afsendelsens status i Planlagt eller Sendt.', 'scheduled');
        document.dispatchEvent(new Event('veyro:schedule-changed'));
        return;
      }
      if (!result.sent) throw new ApiError('Afsendelsen kunne ikke bekræftes. Kontrollér Sendt.', 502);
      resetDraft(); byId('composer').close();
      const warning = result.warning || (result.savedCopy === false && 'Mailen er sendt, men en kopi kunne ikke gemmes i Sendt.');
      const notices = [warning || 'Mailen er sendt.'];
      if (result.refused?.length) notices.push('Afvist for ' + result.refused.join(', ') + '.');
      notify(notices.join(' '), warning || result.refused?.length ? 'warning' : 'sent', result.savedCopy !== false);
      if (folder?.role === 'sent') loadList();
    } catch (error) {
      if (session === owner && files === draftFiles) setError('send-error', error instanceof ApiError ? message(error) : 'Forbindelsen blev afbrudt under afsendelse. Tjek Sendt, før du prøver igen.');
    } finally {
      sending = false;
      controls.forEach(el => { el.disabled = false; });
      if (desktop?.offline) byId('send').disabled = true;
      updateAttachmentPicker();
      byId('send-label').textContent = byId('schedule-controls').hidden ? 'Send mail' : 'Planlæg afsendelse';
    }
  };
  window.addEventListener('beforeunload', event => {
    if (session && hasDraft() && (sending || !desktop?.draftSaved)) { event.preventDefault(); event.returnValue = ''; }
  });
  // A restored history entry must check that the mailbox still belongs to this browser session.
  window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
  connect();
})();
