export function withCors(response: Response, request?: Request): Response {
  const origin = request?.headers.get('Origin') || '*';
  response.headers.set('Access-Control-Allow-Origin', origin);
  response.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Content-Type');
  response.headers.set('Access-Control-Expose-Headers', 'X-PII-Map, X-FollowUp-Questions, X-Product-Cards');
  response.headers.set('Vary', 'Origin');
  return response;
}

export function createTextStreamResponse(text: string, extraHeaders?: Record<string, string>): Response {
  const encoder = new TextEncoder();
  const cleaned = text
    .replace(/(\d+)\.\s+(\d+)\b/g, '$1.$2')
    .replace(/([^\w\s])\s+(?=[^\w\s\d])/g, '$1')
    .replace(/\u2014/g, '; ');
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(cleaned));
      controller.close();
    },
  });
  const headers: Record<string, string> = { 'Content-Type': 'text/plain; charset=utf-8' };
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }
  return new Response(stream, {
    status: 200,
    headers,
  });
}
