// This form is served by AJ AUTO's existing Worker. Only the fragment in the
// invitation identifies a drive; the document and its assets contain no drive data.
export const testDriveCustomerHtml = `<!doctype html>
<html lang="da"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<title>Din køreseddel · AJ AUTO</title><link rel="icon" href="/aj-logo.png">
<link rel="stylesheet" href="/aj.css"><link rel="stylesheet" href="/assets/aj-koereseddel.css">
<script defer src="/assets/aj-koereseddel.js"></script>
</head><body class="td-page">
<header class="td-header"><div><strong>AJ AUTO</strong><span>Slagelse</span></div></header>
<main class="td-main"><h1>Din køreseddel</h1>
<noscript><p>Aktivér JavaScript for at åbne køresedlen, eller ring til Anas på 60 64 41 43.</p></noscript>
<p id="td-loading" role="status">Åbner køresedlen …</p>
<section id="td-problem" hidden><h2 tabindex="-1">Køresedlen kan ikke åbnes</h2><p id="td-problem-text"></p><button id="td-retry" type="button" class="button" hidden>Prøv igen</button></section>
<section id="td-summary" hidden aria-label="Din prøvekørsel"><h2 id="td-car"></h2><p id="td-when"></p><p>Prøveskilt <strong id="td-plate"></strong></p></section>
<form id="td-details" method="post" hidden>
<h2 tabindex="-1">Føreroplysninger</h2><p>Udfyld felterne for hver person, der skal køre bilen. AJ AUTO bruger oplysningerne til at forberede papirblanketten.</p>
<div id="td-drivers"></div><button type="button" class="td-action" id="td-add">Tilføj en ekstra fører</button>
<div class="td-buttons"><button type="submit" class="button">Gennemse oplysninger</button></div>
</form>
<form id="td-review" method="post" hidden>
<h2 tabindex="-1">Gennemse og bekræft</h2><div id="td-overview"></div>
<button type="button" id="td-edit" class="td-action">Ret føreroplysninger</button>
<section class="td-rules"><h3>Regler for din prøvekørsel</h3>
<p>Ved prøvekørsel på egen hånd med prøveskilte må turen højst vare tre timer. Du skal have den godkendte kørselsdokumentation med i bilen.</p>
<ul><li><a href="https://motorst.dk/erhverv/nummerplader/proevemaerker-og-faste-proeveskilte" target="_blank" rel="noopener noreferrer">Motorstyrelsens vejledning om prøveskilte</a></li>
<li><a href="https://www.retsinformation.dk/eli/lta/2023/179/pdf#page=3" target="_blank" rel="noopener noreferrer">Lovens §§ 7 a–7 e om prøveskilte</a></li></ul></section>
<section class="td-rules"><h3>AJ AUTOs vilkår på køresedlen</h3><p>Her er et resumé af papirblankettens fire punkter. Anas gennemgår den fulde tekst med dig på værkstedet før underskrift på blanketten.</p>
<ul><li><strong>Trafikkontrol.</strong> Blanketten angiver, at føreren betaler udgifter ved automatisk trafikkontrol under prøvekørslen, også hvis de i første omgang pålægges forhandleren.</li>
<li><strong>Konfiskation og erstatning.</strong> Blanketten beskriver førerens mulige erstatningsansvar, hvis en lovovertrædelse under kørslen fører til konfiskation af bilen eller et tab for en anden part.</li>
<li><strong>Tidligere domme.</strong> Blanketten indeholder en særskilt erklæring om tidligere domme for spiritus-, vanvids- eller påvirket kørsel. Den gennemgår du med Anas ved fremmøde.</li>
<li><strong>Eventuel straffesag.</strong> Blanketten omtaler, at erstatningsspørgsmål kan behandles under en eventuel straffesag om kørslen.</li></ul></section>
<p>Læs om behandlingen af dine oplysninger i <a href="/privatlivspolitik" target="_blank" rel="noopener noreferrer">AJ AUTOs privatlivspolitik</a>.</p>
<div id="td-signatures"></div><label class="td-confirm"><input id="td-agreed" type="checkbox" required> Jeg bekræfter, at føreroplysningerne er korrekte, og at jeg har læst reglerne for prøvekørslen.</label>
<p id="td-error" role="alert"></p><button id="td-submit" type="submit" class="button">Send til AJ AUTO</button>
</form>
<section id="td-receipt" hidden><h2 tabindex="-1">Tak, vi har dine oplysninger</h2><p>Anas har modtaget føreroplysningerne. Dit engangslink er nu brugt.</p><p>Anas gennemgår vilkårene med dig og udleverer den godkendte kørselsdokumentation før turen.</p><button type="button" id="td-print" class="button">Udskriv kvittering</button></section>
<footer class="td-contact"><h2>Kontakt Anas</h2><a href="tel:+4560644143">60 64 41 43</a><a href="mailto:Anas@AJAUTO-Slagelse.dk">Anas@AJAUTO-Slagelse.dk</a></footer>
</main></body></html>`;

