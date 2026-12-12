import { html } from 'hono/html';
import { adminAreaMenu, type AdminNavKey } from './admin-navigation';
import { customerAreaMenu, staffAreaMenu, type CustomerMenu } from './area-navigation';
import { brandMark } from './brand-mark';

export type NavKey = 'overblik' | 'kalender' | 'aftaler' | 'fuldmagter' | 'plan' | 'fakturaer' | 'henvendelser'
  | 'logistik' | 'mine' | 'beregnere' | 'excel' | 'om' | 'legacy' | 'admin' | AdminNavKey;

export type PortalMenu = CustomerMenu | { type: 'admin'; customer: boolean } | { type: 'staff' };

export interface HeaderOpts {
  email?: string | null;
  csrf?: string;
  menu?: PortalMenu;
  nav?: NavKey;
  path?: string;
  lang?: 'da' | 'en' | 'sv';
}

// Separate assets let the calculator and the legacy editor keep their own styles and form handlers.
export function portalHeaderAssets() {
  return html`<link rel="stylesheet" href="/static/portal-header.css?v=1">
    <script src="/static/portal-header.js?v=1" defer></script>`;
}

export function portalHeader({ email, csrf, menu, nav, path, lang }: HeaderOpts) {
  const home = menu?.type === 'admin' ? '/admin' : menu?.type === 'staff' ? '/admin/kasse' : email ? '/konto' : '/login';
  const logout = path?.startsWith('/tools/') ? '/tools/logout' : path?.startsWith('/logistik/') ? '/logistik/logout' : '/logout';
  const areas = menu?.type === 'admin' ? adminAreaMenu(nav, path)
    : menu?.type === 'customer' ? customerAreaMenu(menu, nav, path, lang)
    : menu?.type === 'staff' ? staffAreaMenu(path) : '';
  return html`<header class="portal-header" lang="da">
    <div class="wrap portal-bar">
      <a class="logo veyro-brand-lockup" href="${home}" aria-label="${menu?.type === 'admin' ? 'Veyro – adminoversigt' : menu?.type === 'staff' ? 'Veyro – kasse' : 'Veyro kundepanel – forside'}">${brandMark()}<span class="veyro-brand-wordmark">Veyro<span class="veyro-brand-dot">.</span></span></a>
      <div class="header-right">
        ${menu?.type === 'admin' && menu.customer ? html`<a href="/konto">Kundepanel</a>` : ''}
        ${email
          ? html`<span class="who" title="${email}">${email}</span>
            <form method="post" action="${logout}" class="inline">
              <input type="hidden" name="_csrf" value="${csrf ?? ''}">
              ${lang ? html`<input type="hidden" name="lang" value="${lang}">` : ''}
              <button class="portal-action" type="submit">${lang === 'sv' ? 'Logga ut' : lang === 'en' ? 'Sign out' : 'Log ud'}</button>
            </form>`
          : html`<a class="portal-action" href="https://veyro.dk/pages/kontakt#formular">Få et tilbud</a>`}
      </div>
    </div>
    ${areas}
  </header>`;
}
