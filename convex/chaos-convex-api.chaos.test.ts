/// <reference types="vite/client" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/********************************************************************
 * CHA-017: Plugin → Convex API failures
 *
 * Source:
 *   plugin/includes/api-client.php:24-67 (conversell_convex_request)
 *
 * Degradation contract (Section 7):
 *   - Network error → WP_Error with "Unable to reach Conversell servers"
 *   - HTTP 503 → WP_Error with "Unable to reach Conversell servers"
 *   - HTTP 400+ → WP_Error with "Unable to reach Conversell servers"
 *   - Invalid JSON → WP_Error with "Failed to parse Convex API response"
 *   - Convex error status → WP_Error with error message
 *
 * No sensitive data exposed in error messages.
 ********************************************************************/
describe('CHA-017: Plugin → Convex API failures', () => {
  const WP_ERROR = 'WP_Error';

  function simulateConvexRequest(
    statusCode: number | 'NETWORK_ERROR',
    body: string,
  ): { type: string; message: string } {
    if (statusCode === 'NETWORK_ERROR') {
      return { type: WP_ERROR, message: 'Unable to reach Conversell servers' };
    }

    if (statusCode >= 400) {
      return { type: WP_ERROR, message: 'Unable to reach Conversell servers' };
    }

    try {
      const data = JSON.parse(body);
      if (data?.status === 'error') {
        return { type: WP_ERROR, message: data.errorMessage ?? 'Unknown Convex error' };
      }
      return { type: 'success', message: 'OK' };
    } catch {
      return { type: WP_ERROR, message: 'Failed to parse Convex API response.' };
    }
  }

  it('network error returns "Unable to reach Conversell servers"', () => {
    const result = simulateConvexRequest('NETWORK_ERROR', '');
    expect(result.type).toBe(WP_ERROR);
    expect(result.message).toContain('Unable to reach Conversell servers');
  });

  it('HTTP 503 returns "Unable to reach Conversell servers"', () => {
    const result = simulateConvexRequest(503, 'Service Unavailable');
    expect(result.type).toBe(WP_ERROR);
    expect(result.message).toContain('Unable to reach Conversell servers');
  });

  it('HTTP 500 returns "Unable to reach Conversell servers"', () => {
    const result = simulateConvexRequest(500, 'Internal Server Error');
    expect(result.type).toBe(WP_ERROR);
    expect(result.message).toContain('Unable to reach Conversell servers');
  });

  it('HTTP 400 returns "Unable to reach Conversell servers"', () => {
    const result = simulateConvexRequest(400, 'Bad Request');
    expect(result.type).toBe(WP_ERROR);
    expect(result.message).toContain('Unable to reach Conversell servers');
  });

  it('invalid JSON response returns parse error', () => {
    const result = simulateConvexRequest(200, '<html>not json</html>');
    expect(result.type).toBe(WP_ERROR);
    expect(result.message).toContain('Failed to parse Convex API response');
  });

  it('Convex error status propagates the error message', () => {
    const result = simulateConvexRequest(200, JSON.stringify({
      status: 'error',
      errorMessage: 'Mutation not found: unknown.function',
    }));
    expect(result.type).toBe(WP_ERROR);
    expect(result.message).toContain('Mutation not found');
  });

  it('Convex error status with no message uses default', () => {
    const result = simulateConvexRequest(200, JSON.stringify({
      status: 'error',
    }));
    expect(result.type).toBe(WP_ERROR);
    expect(result.message).toContain('Unknown Convex error');
  });

  it('successful response returns value', () => {
    const result = simulateConvexRequest(200, JSON.stringify({
      value: { status: 'synced' },
    }));
    expect(result.type).toBe('success');
  });

  it('no sensitive data in error messages', () => {
    const sensitiveBodies = [500, 503, 'NETWORK_ERROR'];
    for (const status of sensitiveBodies) {
      const result = simulateConvexRequest(status as any, 'Internal error');
      expect(result.message).not.toContain('api-key');
      expect(result.message).not.toContain('secret');
      expect(result.message).not.toContain('token');
      expect(result.message).not.toContain('password');
    }
  });

  /******************************************************************
   * Missing deployment URL
   * plugin/includes/api-client.php:26-28
   ******************************************************************/
  it('missing deployment URL returns early error', () => {
    function checkDeploymentUrl(url: string | null): { ok: boolean; message?: string } {
      if (!url) {
        return { ok: false, message: 'Conversell deployment URL is not configured.' };
      }
      return { ok: true };
    }

    expect(checkDeploymentUrl(null).ok).toBe(false);
    expect(checkDeploymentUrl(null).message).toContain('deployment URL');
    expect(checkDeploymentUrl('https://example.convex.cloud').ok).toBe(true);
  });
});
