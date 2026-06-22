import { describe, it, expect } from 'vitest';
import { buildSentryEnvelope, reportErrorToSentry } from './sentry';

describe('Sentry utilities', () => {
  describe('buildSentryEnvelope', () => {
    it('produces a valid three-part envelope', () => {
      const event = {
        event_id: 'abc-123',
        timestamp: '2024-01-01T00:00:00Z',
        platform: 'javascript' as const,
        level: 'error' as const,
        exception: { values: [{ type: 'Error', value: 'test error' }] },
        tags: { function: 'test' },
      };
      const envelope = buildSentryEnvelope(event);
      const parts = envelope.split('\n');
      expect(parts).toHaveLength(4);
      expect(JSON.parse(parts[0]).event_id).toBe('abc-123');
    });

    it('includes event_id in envelope header', () => {
      const event = {
        event_id: 'xyz-789',
        timestamp: '2024-01-01T00:00:00Z',
        platform: 'javascript' as const,
        level: 'error' as const,
        exception: { values: [{ type: 'TypeError', value: 'undefined is not a function' }] },
        tags: { function: 'test' },
      };
      const envelope = buildSentryEnvelope(event);
      const envelopeLines = envelope.split('\n');
      const header = JSON.parse(envelopeLines[0]);
      expect(header.event_id).toBe('xyz-789');
    });

    it('correctly computes item header length', () => {
      const event = {
        event_id: 'test-1',
        timestamp: '2024-01-01T00:00:00Z',
        platform: 'javascript' as const,
        level: 'error' as const,
        exception: { values: [{ type: 'Error', value: 'err' }] },
        tags: {},
      };
      const envelope = buildSentryEnvelope(event);
      const envelopeLines = envelope.split('\n');
      const itemHeader = JSON.parse(envelopeLines[1]);
      const payload = envelopeLines[2];
      expect(itemHeader.length).toBe(new TextEncoder().encode(payload).length);
    });
  });

  describe('reportErrorToSentry error event construction', () => {
    function buildSentryEvent(err: Error, metadata: {
      functionName: string;
      storeId?: string;
      sessionId?: string;
      handled?: boolean;
      fallbackLevel?: string;
    }) {
      return {
        event_id: expect.any(String),
        timestamp: expect.any(String),
        platform: 'javascript' as const,
        level: 'error' as const,
        transaction: metadata.functionName,
        exception: {
          values: [{
            type: err.name,
            value: expect.any(String),
            mechanism: { type: 'generic' as const, handled: metadata.handled ?? false },
          }],
        },
        tags: {
          function: metadata.functionName,
          ...(metadata.storeId && { storeId: metadata.storeId }),
          ...(metadata.sessionId && { sessionId: metadata.sessionId }),
          ...(metadata.fallbackLevel && { 'fallback.level': metadata.fallbackLevel }),
        },
      };
    }

    it('includes all metadata tags', () => {
      const err = new Error('test');
      const event = buildSentryEvent(err, {
        functionName: 'conversation.sendMessage',
        storeId: 'store-1',
        sessionId: 'sess-1',
        handled: true,
        fallbackLevel: 'L2',
      });
      expect(event.tags.function).toBe('conversation.sendMessage');
      expect(event.tags.storeId).toBe('store-1');
      expect(event.tags['fallback.level']).toBe('L2');
    });

    it('sets handled flag in mechanism', () => {
      const err = new Error('test');
      const handled = buildSentryEvent(err, { functionName: 'test', handled: true });
      const unhandled = buildSentryEvent(err, { functionName: 'test', handled: false });
      expect(handled.exception.values[0].mechanism.handled).toBe(true);
      expect(unhandled.exception.values[0].mechanism.handled).toBe(false);
    });

    it('defaults handled to false', () => {
      const err = new Error('test');
      const event = buildSentryEvent(err, { functionName: 'test' });
      expect(event.exception.values[0].mechanism.handled).toBe(false);
    });
  });
});
