import manifest from '../.next-hp/preview.json';
import { mockContact, mockPrefix } from './contact-preview.mjs';
import { createSiteRouter } from './routing.mjs';

const route = createSiteRouter(manifest, { preview: true });
const encoder = new TextEncoder();

function authorized(request, password) {
  if (!password) return false;
  const actual = encoder.encode(request.headers.get('Authorization') ?? '');
  const expected = encoder.encode(`Basic ${btoa(`preview:${password}`)}`);
  return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol !== 'https:') {
      url.protocol = 'https:';
      return Response.redirect(url, 301);
    }

    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    if (!authorized(request, env.HP_STAGING_PASSWORD)) {
      headers.set('WWW-Authenticate', 'Basic realm="Company HP staging"');
      return new Response(null, { status: 401, headers });
    }

    const response = url.pathname.startsWith(mockPrefix + '/')
      ? mockContact(request, url.pathname) ?? new Response(null, { status: 504 })
      : await route(request, (asset) => env.ASSETS.fetch(asset));
    const secured = new Response(response.body, response);
    for (const [name, value] of headers) secured.headers.set(name, value);
    return secured;
  },
};
