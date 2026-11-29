function sliceBody(body, start, length) {
  const reader = body.getReader();
  let remaining = length;
  const slice = new ReadableStream({
    async pull(controller) {
      while (remaining > 0) {
        const { value, done } = await reader.read();
        if (done) throw new Error('PDF ended before the requested byte range');
        if (start >= value.length) {
          start -= value.length;
          continue;
        }
        const chunk = value.subarray(start, start + remaining);
        start = 0;
        remaining -= chunk.length;
        controller.enqueue(chunk);
        if (remaining === 0) {
          controller.close();
          await reader.cancel();
        }
        return;
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  if (typeof FixedLengthStream === 'undefined') return slice;
  // Workers derive Content-Length from the stream rather than a set header.
  const fixed = new FixedLengthStream(length);
  void slice.pipeTo(fixed.writable).catch(() => {});
  return fixed.readable;
}

export async function respondToPdfRange(request, response, size) {
  const encoding = response.headers.get('Content-Encoding');
  if (response.status !== 200 || !Number.isSafeInteger(size) || size <= 0 ||
      (encoding && encoding !== 'identity')) return response;

  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Length', String(size));
  const complete = () => new Response(response.body, { status: 200, headers });
  const match = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') ?? '');
  if (request.method !== 'GET' || !response.body || !match || (!match[1] && !match[2])) return complete();

  // These assets advertise a strong ETag and no strong date validator.
  const ifRange = request.headers.get('If-Range');
  if (ifRange !== null && (!ifRange.startsWith('"') || ifRange !== headers.get('ETag'))) return complete();

  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Number(match[2]) : size - 1;
  if (match[1] && match[2] && end < start) return complete();
  if (start >= size) {
    await response.body.cancel();
    headers.set('Content-Range', `bytes */${size}`);
    headers.set('Content-Length', '0');
    return new Response(null, { status: 416, headers });
  }

  const last = Math.min(end, size - 1);
  const length = last - start + 1;
  headers.set('Content-Range', `bytes ${start}-${last}/${size}`);
  headers.set('Content-Length', String(length));
  return new Response(sliceBody(response.body, start, length), { status: 206, headers });
}
