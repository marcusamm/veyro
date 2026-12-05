import { Hono } from 'hono';
import { html } from 'hono/html';
import type { AppEnv } from '../env';
import { render } from '../render';
import { adminGuard } from './admin-guard';

const logistics = new Hono<AppEnv>();
const nav = { admin: true, isCustomer: false, nav: 'admin-logistik' } as const;
const base = '/admin/logistik';
const movements = [
  { path: 'modtag-varer', title: 'Modtag varer', quantity: 'Modtaget antal', preview: 'Modtagelse' },
  { path: 'afsend-varer', title: 'Afsend varer', quantity: 'Antal til afsendelse', preview: 'Afsendelse' },
] as const;

logistics.use('*', adminGuard);

logistics.get('/', (c) => render(c, 'Logistik', html`
  <div class="stack-lg">
    <header><p class="eyebrow">Testmappe</p><h1>Logistik</h1>
      <p class="lead">Afprøv varebevægelser og sammenlign de samlede omkostninger ved indkøb.</p></header>
    <div class="card"><ul class="list">
      ${movements.map(m => html`<li><a href="${base}/${m.path}">${m.title}</a></li>`)}
      <li><a href="/logistik/vaerktoejer/tco/" target="_blank" rel="noopener">TCO-beregner<span class="visually-hidden"> (åbner i en ny fane)</span></a></li>
    </ul></div>
  </div>`, nav));

for (const movement of movements) {
  logistics.get('/' + movement.path, (c) => render(c, movement.title, html`
    <div class="stack-lg">
      <header><a href="${base}">Tilbage til Logistik</a><h1>${movement.title}</h1>
        <p class="lead">Afprøv en ${movement.preview.toLowerCase()} med testdata. Forhåndsvisningen forsvinder, når du forlader siden.</p></header>
      <form class="card narrow stack" id="logistik-test">
        <div><label for="vare">Vare</label><input id="vare" name="vare" maxlength="160" required></div>
        <div><label for="antal">${movement.quantity} (stk.)</label><input id="antal" name="antal" type="number" min="1" step="1" required></div>
        <button type="submit" class="btn btn-primary" disabled>Vis prøve på ${movement.preview.toLowerCase()}</button>
        <output for="vare antal" aria-live="polite"></output>
        <noscript>Slå JavaScript til for at se forhåndsvisningen.</noscript>
      </form>
      <script src="${base}/forhaandsvisning.js" defer></script>
    </div>`, nav));
}

logistics.get('/forhaandsvisning.js', (c) => c.body(`
const form = document.getElementById('logistik-test');
const item = form.elements.vare;
const quantity = form.elements.antal;
const output = form.querySelector('output');
form.querySelector('button').disabled = false;
form.addEventListener('input', () => {
  item.setCustomValidity('');
  output.textContent = '';
});
form.addEventListener('submit', event => {
  event.preventDefault();
  if (!item.value.trim()) {
    item.setCustomValidity('Indtast et varenavn.');
    item.reportValidity();
    return;
  }
  output.textContent = 'Testforhåndsvisning · ' + item.value.trim() + ' · ' + quantity.valueAsNumber.toLocaleString('da-DK') + ' stk.';
});`, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }));

export default logistics;
