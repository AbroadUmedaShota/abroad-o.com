export const mockPrefix = '/__hp_preview/contact';

const mockTurnstile = `window.turnstile = (() => {
  let checkbox;
  return {
    render(selector, options) {
      const label = document.createElement('label');
      checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) options.callback('preview-token');
        else options['expired-callback']();
      });
      label.append(checkbox, ' 検証用の確認（実送信なし）');
      document.querySelector(selector).replaceChildren(label);
      return 'local-preview';
    },
    reset() { if (checkbox) checkbox.checked = false; }
  };
})();`;

export function mockContact(request, pathname) {
  if (request.method === 'GET' && pathname === `${mockPrefix}/turnstile.js`) {
    return new Response(mockTurnstile, { headers: { 'Content-Type': 'application/javascript' } });
  }
  if (request.method === 'GET' && pathname === `${mockPrefix}/config`) {
    return Response.json({ turnstileSiteKey: 'preview', turnstileAction: 'contact-submit' });
  }
  if (request.method === 'POST' && pathname === `${mockPrefix}/submit`) {
    const referrer = request.headers.get('referer');
    const scenario = URL.canParse(referrer ?? '') && new URL(referrer).searchParams.get('preview');
    if (scenario === 'network') return null;
    if (scenario === '202') return Response.json({ ok: false, code: 'delivery_review_required' }, { status: 202 });
    if (scenario === '503') return Response.json({ ok: false, code: 'upstream_unavailable' }, { status: 503 });
    return Response.json({ ok: true });
  }
  return new Response(null, { status: 404 });
}
