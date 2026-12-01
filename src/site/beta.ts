// The beta exposes only Veyro's public site with its own static assets and preview D1.
import type { Env } from '../env';
import site from './app';
import { THEME_VERSION } from './theme.generated';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/studio-runtime/') && env.ASSETS) {
      const asset = await env.ASSETS.fetch(request);
      const response = new Response(asset.body, asset);
      if (asset.ok && url.searchParams.get('v') === THEME_VERSION) {
        response.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      }
      response.headers.set('X-Robots-Tag', 'noindex, nofollow');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      return response;
    }
    return site.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
