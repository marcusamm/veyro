(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const fullDay = new Intl.DateTimeFormat('da-DK', {weekday:'long', day:'numeric', month:'long', year:'numeric'});
  const monthLabel = new Intl.DateTimeFormat('da-DK', {month:'long', year:'numeric'});
  const clock = new Intl.DateTimeFormat('da-DK', {hour:'2-digit', minute:'2-digit'});
  const shortDay = new Intl.DateTimeFormat('da-DK', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});
  const localDay = (date, offset = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  const firstOfMonth = (date, offset = 0) => new Date(date.getFullYear(), date.getMonth() + offset, 1);
  const seconds = date => Math.floor(date.getTime() / 1000);
  const asDate = value => new Date(value * 1000);
  const formatInput = date => {
    const pad = number => String(number).padStart(2, '0');
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
      'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  };
  const intersects = (events, date) => {
    const from = seconds(localDay(date)), to = seconds(localDay(date, 1));
    return events.filter(event => event.start < to && event.end > from);
  };
  const dialog = byId('editor'), form = byId('event-form'), fields = form.elements;
  const root = new URL('./', location.href).pathname;
  const desktopLogin = window.createDesktopMailLogin?.(root);
  const sessionChanges = typeof BroadcastChannel === 'function' ? new BroadcastChannel('veyro-mail' + root) : null;
  let selected = localDay(new Date()), session, monthData, dayData, loading, saving = false, editor;
  let workshopScope = null;
  const scopeOptions = byId('company-scope').querySelectorAll('[data-scope]');
  const scopeKey = email => 'veyro-workshop-scope:' + root + ':' + email;
  byId('zone').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ');

  const handoffKey = 'veyro-workshop-calendar-handoff';
  const fragment = new URLSearchParams(location.hash.slice(1));
  let handoff = null, changingConnection = false;
  function clearHandoff() {
    handoff = null;
    try { sessionStorage.removeItem(handoffKey); } catch {}
    byId('handoff').hidden = true;
    byId('calendar-accounts').replaceChildren();
  }
  if (fragment.has('pair') || fragment.has('subscribe')) {
    clearHandoff();
    const kind = fragment.has('pair') ? 'pair' : 'subscribe';
    const value = fragment.get(kind);
    history.replaceState(null, '', location.pathname + location.search);
    if (value && value.length <= 2048) {
      handoff = {kind, value, expires:Date.now() + 600000};
      try { sessionStorage.setItem(handoffKey, JSON.stringify(handoff)); } catch {}
    }
  } else {
    try { handoff = JSON.parse(sessionStorage.getItem(handoffKey)); } catch {}
  }
  if (!handoff || !['pair','subscribe'].includes(handoff.kind) || typeof handoff.value !== 'string' || !(handoff.expires > Date.now())) clearHandoff();

  function renderConnections() {
    const section = byId('work-calendars');
    section.hidden = false;
    byId('connection-owner').textContent = 'Kalender for ' + session.email;
    byId('connections').replaceChildren(...(monthData.connections || []).map(connection => {
      const row = el('li');
      const paired = connection.kind === 'pairing';
      row.append(el('span', connection.name + (paired ? ' · Bookinger og optagne tider' : ' · Abonnement')));
      const remove = el('button', paired ? 'Afbryd' : 'Fjern');
      remove.type = 'button';
      remove.id = 'connection-' + connection.kind + '-' + connection.staffId;
      remove.onclick = () => {
        if (confirm(paired ? 'Afbryd forbindelsen? Dine private aftaler vil ikke længere spærre tider hos værkstedet.' : 'Fjern dette kalenderabonnement?')) {
          void changeConnection('remove', {staffId:connection.staffId, kind:connection.kind}, 'Forbindelsen er fjernet.');
        }
      };
      row.append(remove); return row;
    }));
    if (!handoff) return;
    section.open = true;
    byId('handoff').hidden = false;
    byId('handoff-text').textContent = handoff.kind === 'pair'
      ? 'Vil du se værkstedets bookinger i denne postkasse og lade dine private aftaler spærre tiden på bookingsiden? Kunder ser kun ledige tider.'
      : 'Vil du vise værkstedets aftaler i denne postkasse som et abonnement?';
  }

  async function changeConnection(action, body, success, fromHandoff = false) {
    if (!session || changingConnection) return;
    const owner = session;
    changingConnection = true;
    const status = byId('connection-status');
    status.textContent = 'Gemmer …';
    try {
      await api('calendar/connections/' + action, {body});
      if (session?.email !== owner.email || session?.csrfToken !== owner.csrfToken) return;
      if (fromHandoff) clearHandoff();
      byId('feed-url').value = '';
      await refresh();
      if (session?.email === owner.email) status.textContent = success;
    } catch (error) {
      if (error.status === 401) { showFailure(error); return; }
      if (session?.email === owner.email) status.textContent = error.message || 'Forbindelsen kunne ikke gemmes.';
    } finally { changingConnection = false; }
  }
  async function showAccountLinks() {
    if (!handoff) return;
    const activeHandoff = handoff;
    const container = byId('calendar-accounts');
    const login = el('a', 'Log ind med en anden arbejdsmail');
    login.href = '/u/' + crypto.randomUUID().replaceAll('-', '') + '/#calendar-login';
    container.replaceChildren(login);
    try {
      const options = {cache:'no-store', credentials:'same-origin', redirect:'error'};
      const response = await fetch('/api/browser-accounts', options);
      if (!response.ok) return;
      const {slots} = await response.json();
      if (!Array.isArray(slots)) return;
      for (const id of new Set(slots)) {
        const path = id === 'default' ? '/' : (typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) ? '/u/' + id + '/' : '');
        if (!path || path === root) continue;
        const result = await fetch(path + 'api/session', options);
        if (!result.ok) continue;
        const account = await result.json();
        if (handoff !== activeHandoff) return;
        if (typeof account.email === 'string' && !account.external) {
          const link = el('a', 'Brug ' + account.email);
          link.href = path + 'calendar';
          container.insertBefore(link, login);
        }
      }
    } catch { /* The separate mailbox login remains available. */ }
  }
  byId('subscribe-form').onsubmit = event => {
    event.preventDefault();
    void changeConnection('subscribe', {url:byId('feed-url').value.trim()}, 'Kalenderabonnementet er tilføjet.');
  };
  byId('confirm-handoff').onclick = () => {
    if (!handoff) return;
    if (Date.now() >= handoff.expires) {
      clearHandoff(); byId('connection-status').textContent = 'Linket er udløbet. Opret et nyt i værkstedets kalender.'; return;
    }
    const pair = handoff.kind === 'pair';
    void changeConnection(handoff.kind, pair ? {token:handoff.value} : {url:handoff.value},
      pair ? 'Arbejdsmailen er koblet til bookingsystemet.' : 'Kalenderabonnementet er tilføjet.', true);
  };
  byId('cancel-handoff').onclick = clearHandoff;
  byId('login').href = handoff ? root + '#calendar-login' : root;
  if (handoff) void showAccountLinks();

  async function api(path, {body, signal} = {}) {
    const headers = {Accept:'application/json'};
    if (body) {
      headers['X-CSRF-Token'] = session.csrfToken;
      headers['Content-Type'] = 'application/json';
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, {once:true});
    const timeout = setTimeout(abort, 25000);
    let response, result;
    try {
      response = await fetch('api/' + path, {method:body ? 'POST' : 'GET', headers,
        body:body ? JSON.stringify(body) : undefined, credentials:'same-origin', cache:'no-store',
        redirect:'error', signal:controller.signal});
      result = await response.json();
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
    if (!response.ok) {
      const error = new Error(result.error || 'Kalenderen kunne ikke hentes. Prøv igen.');
      error.status = response.status;
      error.code = result.code;
      throw error;
    }
    return result;
  }

  function clearPrivateData() {
    loading?.abort();
    loading = session = monthData = dayData = editor = null;
    saving = false;
    dialog.close();
    form.reset();
    byId('work-calendars').hidden = true;
    byId('company-scope').hidden = true;
    byId('company-calendar-name').textContent = '';
    workshopScope = null;
    byId('feed-url').value = '';
    for (const id of ['events','days','identity','agenda-status','editor-error','month-title','day-title','connections','connection-owner','connection-status']) byId(id).replaceChildren();
    byId('calendar').hidden = byId('new').hidden = byId('retry').hidden = byId('login').hidden = true;
    byId('status').textContent = '';
  }
  function showFailure(error) {
    clearPrivateData();
    const login = error.status === 401;
    byId('status').textContent = login ? 'Log ind for at åbne din kalender.' : (error.status ? error.message : 'Kalenderen kunne ikke hentes. Tjek forbindelsen, og prøv igen.');
    byId('retry').hidden = login;
    byId('login').hidden = !login;
  }

  function render() {
    const focused = document.activeElement;
    const monthStart = firstOfMonth(selected);
    const today = localDay(new Date()).getTime();
    byId('month-title').textContent = monthLabel.format(selected);
    byId('day-title').textContent = fullDay.format(selected);
    byId('range-warning').hidden = !monthData.truncated;
    byId('workshop-link').hidden = byId('workshop-legend').hidden = !monthData.workshop;
    byId('company-scope').hidden = !monthData.companyCalendar;
    byId('company-calendar-name').textContent = monthData.companyCalendar?.name || '';
    for (const option of scopeOptions) {
      option.setAttribute('aria-pressed', String(monthData.companyCalendar?.scope === option.dataset.scope));
    }
    renderConnections();
    const days = document.createDocumentFragment();
    for (let padding = 0; padding < (monthStart.getDay() + 6) % 7; padding++) days.append(el('span'));
    for (let date = monthStart; date.getMonth() === selected.getMonth(); date = localDay(date, 1)) {
      const day = date, events = intersects(monthData.events, day);
      const button = el('button', String(day.getDate()), 'day');
      button.type = 'button';
      button.id = 'calendar-day-' + day.getTime();
      button.setAttribute('aria-pressed', String(day.getTime() === selected.getTime()));
      if (day.getTime() === today) button.setAttribute('aria-current', 'date');
      button.setAttribute('aria-label', fullDay.format(day) + (events.length ? ', ' + events.length + (events.length === 1 ? ' aftale' : ' aftaler') : ''));
      const dots = el('span', undefined, 'dots');
      dots.setAttribute('aria-hidden', 'true');
      for (const source of new Set(events.map(item => item.source))) dots.append(el('span', undefined, source === 'aj' ? 'dot aj' : 'dot'));
      button.append(dots);
      button.onclick = () => { selectDay(day); byId('days').querySelector('[aria-pressed="true"]')?.focus(); };
      days.append(button);
    }
    byId('days').replaceChildren(days);
    const entries = (dayData || intersects(monthData.events, selected)).slice().sort((a,b) => a.start-b.start || a.end-b.end || a.title.localeCompare(b.title, 'da'));
    byId('agenda-status').textContent = entries.length ? '' : 'Ingen aftaler denne dag.';
    const rows = entries.map(event => {
      const row = el('li', undefined, 'event');
      const start = asDate(event.start), end = asDate(event.end);
      const format = localDay(start).getTime() === localDay(end).getTime() ? clock : shortDay;
      const time = el('time', format.format(start) + ' – ' + format.format(end));
      time.dateTime = start.toISOString();
      const details = el('div');
      const staffName = event.source === 'aj' ? (event.staffName || event.notes) : '';
      if (event.source === 'aj') details.append(el('p', 'AJ Auto · ' + (staffName || 'Værkstedsaftale'), 'source'));
      details.append(el('h3', event.title));
      if (event.location && !(event.source === 'aj' && event.location === 'AJ Auto')) details.append(el('p', event.location));
      if (event.notes && event.notes !== staffName) details.append(el('p', event.notes));
      row.append(time, details);
      if (event.source === 'personal') {
        const edit = el('button', 'Rediger');
        edit.type = 'button';
        edit.id = 'edit-event-' + event.id;
        edit.setAttribute('aria-label', 'Rediger ' + event.title);
        edit.onclick = () => openEditor(event);
        row.append(edit);
      }
      return row;
    });
    byId('events').replaceChildren(...rows);
    byId('new').hidden = byId('calendar').hidden = false;
    if (focused?.id && !focused.isConnected) {
      (byId(focused.id) || byId('days').querySelector('[aria-pressed="true"]'))?.focus({preventScroll:true});
    }
  }

  function range(start, end) {
    const query = new URLSearchParams({from:String(seconds(start)), to:String(seconds(end))});
    if (workshopScope) query.set('scope', workshopScope);
    return 'calendar?' + query;
  }

  async function refresh(allowRestore = true) {
    loading?.abort();
    const request = new AbortController();
    loading = request;
    try {
      let current;
      try { current = await api('session', {signal:request.signal}); }
      catch (error) {
        if (error.status !== 401 || !allowRestore || !desktopLogin || request.signal.aborted) throw error;
        current = await desktopLogin.restore();
        if (!current) throw error;
      }
      if (request.signal.aborted) return;
      if (!current.email || !current.csrfToken || current.external) throw Object.assign(new Error('Log ind med en Veyro-postkasse.'), {status:401});
      if (session && (session.email !== current.email || session.csrfToken !== current.csrfToken)) {
        clearPrivateData();
        void refresh();
        return;
      }
      if (!session) {
        try {
          const stored = sessionStorage.getItem(scopeKey(current.email));
          workshopScope = ['mine','all'].includes(stored) ? stored : null;
        } catch { workshopScope = null; }
      }
      session = current;
      const month = await api(range(firstOfMonth(selected), firstOfMonth(selected, 1)), {signal:request.signal});
      let oneDay = null;
      if (month.truncated) {
        const requestedDay = selected.getTime();
        const day = await api(range(selected, localDay(selected, 1)), {signal:request.signal});
        if (request.signal.aborted) return;
        if (requestedDay !== selected.getTime() ||
          month.companyCalendar?.domain !== day.companyCalendar?.domain ||
          month.companyCalendar?.scope !== day.companyCalendar?.scope) {
          clearPrivateData();
          void refresh();
          return;
        }
        oneDay = day.events;
        byId('range-warning').textContent = day.truncated ? 'Der er flere aftaler denne dag, end listen kan vise.' :
          'Kalenderen viser alle dagens aftaler. Nogle andre datoer kan mangle markeringer.';
      }
      if (request.signal.aborted) return;
      monthData = month;
      workshopScope = month.companyCalendar?.scope || null;
      dayData = oneDay;
      byId('identity').textContent = current.email;
      byId('status').textContent = '';
      byId('login').hidden = byId('retry').hidden = true;
      render();
    } catch (error) {
      if (request.signal.aborted) return;
      if (dialog.open && session && (!error.status || error.status >= 500)) {
        byId('editor-error').textContent = 'Kalenderen kunne ikke opdateres. Dine ændringer står stadig her.';
        return;
      }
      if (error.status === 401 && allowRestore && desktopLogin && session) {
        try {
          if (await desktopLogin.restore() && !request.signal.aborted) { await refresh(false); return; }
        } catch (restoreError) { if (!request.signal.aborted) showFailure(restoreError); return; }
      }
      if (!request.signal.aborted) showFailure(error);
    } finally {
      if (loading === request) loading = null;
    }
  }

  function selectDay(date) {
    const sameMonth = firstOfMonth(selected).getTime() === firstOfMonth(date).getTime();
    selected = localDay(date);
    dayData = null;
    if (sameMonth && monthData && !monthData.truncated) { render(); return; }
    monthData = {...monthData, events:[], truncated:false};
    render();
    byId('agenda-status').textContent = 'Henter aftaler …';
    void refresh();
  }

  function openEditor(event) {
    const now = new Date();
    const start = event ? asDate(event.start) : localDay(selected);
    if (!event) start.setHours(selected.getTime() === localDay(now).getTime() ? now.getHours()+1 : 9);
    const end = event ? asDate(event.end) : new Date(start.getTime() + 3600000);
    editor = event || {id:crypto.randomUUID(), version:0};
    form.reset();
    fields.title.value = event?.title || '';
    fields.start.value = formatInput(start);
    fields.end.value = formatInput(end);
    fields.location.value = event?.location || '';
    fields.notes.value = event?.notes || '';
    byId('editor-error').textContent = '';
    byId('editor-title').textContent = event ? 'Rediger aftale' : 'Ny aftale';
    byId('delete').hidden = !event;
    for (const button of form.querySelectorAll('button')) button.disabled = false;
    dialog.showModal();
    fields.title.focus();
  }

  async function save(remove) {
    if (saving || !session || !editor) return;
    function inputTime(field) {
      const value = fields[field].value;
      if (editor.version && formatInput(asDate(editor[field])) === value) return editor[field];
      const date = new Date(value);
      return formatInput(date) === value ? seconds(date) : NaN;
    }
    const start = inputTime('start'), end = inputTime('end');
    if (!remove) {
      let error = '';
      if (!fields.title.value.trim()) error = 'Skriv en titel.';
      else if (!Number.isFinite(start) || !Number.isFinite(end)) error = 'Vælg et gyldigt tidspunkt i din tidszone.';
      else if (end <= start) error = 'Sluttidspunktet skal ligge efter starttidspunktet.';
      if (error) { byId('editor-error').textContent = error; return; }
    }
    if (remove && !confirm('Slet denne aftale fra din kalender?')) return;
    const owner = session.email, token = session.csrfToken, editing = editor;
    saving = true;
    for (const button of form.querySelectorAll('button')) button.disabled = true;
    byId('editor-error').textContent = '';
    try {
      if (remove) {
        await api('calendar/events/' + encodeURIComponent(editor.id) + '/delete', {body:{version:editor.version}});
      } else {
        await api('calendar/events', {body:{id:editor.id, version:editor.version, title:fields.title.value.trim(),
          start, end, location:fields.location.value.trim(), notes:fields.notes.value.trim()}});
      }
      if (session?.email !== owner || session?.csrfToken !== token || editor !== editing) return;
      dialog.close();
      if (!remove) selected = localDay(asDate(start));
      await refresh();
    } catch (error) {
      if (session?.email !== owner || session?.csrfToken !== token || editor !== editing) return;
      if (error.status === 401) {
        dialog.close();
        await refresh();
        if (session?.email === owner) byId('status').textContent = 'Din ændring blev ikke gemt. Åbn aftalen igen, og prøv én gang til.';
        return;
      }
      if (error.status === 409 && error.code !== 'workshop_conflict') {
        dialog.close();
        await refresh();
        if (session?.email === owner && session.csrfToken === token) byId('status').textContent = 'Aftalen er blevet ændret. Tjek den nyeste udgave, før du prøver igen.';
      } else byId('editor-error').textContent = error.status ? error.message : 'Kunne ikke gemme ændringen. Tjek forbindelsen, og prøv igen.';
    } finally {
      saving = false;
      for (const button of form.querySelectorAll('button')) button.disabled = false;
    }
  }

  byId('prev').onclick = () => selectDay(firstOfMonth(selected, -1));
  byId('next').onclick = () => selectDay(firstOfMonth(selected, 1));
  byId('today').onclick = () => selectDay(new Date());
  for (const option of scopeOptions) option.onclick = () => {
    if (!session || !monthData?.companyCalendar || option.dataset.scope === workshopScope) return;
    workshopScope = option.dataset.scope;
    try { sessionStorage.setItem(scopeKey(session.email), workshopScope); } catch {}
    monthData = {...monthData, events:[], truncated:false, companyCalendar:{...monthData.companyCalendar,scope:workshopScope}};
    dayData = null;
    render();
    byId('agenda-status').textContent = 'Henter aftaler …';
    void refresh();
  };
  byId('new').onclick = () => openEditor(null);
  byId('retry').onclick = () => refresh();
  byId('cancel').onclick = () => dialog.close();
  byId('delete').onclick = () => save(true);
  form.onsubmit = event => { event.preventDefault(); void save(false); };
  dialog.oncancel = event => { if (saving) event.preventDefault(); };
  dialog.onclose = () => { editor = null; form.reset(); byId('editor-error').textContent = ''; };
  if (sessionChanges) sessionChanges.onmessage = event => {
    if (event.data === 'changed') { clearPrivateData(); void refresh(); }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !saving && !dialog.open) void refresh(); });
  window.addEventListener('pagehide', clearPrivateData);
  window.addEventListener('pageshow', event => { if (event.persisted) void refresh(); });
  setInterval(() => { if (!document.hidden && !loading && !saving && !dialog.open && session) void refresh(); }, 60000);
  void refresh();
})();
