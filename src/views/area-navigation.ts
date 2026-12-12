import { html } from 'hono/html';

interface AreaLink {
  label: string;
  href: string;
  keys?: readonly string[];
}

interface Area {
  label: string;
  current?: boolean;
  links: readonly AreaLink[];
}

/** Samme skuffer, markering og tastaturbetjening i kunde- og adminpanelet. */
export function areaMenu(label: string, areas: readonly Area[], nav?: string, path?: string) {
  const isCurrent = (link: AreaLink) => !!nav && link.keys?.includes(nav);
  return html`<nav class="area-menu" aria-label="${label}">
    <div class="wrap"><div class="area-menu-groups">${areas.map(area => html`
      <details name="portal-area">
        <summary${area.current || area.links.some(isCurrent) ? html` aria-current="location"` : ''}>${area.label}</summary>
        <ul>${area.links.map(link => html`<li><a href="${link.href}"${isCurrent(link)
          ? html` aria-current="${path === link.href.split('?')[0] ? 'page' : 'location'}"` : ''}>${link.label}</a></li>`)}</ul>
      </details>`)}</div></div>
  </nav>`;
}

export const logisticsLinks: readonly AreaLink[] = [
  { label: 'Logistikberegner', href: '/logistik/', keys: ['logistik'] },
  { label: 'Mine beregninger', href: '/logistik/mine/', keys: ['mine'] },
  { label: 'Alle beregnere', href: '/logistik/vaerktoejer/', keys: ['beregnere'] },
  { label: 'Excel-skabeloner', href: '/logistik/excel/', keys: ['excel'] },
  { label: 'Om logistikværktøjer', href: '/logistik/om/', keys: ['om'] },
];

export interface CustomerMenu {
  type: 'customer';
  admin: boolean;
  calendar: boolean;
  agreements: boolean;
  complimentary: boolean;
  legacy: boolean;
}

export function customerAreaMenu(menu: CustomerMenu, nav?: string, path?: string, lang = 'da') {
  return areaMenu('Hovedmenu', [
    {
      label: 'Konto',
      links: [
        { label: 'Overblik', href: '/konto', keys: ['overblik'] },
        ...(menu.calendar ? [{ label: 'Kalender', href: '/konto/kalender', keys: ['kalender'] }] : []),
        ...(menu.agreements ? [{ label: 'Aftaler og dokumenter', href: '/konto/aftaler', keys: ['aftaler', 'fuldmagter'] }] : []),
        ...(menu.admin ? [{ label: 'Admin', href: '/admin' }] : []),
      ],
    },
    {
      label: 'Værktøjer',
      current: nav === 'legacy', // A direct visit is possible before the first saved plan.
      links: [
        ...logisticsLinks,
        ...(menu.legacy ? [{ label: 'Tidligere gemte planer', href: `/tools/legacy?lang=${lang}`, keys: ['legacy'] }] : []),
      ],
    },
    {
      label: 'Økonomi',
      links: [
        ...(menu.complimentary ? [] : [{ label: 'Skift plan', href: '/konto/plan', keys: ['plan'] }]),
        { label: menu.complimentary ? 'Fakturaer' : 'Fakturaer og betaling', href: '/konto/fakturaer', keys: ['fakturaer'] },
      ],
    },
    {
      label: 'Support',
      links: [
        { label: 'Ændringsønsker og support', href: '/konto/henvendelser', keys: ['henvendelser'] },
        { label: 'Dine henvendelser', href: '/konto/henvendelser#list-h' },
      ],
    },
  ], nav, path);
}

export function staffAreaMenu(path?: string) {
  return areaMenu('Hovedmenu', [{
    label: 'Kasse',
    links: [
      { label: 'Kasse', href: '/admin/kasse', keys: ['kasse'] },
      { label: 'Salgshistorik', href: '/admin/kasse/salg', keys: ['salg'] },
    ],
  }], path?.startsWith('/admin/kasse/salg') ? 'salg' : 'kasse', path);
}
