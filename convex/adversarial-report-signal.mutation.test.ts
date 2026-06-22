/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const rateLimiterSchema = defineSchema({
  rateLimits: defineTable({
    name: v.string(),
    key: v.optional(v.string()),
    shard: v.number(),
    value: v.number(),
    ts: v.number(),
  }).index('name', ['name', 'key', 'shard']),
});

const modules = import.meta.glob('./**/*.ts');
const rateLimiterModules = import.meta.glob('../node_modules/@convex-dev/rate-limiter/dist/component/**/*.js');

describe('reportSignal — adversarial inputs (ADV-001 through ADV-006, ADV-009, ADV-010)', () => {
  let t: ReturnType<typeof convexTest>;
  let sessionId: string;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));

    const result = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'adversarial-session-1',
      storeId: 'store-1',
      pageUrl: 'https://store.com/product/shoes',
      referrer: '',
      userAgent: 'test',
    });
    sessionId = (result as any).sessionId;
  });

  describe('signalType adversarial inputs (ADV-009)', () => {
    it('rejects uppercase signalType "DWELL"', async () => {
      // signalTypeValidator is v.union of 21 literals — "DWELL" is not one of them
      await expect(t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'DWELL' as any,
        metadata: {},
      })).rejects.toThrow();
    });

    it('rejects signalType with trailing space "dwell "', async () => {
      await expect(t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell ' as any,
        metadata: {},
      })).rejects.toThrow();
    });

    it('rejects signalType with zero-width space', async () => {
      await expect(t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: '\u200Bdwell' as any,
        metadata: {},
      })).rejects.toThrow();
    });

    it('rejects fullwidth signalType', async () => {
      await expect(t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'ｄｗｅｌｌ' as any,
        metadata: {},
      })).rejects.toThrow();
    });

    it('rejects random garbage signalType', async () => {
      await expect(t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'random_garbage' as any,
        metadata: {},
      })).rejects.toThrow();
    });

    it('rejects empty string signalType', async () => {
      await expect(t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: '' as any,
        metadata: {},
      })).rejects.toThrow();
    });

    it('rejects whitespace-only signalType', async () => {
      await expect(t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: '   ' as any,
        metadata: {},
      })).rejects.toThrow();
    });
  });

  describe('metadata adversarial inputs (ADV-001 through ADV-005)', () => {
    it('handles metadata = null without crashing', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: null as any,
      });
      expect(result).toBeDefined();
      // null is valid for v.optional(v.any()), handler uses args.metadata ?? {}
      // so null becomes {}
    });

    it('handles metadata = undefined without crashing', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: undefined,
      });
      expect(result).toBeDefined();
    });

    it('handles metadata = true (boolean)', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: true as any,
      });
      expect(result).toBeDefined();
      // true is an object in JS (typeof true === 'boolean'), metadata?.timestamp would be undefined
      // but accessing metadata?.pageContext on boolean is fine (returns undefined)
    });

    it('handles metadata = 42 (number)', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: 42 as any,
      });
      expect(result).toBeDefined();
    });

    it('handles metadata = "string" (primitive string)', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: 'hello' as any,
      });
      expect(result).toBeDefined();
    });

    it('handles metadata = [] (empty array)', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: [] as any,
      });
      expect(result).toBeDefined();
    });

    it('handles metadata = {} (empty object)', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: {},
      });
      expect(result).toBeDefined();
    });

    it('handles metadata with negative timestamp', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: { timestamp: -1 },
      });
      expect(result).toBeDefined();
    });

    it('handles metadata.pageContext = null', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: { pageContext: null },
      });
      expect(result).toBeDefined();
    });

    it('handles metadata.pageContext = {} (empty object)', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: { pageContext: {} },
      });
      expect(result).toBeDefined();
    });

    it('handles metadata.pageContext with undefined postid', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: { pageContext: { postid: undefined } },
      });
      expect(result).toBeDefined();
    });

    it('handles metadata.pageUrl as number (ADV-004)', async () => {
      // pageUrl is used in upsertSessionHeartbeat which expects string
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: { pageUrl: 123 as any },
      });
      expect(result).toBeDefined();
    });

    it('handles metadata.pageUrl as boolean (ADV-004)', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: { pageUrl: true as any },
      });
      expect(result).toBeDefined();
    });

    it('handles metadata.stale as string (ADV-001)', async () => {
      // stale="yes" should not crash schema validation on recordSessionSignal
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: { stale: 'yes' as any },
      });
      expect(result).toBeDefined();
    });

    it('handles metadata.pageContext as string (ADV-002)', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'dwell',
        metadata: { pageContext: 'wrong_type' as any },
      });
      expect(result).toBeDefined();
    });
  });

  describe('signalType mapping edge cases', () => {
    it('maps known snake_case types correctly', async () => {
      const result = await t.mutation(api.sessions.reportSignal, {
        sessionId,
        signalType: 'exit_intent',
        metadata: { pageUrl: 'https://store.com' },
      });
      expect((result as any)?.success).toBe(true);
    });

    it('works with all 21 known signal types', async () => {
      const types = [
        'dwell', 'exit_intent', 'scroll_confusion', 'product_comparison',
        'add_then_remove', 'pricing_revisit', 'review_tab_switch', 'empty_cart_browse',
        'cart_dwell', 'search_no_click', 'image_zoom', 'collection_stagnation',
        'page_no_activity', 'cart_toggle', 'section_dwell', 'product_revisit',
        'content_dwell', 'scroll_smoothness', 'mouse_idle_burst', 'rage_click',
        'device_fingerprint',
      ];
      for (const signalType of types) {
        const result = await t.mutation(api.sessions.reportSignal, {
          sessionId,
          signalType: signalType as any,
          metadata: { pageUrl: 'https://store.com' },
        });
        expect(result).toBeDefined();
      }
    });
  });
});
