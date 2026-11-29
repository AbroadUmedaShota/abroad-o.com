import assert from 'node:assert/strict';
import test from 'node:test';
import { createSiteRouter } from '../web/routing.mjs';

const url = 'https://www.abroad-o.com/pdfjs/1c_abroad.pdf';
const route = createSiteRouter({ pages: [], headers: {}, hashes: {}, pdfSizes: { '/pdfjs/1c_abroad.pdf': 10 } });
const content = '0123456789';
const etag = '"sample-pdf"';

function request(headers = {}, { method = 'GET', path = url, status = 200 } = {}) {
  return route(new Request(path, { method, headers }), () => {
    const body = (method === 'HEAD' || status !== 200) ? null : new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        for (const chunk of ['012', '345', '6789']) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(body, { status, headers: {
      'Content-Type': 'application/pdf', ETag: etag,
    } });
  });
}

test('bounded, open-ended and suffix requests return the exact byte slice', async () => {
  for (const [range, span, expected] of [
    ['bytes=1-6', '1-6', '123456'],
    ['bytes=8-', '8-9', '89'],
    ['bytes=-4', '6-9', '6789'],
    ['bytes=7-999999999999999999999', '7-9', '789'],
    ['bytes=-999999999999999999999', '0-9', content],
  ]) {
    const response = await request({ Range: range });
    assert.equal(response.status, 206, range);
    assert.equal(response.headers.get('Content-Range'), 'bytes ' + span + '/10', range);
    assert.equal(response.headers.get('Content-Length'), String(expected.length), range);
    assert.equal(response.headers.get('Accept-Ranges'), 'bytes', range);
    assert.equal(response.headers.get('ETag'), etag, range);
    assert.equal(await response.text(), expected, range);
  }
});

test('ordinary GET and HEAD keep whole-file metadata and ignore unsupported range syntax', async () => {
  for (const range of [undefined, 'bytes=6-1', 'bytes=-', 'bytes=0-1,4-5', 'items=0-2']) {
    const response = await request(range ? { Range: range } : {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Range'), null);
    assert.equal(response.headers.get('Content-Length'), '10');
    assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
    assert.equal(await response.text(), content);
  }
  const head = await request({ Range: 'bytes=0-2' }, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('Content-Length'), '10');
  assert.equal(head.headers.get('Content-Range'), null);
  assert.equal(head.body, null);
});

test('unsatisfiable byte ranges return 416 and the whole-file length', async () => {
  for (const range of ['bytes=10-', 'bytes=-0']) {
    const response = await request({ Range: range });
    assert.equal(response.status, 416);
    assert.equal(response.headers.get('Content-Range'), 'bytes */10');
    assert.equal(response.headers.get('Content-Length'), '0');
    assert.equal(response.body, null);
  }
});

test('If-Range uses the strong ETag and mismatches receive the whole PDF', async () => {
  for (const validator of [etag, '"old"', 'W/' + etag, 'Wed, 04 Nov 2026 06:53:28 GMT']) {
    const response = await request({ Range: 'bytes=0-2', 'If-Range': validator });
    assert.equal(response.status, validator === etag ? 206 : 200);
    assert.equal(await response.text(), validator === etag ? '012' : content);
  }
  const unchanged = await request({ Range: 'bytes=0-2', 'If-None-Match': etag }, { status: 304 });
  assert.equal(unchanged.status, 304);
});

test('other paths and missing assets retain their usual response', async () => {
  const other = await request({ Range: 'bytes=1-3' }, { path: 'https://www.abroad-o.com/another.pdf' });
  assert.equal(other.status, 200);
  assert.equal(other.headers.get('Content-Range'), null);
  assert.equal(await other.text(), content);
  const missing = await request({ Range: 'bytes=1-3' }, { status: 404 });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('Content-Range'), null);
});