export const testDriveCustomerCss = `
.td-page {margin:0;color:var(--ink,#211f28);background:var(--paper,#faf9f6);font-family:system-ui,sans-serif}
.td-page [hidden] {display:none!important}
.td-header {border-bottom:1px solid var(--line,#d5d0ca)}
.td-header>div,.td-main {width:min(100% - 2.5rem,48rem);margin-inline:auto}
.td-header>div {display:flex;align-items:center;gap:1rem;padding-block:1.15rem;font-size:1rem}
.td-header strong {font-size:1.25rem}.td-header span {border-left:1px solid var(--line,#d5d0ca);padding-left:1rem}
.td-main {padding:clamp(2rem,6vw,4rem) 0}.td-main h1 {font-size:clamp(2.4rem,7vw,4.2rem);margin:0 0 1.4rem;line-height:1.02}
.td-main h2 {font-size:clamp(1.45rem,4vw,2rem);margin:0 0 .65rem}.td-main h3 {font-size:1.18rem;margin:0 0 .55rem}
.td-main p {margin:.5rem 0 1rem;line-height:1.55}.td-main ul {padding-inline-start:1.25rem}.td-main li+li {margin-top:.5rem}
.td-main #td-summary {padding:1.15rem 1.4rem;border-left:3px solid var(--violet,#40258e);margin-bottom:2rem;background:#f2eff8}
.td-main #td-summary p {margin:.25rem 0}.td-main #td-car {font-size:1.35rem}
.td-main fieldset {margin:1rem 0;padding:1rem;border:1px solid var(--line,#d5d0ca);border-radius:.5rem;min-width:0}
.td-main legend,.td-main label {font-weight:600}.td-main label {display:block}.td-fields {display:grid;grid-template-columns:1fr 1fr;gap:1rem}.td-wide {grid-column:1/-1}
.td-main input:not([type=checkbox]) {display:block;width:100%;margin-top:.25rem;padding:.7rem;border:1px solid #827a88;border-radius:.3rem;font:inherit;font-weight:400;background:#fff;color:inherit;box-sizing:border-box}
.td-main input:focus-visible,.td-main button:focus-visible,.td-main a:focus-visible {outline:3px solid var(--violet,#40258e);outline-offset:3px}
.td-main small {display:block;margin:.25rem 0 0;font-weight:400}.td-action {padding:.6rem 0;background:none;color:var(--violet,#40258e);border:0;text-decoration:underline;text-underline-offset:.18em;font:inherit;cursor:pointer}
.td-buttons,.td-contact {margin-top:1.5rem}.td-rules,.td-driver-review,.td-contact {border-top:1px solid var(--line,#d5d0ca);padding-block:1.2rem}.td-contact a {display:block;width:fit-content;margin:.3rem 0}
.td-sign {margin:.5rem 0 1.25rem}.td-confirm {line-height:1.55}.td-main .td-confirm input {width:1.1rem;height:1.1rem;vertical-align:middle;accent-color:var(--violet,#40258e)}
.td-driver-review dl {margin:.5rem 0}.td-driver-review dt {font-weight:600}.td-driver-review dd {margin:0 0 .45rem;overflow-wrap:anywhere}.td-main button:disabled {opacity:.55;cursor:wait}.td-main #td-error {color:#8e272a}
@media (max-width:36rem) {.td-fields {grid-template-columns:1fr}.td-wide {grid-column:auto}.td-header>div,.td-main {width:calc(100% - 2rem)}}
@media print {.td-main button,.td-main form {display:none!important}.td-page {background:white}.td-main {padding:1rem 0}.td-contact {break-inside:avoid}}
`;

