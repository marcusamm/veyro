import { Hono, type Context } from 'hono';
import { html } from 'hono/html';
import type { AppEnv, CustomerRow } from '../env';
import { mayRevokeSigning, revokeSigning, signingById, SigningError } from '../lib/agreement-signing';
import { render } from '../render';
import { csrfField } from '../views/layout';

type CustomerEnv = AppEnv & { Variables: AppEnv['Variables'] & { customer: CustomerRow } };
const revocation = new Hono<CustomerEnv>();
revocation.get('/:id/tilbagekald', async (c) => {
  const row = await signingById(c.env, c.req.param('id'));
  if (!row || row.kind !== 'poa' || row.customer_id !== c.get('customer').id) return c.notFound();
  const form = mayRevokeSigning(row)
    ? html`<p>
          Fuldmagten ophører, når du bekræfter. Godkendelserne og den dokumentversion, der blev underskrevet, bliver gemt på aftalen.
        </p>
        <form method="post" action="/konto/aftaler/dokument/${row.id}/tilbagekald">
          ${csrfField(c.get('csrf'))}<button class="btn btn-danger">Bekræft tilbagekaldelse</button>
        </form>`
    : html`<p>${row.revoked_at ? 'Fuldmagten er tilbagekaldt.' : 'Fuldmagten kan ikke tilbagekaldes i sin nuværende status.'}</p>`;
  return render(
    c as unknown as Context<AppEnv>,
    'Tilbagekald fuldmagt',
    html`<main class="narrow stack">
      <h1>Tilbagekald fuldmagt</h1>
      <h2>${row.title}</h2>
      <p>Version ${row.version}</p>
      ${form}<a href="/konto/aftaler">Til aftaler</a>
    </main>`,
    { nav: 'aftaler', isCustomer: true },
  );
});
revocation.post('/:id/tilbagekald', async (c) => {
  const customer = c.get('customer');
  const session = c.get('session');
  if (!session) return c.notFound();
  try {
    await revokeSigning(c.env, c.req.param('id'), customer.id, session.email);
  } catch (err) {
    if (err instanceof SigningError) return c.text(err.message, err.status);
    throw err;
  }
  return c.redirect('/konto/aftaler', 303);
});
export default revocation;
