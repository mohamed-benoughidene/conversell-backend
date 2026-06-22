import { describe, it, expect } from 'vitest';
import { withCors, createTextStreamResponse } from './httpUtils';

describe('HTTP Utils', () => {
  describe('withCors', () => {
    it('sets CORS headers on response', () => {
      const response = new Response('ok', { status: 200 });
      const result = withCors(response);
      expect(result.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(result.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
      expect(result.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');
      expect(result.headers.get('Vary')).toBe('Origin');
    });

    it('uses request origin when available', () => {
      const response = new Response('ok', { status: 200 });
      const request = new Request('https://example.com', {
        headers: { Origin: 'https://store.com' },
      });
      const result = withCors(response, request);
      expect(result.headers.get('Access-Control-Allow-Origin')).toBe('https://store.com');
    });
  });

  describe('createTextStreamResponse', () => {
    it('returns a Response with text/plain content type', () => {
      const response = createTextStreamResponse('Hello');
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    });

    it('includes extra headers when provided', () => {
      const response = createTextStreamResponse('Hello', { 'X-Custom': 'value' });
      expect(response.headers.get('X-Custom')).toBe('value');
    });

    it('returns a streaming response body', () => {
      const response = createTextStreamResponse('Test');
      expect(response.body).toBeDefined();
    });
  });
});
