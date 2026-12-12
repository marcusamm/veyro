import { PORTAL_THEME_COLOR } from './portal-theme';
import { portalHeaderAssets } from './portal-header';

export function logisticsNavKey(path: string) {
  switch (path.split('/')[2]) {
    case 'mine': return 'mine';
    case 'vaerktoejer': return 'beregnere';
    case 'excel': return 'excel';
    case 'om': return 'om';
    default: return 'logistik';
  }
}

// The calculator HTML is mirrored from the standalone website. Apply the portal
// presentation to its common document shell without modifying the source bundle.
export function logisticsPortalPage(html: string, header = ''): string {
  if (header) {
    html = html.replace(/<header class="site-header">[\s\S]*?<\/header>/, () => header);
  }
  return html.replace(/<html\b([^>]*)>/i, '<html$1 class="portal-theme">')
    .replace(/<meta name="theme-color" content="[^"]*">/, '')
    .replace('</head>', `<meta name="theme-color" content="${PORTAL_THEME_COLOR}"><link rel="stylesheet" href="/static/portal-theme.css?v=1" media="screen"><link rel="stylesheet" href="/logistik/assets/portal.css?v=1" media="screen">${header ? portalHeaderAssets() : ''}</head>`);
}

export const LOGISTICS_PORTAL_CSS = `
html.portal-theme {
  --paper:var(--bg); --white:var(--control); --soft:var(--hover);
  --data-order:var(--ink); --data-stock:var(--warn); --data-other:var(--ok);
}
body, .login-wrap input {background:var(--bg);color:var(--ink)}
::selection {background:var(--accent);color:var(--on-accent)}
:focus-visible, .input-wrap:focus-within, .field :is(input,textarea,select):focus,
.cost-row :is(input,select):focus, .input-table input:focus {outline-color:var(--active)}
.hero-lab, .saved-empty, .calculator-save, .empty-result>span, .excel-banner,
.capital-activation, .callout, .import-box, .formula, .stock-bar,
.tool-entry:nth-child(n) .tool-symbol, .abc-summary>div:nth-child(n) {
  background:var(--hover);border-color:var(--line)
}
.hero-lab::before, .lab-foot, .saved-meta, .alternative, .result-panel, .payment-timeline li,
.excel-note, .file-tag, .mini-sheet {border-color:var(--line)}
.sheet-icon {border-color:var(--line-strong);background:var(--bg);box-shadow:6px 6px 0 var(--line)}
.search-input, #search-results, .result-panel {box-shadow:none}
.intro-strip span, .excel-banner p, #search-results .search-type {color:var(--muted)}
.excel-banner {color:var(--ink)}
.excel-banner .eyebrow, .tool-symbol, .text-link:hover, .text-button:hover, nav a[aria-current=page] {color:var(--active)}
.field :is(input,select,textarea), .cost-row :is(input,select), .input-table input,
.input-wrap, .login-wrap input {border-color:var(--line-strong)}
.skip-link, .button, .button.light, .login-wrap button {background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
.button:hover, .button.light:hover, .login-wrap button:hover {background:var(--active);color:var(--on-accent);border-color:var(--active)}
.button.secondary {background:transparent;color:var(--ink);border-color:var(--line-strong)}
.button.secondary:hover {background:var(--hover);border-color:var(--active);color:var(--ink)}
.icon-button:hover {color:var(--err)}
.login-wrap .error, .error, .field input[aria-invalid=true], .cost-row input[aria-invalid=true],
.input-table input[aria-invalid=true], .transport-form :is(input,select)[aria-invalid=true] {
  background:var(--err-bg);color:var(--err);border-color:var(--err);outline-color:var(--err)
}
.result-warning, .draft-notice, .class-tag.class-B {background:var(--warn-bg);color:var(--warn);border-color:var(--warn)}
.stale #result-status {color:var(--warn)}
.tco-result.lowest, .badge, .class-tag {border-color:var(--ok);background:var(--ok-bg);color:var(--ok)}
.class-tag.class-C {background:var(--hover);color:var(--muted)}
.event-supplier .timeline-dot {background:var(--data-stock)}
.event-customer .timeline-dot {background:var(--data-other)}
.chart text {fill:var(--muted)}
.chart .grid-line {stroke:var(--line)}
/* The mirrored chart renderer emits explicit SVG colours and inline legend swatches. */
.chart [stroke="#163d3b"] {stroke:var(--data-order)}
.chart [stroke="#b77d19"] {stroke:var(--data-stock)}
.chart [stroke="#6b8170"] {stroke:var(--data-other)}
.chart [stroke="#b76136"] {stroke:var(--active)}
.chart [fill="#163d3b"] {fill:var(--data-order)}
.chart [fill="#d6a94c"] {fill:var(--data-stock)}
.chart [fill="#bcc6bb"] {fill:var(--line-strong)}
.stock-bar .expected, .chart-legend i[style*="#163d3b"] {background:var(--data-order)!important}
.stock-bar .buffer, .chart-legend :is(i[style*="#b77d19"],i[style*="#d6a94c"]) {background:var(--data-stock)!important}
.chart-legend i[style*="#6b8170"] {background:var(--data-other)!important}
.chart-legend i[style*="#b76136"] {background:var(--active)!important}
.chart-legend i[style*="#bcc6bb"] {background:var(--line-strong)!important}
`;