export const testDriveCustomerJs = String.raw`(() => {
  'use strict';
  const get = name => document.getElementById('td-' + name);
  const fields = [
    ['name','Fulde navn','name',160], ['address','Vej og husnummer','street-address',200],
    ['postalCode','Postnummer','postal-code',12], ['city','By','address-level2',100],
    ['phone','Telefonnummer','tel',32], ['email','E-mail','email',254], ['licence','Kørekortnummer','off',40],
  ];
  const stages = ['loading','problem','details','review','receipt'];
  const dates = new Intl.DateTimeFormat('da-DK',{timeZone:'Europe/Copenhagen',weekday:'long',day:'numeric',month:'long',year:'numeric'});
  const times = new Intl.DateTimeFormat('da-DK',{timeZone:'Europe/Copenhagen',hour:'2-digit',minute:'2-digit'});
  const nameKey = name => name.trim().normalize('NFC').replace(/\s+/gu,' ').toLocaleLowerCase('da-DK');
  let token = '', busy = false, generation = 0;

  function el(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function show(stage) {
    for (const id of stages) get(id).hidden = id !== stage;
    get('summary').hidden = !['details','review','receipt'].includes(stage);
    get(stage).querySelector('h2')?.focus();
  }
  function forgetDrivers() {
    for (const id of ['drivers','overview','signatures']) get(id).replaceChildren();
    get('agreed').checked = false;
    get('error').textContent = '';
  }
  function unavailable(retry) {
    forgetDrivers();
    get('retry').hidden = !retry;
    get('problem-text').textContent = retry ? 'Vi kunne ikke hente køresedlen lige nu. Dit link kan stadig være gyldigt.' : 'Linket kan være udløbet, erstattet eller allerede brugt. Kontakt Anas, hvis du har brug for en ny køreseddel.';
    show('problem');
  }
  function setBusy(value) {
    busy = value;
    get('submit').disabled = value;
    get('edit').disabled = value;
    get('agreed').disabled = value;
    for (const input of get('signatures').querySelectorAll('input')) input.disabled = value;
    get('submit').textContent = value ? 'Sender …' : 'Send til AJ AUTO';
  }
  async function post(operation, body) {
    const result = await fetch('/api/koereseddel/' + operation, {
      method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'same-origin',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    });
    const data = await result.json().catch(() => ({}));
    return {ok:result.ok,status:result.status,data};
  }
  async function open() {
    const active = ++generation;
    const match = /^#t=([a-f0-9]{64})$/.exec(location.hash);
    token = match ? match[1] : '';
    forgetDrivers(); setBusy(false); show('loading');
    if (!token) { unavailable(false); return; }
    try {
      const {ok,status,data} = await post('open',{token});
      if (active !== generation) return;
      if (!ok) { unavailable(status === 429 || status >= 500); return; }
      const drive = data.drive;
      const start = new Date(drive.startAt), end = new Date(drive.endAt);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) { unavailable(true); return; }
      const startDay = dates.format(start), endDay = dates.format(end);
      const endText = (startDay !== endDay ? endDay + ' kl. ' : '') + times.format(end);
      get('car').textContent = drive.vehicle; get('plate').textContent = drive.plate;
      get('when').textContent = startDay + ' kl. ' + times.format(start) + ' – ' + endText;
      addDriver(false); show('details');
    } catch { if (active === generation) unavailable(true); }
  }
  function refreshNumbers() {
    const groups = [...get('drivers').children];
    groups.forEach((group,index) => {
      group.querySelector('legend').textContent = 'Fører ' + (index + 1);
      const remove = group.querySelector('button');
      remove.hidden = groups.length === 1; remove.textContent = 'Fjern fører ' + (index + 1);
      for (const [field,,auto] of fields) group.querySelector('[name="' + field + '"]').autocomplete = auto === 'off' ? auto : 'section-driver' + (index + 1) + ' ' + auto;
    });
    get('add').hidden = groups.length >= 8;
  }
  function addDriver(focus) {
    if (get('drivers').children.length >= 8) return;
    const group = el('fieldset'); group.append(el('legend'));
    const grid = el('div'); grid.className = 'td-fields';
    for (const [key,label,,limit] of fields) {
      const wrap = el('label',label), input = el('input');
      input.name = key; input.type = key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text';
      input.maxLength = limit; input.required = true;
      if (['name','address','licence'].includes(key)) wrap.className = 'td-wide';
      wrap.append(input);
      if (key === 'licence') wrap.append(el('small','Skriv nummeret, som det står på dit kørekort.'));
      grid.append(wrap);
    }
    const remove = el('button'); remove.type = 'button'; remove.className = 'td-action';
    remove.addEventListener('click',() => { group.remove(); refreshNumbers(); get('add').focus(); });
    group.append(grid,remove); get('drivers').append(group); refreshNumbers();
    if (focus) group.querySelector('input').focus();
  }
  function readDrivers() {
    return [...get('drivers').children].map(group => Object.fromEntries([...group.querySelectorAll('input')].map(input => [input.name,input.value.trim()])));
  }
  function validateDetails() {
    for (const input of get('drivers').querySelectorAll('input')) {
      const value = input.value.trim();
      let message = '';
      if (!value) message = 'Udfyld feltet.';
      else if (input.name === 'licence' && !/^[\p{L}\p{N} -]{3,40}$/u.test(value)) message = 'Skriv kørekortnummeret med 3–40 bogstaver, tal, mellemrum eller bindestreger.';
      else if (input.name === 'phone' && (!/^[+\d ().-]{6,32}$/.test(value) || value.replace(/\D/g,'').length < 6)) message = 'Skriv et telefonnummer med mindst seks cifre.';
      else if (input.name === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) message = 'Kontrollér e-mailadressen.';
      input.setCustomValidity(message);
      if (!input.reportValidity()) return false;
    }
    return true;
  }
  function beginReview(event) {
    event.preventDefault();
    if (!validateDetails()) return;
    get('overview').replaceChildren(); get('signatures').replaceChildren(); get('agreed').checked = false; get('error').textContent = '';
    const drivers = readDrivers();
    for (const driver of drivers) {
      const section = el('section'), list = el('dl'); section.className = 'td-driver-review';
      for (const [title,value] of [['Adresse',driver.address + ', ' + driver.postalCode + ' ' + driver.city],['Telefon',driver.phone],['E-mail',driver.email],['Kørekortnummer',driver.licence]]) list.append(el('dt',title),el('dd',value));
      section.append(el('h3',driver.name),list); get('overview').append(section);
      const label = el('label',drivers.length === 1 ? 'Din underskrift' : 'Underskrift fra ' + driver.name);
      label.className = 'td-sign';
      const input = el('input'); input.type = 'text'; input.required = true; input.autocomplete = 'off'; input.maxLength = 160;
      label.append(el('small',drivers.length === 1 ? 'Skriv dit fulde navn som bekræftelse af oplysningerne.' : 'Hver fører skriver selv sit fulde navn.'),input);
      get('signatures').append(label);
    }
    show('review');
  }
  async function submit(event) {
    event.preventDefault();
    if (busy || !token || !get('agreed').checked) return;
    const drivers = readDrivers(), signatures = [...get('signatures').querySelectorAll('input')];
    for (const [i,driver] of drivers.entries()) {
      const input = signatures[i];
      if (nameKey(input.value) !== nameKey(driver.name)) { input.setCustomValidity('Skriv det samme fulde navn som under føreroplysninger.'); input.reportValidity(); return; }
      driver.signature = input.value.trim();
    }
    const active = generation; setBusy(true); get('error').textContent = '';
    try {
      const {ok,status,data} = await post('submit',{token,drivers,accepted:true});
      if (active !== generation) return;
      if (!ok || data.ok !== true) {
        if ([404,409,410].includes(status)) unavailable(false);
        else get('error').textContent = data.error || 'Indsendelsen kunne ikke bekræftes. Kontakt Anas, hvis det gentager sig.';
        return;
      }
      token = ''; forgetDrivers();
      history.replaceState(history.state,'',location.pathname);
      show('receipt');
    } catch { if (active === generation) get('error').textContent = 'Indsendelsen kunne ikke bekræftes. Kontrollér forbindelsen, og prøv igen.'; }
    finally { if (active === generation) setBusy(false); }
  }
  document.addEventListener('input',event => { if (event.target instanceof HTMLInputElement) event.target.setCustomValidity(''); });
  get('details').addEventListener('submit',beginReview); get('review').addEventListener('submit',submit);
  get('add').addEventListener('click',() => addDriver(true)); get('edit').addEventListener('click',() => show('details'));
  get('retry').addEventListener('click',open); get('print').addEventListener('click',() => window.print());
  window.addEventListener('hashchange',open);
  window.addEventListener('pagehide',() => { ++generation; token = ''; forgetDrivers(); show('loading'); });
  window.addEventListener('pageshow',event => { if (event.persisted) open(); });
  open();
})();`;
