import { respondToPdfRange } from './pdf-range.mjs';

const canonical = 'https://www.abroad-o.com';

export function createSiteRouter(manifest, { preview = false } = {}) {
  const aliases = new Map(manifest.pages.map((file) => [`/${file.slice(0, -5)}`, `/${file}`]));
  const csp = 'Content-Security-Policy-Report-Only';
  return async function route(request, fetchAsset) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const rootAlias = pathname === '/index' || pathname === '/index.html';
    const redirectTo = rootAlias ? '/' : pathname === '/news' ? '/news/' : pathname;
    const headers = new Headers(manifest.headers);

    if (preview) {
      headers.delete(csp);
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      headers.set('Content-Security-Policy', [
        "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:", "connect-src 'self'", "frame-src 'self' https://www.google.com",
        "object-src 'none'", "base-uri 'self'", "form-action 'none'", "frame-ancestors 'self'",
      ].join('; '));
    }

    if (rootAlias || pathname === '/news' || (!preview && url.origin !== canonical)) {
      const target = new URL(preview ? url.origin : canonical);
      target.pathname = redirectTo;
      target.search = url.search;
      headers.set('Location', preview ? target.pathname + target.search : target.href);
      return new Response(null, { status: 301, headers });
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      headers.set('Allow', 'GET, HEAD');
      return new Response(null, { status: 405, headers });
    }
    if (pathname === '/news/') {
      headers.set('Content-Type', 'text/html; charset=utf-8');
      return new Response(request.method === 'HEAD' ? null : '<!doctype html><title>403 Forbidden</title><h1>Forbidden</h1>',
        { status: 403, headers });
    }

    url.pathname = pathname === '/' ? '/index.html' : aliases.get(pathname) ?? pathname;
    const asset = await fetchAsset(new Request(url, request));
    const size = manifest.pdfSizes?.[url.pathname];
    const response = size === undefined ? asset : await respondToPdfRange(request, asset, size);
    const file = response.status === 404 ? '404.html' : url.pathname.slice(1);
    for (const [name, value] of response.headers) headers.set(name, value);
    if (!preview && manifest.hashes[file]) headers.set(csp, manifest.hashes[file]);
    return new Response(response.body, { status: response.status, headers });
  };
}
