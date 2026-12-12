import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from './env';
import { getCurrentSubscription, getCustomerByEmail } from './lib/db';
import { isComplimentary } from './lib/customer-agreement';
import { isAdmin } from './lib/session';
import { getBookingCalendarAccessForCustomer } from './lib/booking-calendar';
import { agreementsAccess } from './routes/aftaler';
import { layout, type H, type NavKey } from './views/layout';
import { portalHeader, type PortalMenu } from './views/portal-header';

interface RenderOptions {
  nav?: NavKey;
  status?: ContentfulStatusCode;
  admin?: boolean;
  isCustomer?: boolean;
  kasse?: boolean;
  refresh?: number;
}

async function portalMenu(c: Context<AppEnv>, opts: RenderOptions): Promise<PortalMenu | undefined> {
  const session = c.get('session');
  if (!session) return;
  const admin = isAdmin(c.env, session.email);
  if (opts.kasse && !admin) return { type: 'staff' };

  const customer = opts.isCustomer === false ? null : await getCustomerByEmail(c.env.DB, session.email);
  if (admin && (opts.admin || !customer)) return { type: 'admin', customer: !!customer };
  if (!customer || opts.admin) return;

  const [subscription, agreements, legacy] = await Promise.all([
    getCurrentSubscription(c.env.DB, customer.id),
    agreementsAccess(c.env, session.email),
    c.env.DB.prepare('SELECT 1 FROM tool_projects WHERE customer_id = ? LIMIT 1').bind(customer.id).first(),
  ]);
  const calendar = await getBookingCalendarAccessForCustomer(c.env.DB, customer, subscription).catch(() => null);
  return { type: 'customer', admin, calendar: !!calendar, agreements, complimentary: isComplimentary(subscription), legacy: !!legacy };
}

/** The standalone tools keep their public header for guests. */
export async function toolHeader(c: Context<AppEnv>, nav: NavKey, lang?: 'da' | 'en' | 'sv'): Promise<string> {
  const menu = await portalMenu(c, {});
  if (!menu) return '';
  if (menu.type === 'admin' && nav === 'legacy') nav = 'admin-logistik';
  return String(portalHeader({ menu, nav, lang, email: c.get('session')?.email, csrf: c.get('csrf'), path: c.req.path }));
}

export async function render(c: Context<AppEnv>, title: string, body: H, opts: RenderOptions = {}) {
  return c.html(
    layout(
      {
        title,
        email: c.get('session')?.email,
        csrf: c.get('csrf'),
        nav: opts.nav,
        path: c.req.path,
        menu: await portalMenu(c, opts),
        kasse: opts.kasse,
        refresh: opts.refresh,
      },
      body,
    ),
    opts.status ?? 200,
  );
}
