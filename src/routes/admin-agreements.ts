import { Hono } from 'hono';
import { html } from 'hono/html';
import type { AppEnv } from '../env';
import { render } from '../render';
import { adminGuard } from './admin-guard';

const adminAgreements = new Hono<AppEnv>();

adminAgreements.get('/', adminGuard, (c) =>
  render(c, 'Aftaler', html`<div class="stack-lg">
    <div><p class="eyebrow">Salg og kunder</p><h1>Aftaler</h1></div>
    <div class="grid grid-3">
      <section class="card"><h2><a href="/admin/fuldmagter">Fuldmagter</a></h2></section>
      <section class="card"><h2><a href="/admin/nda">Fortrolighedsaftaler (NDA)</a></h2></section>
      <section class="card"><h2>Eksempelkontrakt</h2><p class="muted">Afventer den neutrale kontrakt fra salgsmaterialet.</p></section>
    </div>
  </div>`, { nav: 'admin-aftaler', admin: true }),
);

export default adminAgreements;
