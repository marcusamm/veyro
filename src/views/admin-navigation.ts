import { html } from 'hono/html';

const areas = [
  {
    label: 'Hjemmeside',
    links: [
      { label: 'Redigér hjemmeside', href: '/admin/hjemmeside', keys: ['admin-hjemmeside'] },
      { label: 'Besøgende', href: '/admin/besoegende', keys: ['admin-besoegende'] },
      { label: 'Statistik for besøg og salg', href: '/admin/statistik', keys: ['admin-statistik'] },
    ],
  },
  {
    label: 'Salg og kunder',
    links: [
      { label: 'Kundeemner', href: '/admin/kundeemner', keys: ['admin-kundeemner'] },
      { label: 'Forespørgsler', href: '/admin/forespoergsler', keys: ['admin-forespoergsler'] },
      { label: 'Tilbud', href: '/admin/tilbud', keys: ['admin-tilbud'] },
      { label: 'Kunder', href: '/admin/kunder', keys: ['admin-kunder'] },
      { label: 'Henvendelser', href: '/admin/henvendelser', keys: ['admin-henvendelser'] },
      { label: 'Aftaler', href: '/admin/aftaler', keys: ['admin-aftaler', 'admin-fuldmagter', 'admin-nda'] },
    ],
  },
  {
    label: 'Økonomi',
    links: [
      { label: 'Fakturaer', href: '/admin/fakturaer', keys: ['admin-fakturaer'] },
      { label: 'Abonnementer', href: '/admin/abonnementer', keys: ['admin-abonnementer'] },
    ],
  },
  {
    label: 'Testmappe',
    links: [
      { label: 'Bogføring', href: '/admin/bogfoering', keys: ['admin-bogfoering'] },
      { label: 'Kasse', href: '/admin/kasse', keys: ['admin-kasse'] },
      { label: 'Logistik', href: '/admin/logistik', keys: ['admin-logistik'] },
    ],
  },
] as const;

type AdminLink = typeof areas[number]['links'][number];
export type AdminNavKey = AdminLink['keys'][number];

export function adminAreaMenu(nav: string | undefined, path: string | undefined) {
  const isCurrent = (link: AdminLink) => link.keys.some(key => key === nav);
  return html`<nav class="admin-menu" aria-label="Adminområder">
    <div class="wrap"><div class="admin-menu-groups">${areas.map(area => html`
      <details name="admin-area">
        <summary${area.links.some(isCurrent) ? html` aria-current="location"` : ''}>${area.label}</summary>
        <ul>${area.links.map(link => html`<li><a href="${link.href}"${isCurrent(link)
          ? html` aria-current="${path === link.href ? 'page' : 'location'}"` : ''}>${link.label}</a></li>`)}</ul>
      </details>`)}</div></div>
  </nav>`;
}

export function adminAreaOverview() {
  return html`<nav class="admin-overview-grid" aria-label="Arbejdsområder">${areas.map(area => html`
    <section><h2>${area.label}</h2>
      <ul>${area.links.map(link => html`<li><a href="${link.href}">${link.label}</a></li>`)}</ul>
    </section>`)}</nav>`;
}
