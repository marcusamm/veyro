export const PORTAL_HEADER_CSS = `
@font-face{font-family:"Inter Tight";src:url(/static/inter-tight.woff2) format("woff2");font-weight:100 900;font-style:normal;font-display:swap}
.portal-header{padding-top:20px;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;text-size-adjust:100%;color:var(--ink);background:var(--bg);font:16px/1.55 "Inter Tight",system-ui,sans-serif}
.portal-header .wrap{width:100%;max-width:1040px;margin:0 auto;padding:0 16px}
.portal-bar,.portal-header .header-right{display:flex;align-items:center;gap:12px;min-width:0}
.portal-bar{justify-content:space-between;flex-wrap:wrap}
.portal-header .logo{display:inline-flex;align-items:center;gap:10px;font-weight:700;font-size:22px;letter-spacing:-.03em;text-decoration:none;color:inherit}
.portal-header .veyro-brand-mark{width:38px;height:38px}
.portal-header .veyro-brand-dot{color:var(--accent)}
.portal-header .header-right{font-size:14px}
.portal-header .header-right>a{color:inherit;text-underline-offset:3px}
.portal-header .who{color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px;display:none}
.portal-header form{margin:0}
.portal-header .portal-action{display:inline-flex;align-items:center;min-height:36px;padding:6px 12px;border:1px solid var(--line-strong);border-radius:10px;background:transparent;color:inherit;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.portal-header .portal-action:hover{border-color:var(--ink);background:var(--hover)}
.portal-header :focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:4px}
@media(min-width:720px){.portal-header .wrap{padding:0 32px}.portal-header .who{display:block}}
@media(max-width:350px){.portal-bar:has(a[href="/konto"]+.who) .veyro-brand-wordmark{display:none}}
@media print{.portal-header{display:none}}
.area-menu{margin-top:16px;border-block:1px solid var(--line)}
.area-menu-groups{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));width:100%}
.area-menu details{position:relative;min-width:0}
.area-menu details summary{margin:0;font-size:15px;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;list-style:none;padding:12px 16px;min-height:48px;color:var(--ink);border-bottom:3px solid transparent;font-weight:600}
.area-menu summary::-webkit-details-marker{display:none}
.area-menu summary::after{content:'';flex:none;width:7px;height:7px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
.area-menu details[open] summary::after{transform:translateY(2px) rotate(225deg)}
.area-menu summary[aria-current]{color:var(--active);border-bottom-color:var(--accent)}
.area-menu details[open] summary,.area-menu summary:hover{background:var(--hover)}
.area-menu ul{list-style:none;margin:0;position:absolute;z-index:12;inset:100% 0 auto;min-width:100%;padding:6px;border:1px solid var(--line-strong);border-radius:0 0 12px 12px;background:var(--surface);box-shadow:0 12px 24px #15160f24}
.area-menu li a{display:flex;align-items:center;min-height:44px;color:var(--ink);text-decoration:none;padding:9px 10px;line-height:1.35;overflow-wrap:anywhere;border-radius:6px}
.area-menu li a:hover,.area-menu li a:focus-visible{background:var(--hover)}
.area-menu li a[aria-current]{color:var(--active);box-shadow:inset 2px 0 var(--accent);font-weight:650}
.area-menu-groups:has(> :only-child){grid-template-columns:minmax(0,245px)}
@media(max-width:759px){
  .area-menu-groups{position:relative;grid-template-columns:repeat(2,minmax(0,1fr))}
  .area-menu details summary{padding:10px 12px}
  /* Åbn under begge rækker, så de øvrige skuffer stadig kan vælges. */
  .area-menu details:not(:only-child){position:static}
}
`;

export const PORTAL_HEADER_JS = `
// Luk områdemenuen ved klik udenfor, når fokus flyttes, eller med Escape.
document.querySelectorAll('.area-menu').forEach(function (menu) {
  function closeAway(target) {
    menu.querySelectorAll('details[open]').forEach(function (group) {
      if (!group.contains(target)) group.open = false;
    });
  }
  document.addEventListener('click', function (e) {
    // Også ved link til et afsnit på den aktuelle side.
    closeAway(e.target.closest('a') ? null : e.target);
  });
  document.addEventListener('focusin', function (e) { closeAway(e.target); });
  menu.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var group = e.target.closest('details[open]');
    if (group) { group.open = false; group.querySelector('summary').focus(); }
  });
});
`;
