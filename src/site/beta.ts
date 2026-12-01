// The beta exposes only Veyro's public site with its own static assets and preview D1.
import type { Env } from '../env';
import site from './app';

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname.startsWith('/studio-runtime/') && env.ASSETS) {
      const asset = await env.ASSETS.fetch(request);
      const response = new Response(asset.body, asset);
      response.headers.set('X-Robots-Tag', 'noindex, nofollow');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      return response;
    }
    return site.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
