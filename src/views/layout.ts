import { html } from 'hono/html';
import { PORTAL_THEME_COLOR } from './portal-theme';
import { portalHeader, portalHeaderAssets, type HeaderOpts } from './portal-header';

export type { NavKey } from './portal-header';
export type H = ReturnType<typeof html>;

export interface LayoutOpts extends HeaderOpts {
  title: string;
  /** Kassens sider: bred side og kassens stylesheet og script */
  kasse?: boolean;
  /** Genindlæs siden efter så mange sekunder (fx mens et baggrundsjob kører) */
  refresh?: number;
}

export function layout(opts: LayoutOpts, body: H): H {
  return html`<!doctype html>
<html lang="da" class="portal-theme">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
${opts.refresh ? html`<meta http-equiv="refresh" content="${String(opts.refresh)}">
` : ''}<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${PORTAL_THEME_COLOR}">
<title>${opts.title} · Veyro kundepanel</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/static/icon.png">
<link rel="preload" href="/static/inter-tight.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/static/app.css?v=12">
<script src="/static/app.js?v=4" defer></script>
${opts.kasse ? html`<link rel="stylesheet" href="/static/kasse.css?v=3">
<script src="/static/kasse.js?v=1" defer></script>` : ''}
${portalHeaderAssets()}
</head>
<body${opts.kasse ? html` class="kasse"` : ''}>
<a class="skip" href="#indhold">Spring til indhold</a>
${portalHeader(opts)}
<main id="indhold">
  <div class="wrap">${body}</div>
</main>
<footer class="site-footer">
  <div class="wrap">
    <span>© Veyro · <a href="mailto:kontakt@veyro.dk">kontakt@veyro.dk</a></span>
    <nav aria-label="Juridisk">
      <a href="https://veyro.dk">veyro.dk</a>
      <a href="https://veyro.dk/pages/privatlivspolitik">Privatlivspolitik</a>
      <a href="https://veyro.dk/pages/cookiepolitik">Cookiepolitik</a>
    </nav>
  </div>
</footer>
</body>
</html>`;
}

export function csrfField(token: string): H {
  return html`<input type="hidden" name="_csrf" value="${token}">`;
}

export function alert(kind: 'info' | 'ok' | 'warn' | 'err', content: H | string): H {
  const role = kind === 'err' || kind === 'warn' ? 'alert' : 'status';
  return html`<div class="alert alert-${kind}" role="${role}">${content}</div>`;
}
