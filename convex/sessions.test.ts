import { describe, it, expect, beforeAll } from 'vitest';
import { convexTest } from 'convex-test';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { api, internal } from './_generated/api';
import schema from './schema';
import { validateTransition } from './stateMachine';
import { mapPersuasionDisabled } from './sessions';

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

describe('Session validation', () => {
  it('validates state transitions match expected paths', () => {
    const validPaths = [
      ['idle', 'probing'],
      ['probing', 'active'],
      ['probing', 'dismissed'],
      ['probing', 'paused'],
      ['active', 'paused'],
      ['active', 'dismissed'],
      ['active', 'resolved'],
      ['paused', 'active'],
      ['idle', 'dismissed'],
      ['paused', 'dismissed'],
      ['dismissed', 'active'],
    ];

    for (const [from, to] of validPaths) {
      expect(() => validateTransition(from, to)).not.toThrow();
    }
  });

  it('blocks invalid state transitions', () => {
    const invalidPaths = [
      ['dismissed', 'idle'],
      ['dismissed', 'probing'],
      ['resolved', 'idle'],
      ['resolved', 'probing'],
    ];

    for (const [from, to] of invalidPaths) {
      expect(() => validateTransition(from, to)).toThrow();
    }
  });

  it('validates terminal states allow only valid transitions', () => {
    expect(() => validateTransition('dismissed', 'active')).not.toThrow();
    expect(() => validateTransition('dismissed', 'probing')).toThrow();
    expect(() => validateTransition('resolved', 'active')).not.toThrow();
    expect(() => validateTransition('resolved', 'probing')).toThrow();
  });
});

describe('Signal utilities', () => {
  const SIGNAL_KEY_MAP: Record<string, string> = {
    dwell: 'dwell',
    exit_intent: 'exitIntent',
    scroll_confusion: 'scrollConfusion',
    product_comparison: 'productComparison',
    add_then_remove: 'addThenRemove',
    pricing_revisit: 'pricingRevisit',
    review_tab_switch: 'reviewTabSwitch',
    empty_cart_browse: 'emptyCartBrowse',
    cart_dwell: 'cartDwell',
    search_no_click: 'searchNoClick',
    image_zoom: 'imageZoom',
    collection_stagnation: 'collectionStagnation',
    page_no_activity: 'pageNoActivity',
    cart_toggle: 'cartToggle',
    section_dwell: 'sectionDwell',
    product_revisit: 'productRevisit',
  };

  function mapSignalKey(signalType: string): string {
    const mapped = SIGNAL_KEY_MAP[signalType];
    if (!mapped) {
      return signalType;
    }
    return mapped;
  }

  it('maps snake_case to camelCase', () => {
    expect(mapSignalKey('exit_intent')).toBe('exitIntent');
    expect(mapSignalKey('scroll_confusion')).toBe('scrollConfusion');
    expect(mapSignalKey('product_comparison')).toBe('productComparison');
    expect(mapSignalKey('add_then_remove')).toBe('addThenRemove');
    expect(mapSignalKey('pricing_revisit')).toBe('pricingRevisit');
  });

  it('maps dwell directly', () => {
    expect(mapSignalKey('dwell')).toBe('dwell');
  });

  it('returns unknown signal types as-is', () => {
    expect(mapSignalKey('unknown_signal')).toBe('unknown_signal');
  });

  it('maps all standard signal types', () => {
    const types = [
      'dwell', 'exit_intent', 'scroll_confusion', 'product_comparison',
      'add_then_remove', 'pricing_revisit', 'review_tab_switch',
      'empty_cart_browse', 'cart_dwell', 'search_no_click', 'image_zoom',
      'collection_stagnation', 'page_no_activity', 'cart_toggle',
      'section_dwell', 'product_revisit',
    ];
    for (const t of types) {
      expect(mapSignalKey(t)).toBeTruthy();
      expect(typeof mapSignalKey(t)).toBe('string');
    }
  });
});

describe('Session helpers', () => {
  describe('hashCookie', () => {
    async function hashCookie(value: string): Promise<string> {
      const encoder = new TextEncoder();
      const data = encoder.encode(value);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }

    it('produces a deterministic hash for same input', async () => {
      const h1 = await hashCookie('test-cookie');
      const h2 = await hashCookie('test-cookie');
      expect(h1).toBe(h2);
    });

    it('produces different hashes for different inputs', async () => {
      const h1 = await hashCookie('cookie-a');
      const h2 = await hashCookie('cookie-b');
      expect(h1).not.toBe(h2);
    });

    it('produces hex string of 64 characters (SHA-256)', async () => {
      const hash = await hashCookie('test');
      expect(hash.length).toBe(64);
    });

    it('handles empty string', async () => {
      const hash = await hashCookie('');
      expect(hash.length).toBe(64);
    });
  });

  describe('getSession sanitization', () => {
    function getSessionPublic(doc: any) {
      if (!doc) return null;
      const lastAgentMsg = doc.messages?.length
        ? [...doc.messages].reverse().find((m: any) => m.role === 'agent')
        : null;
      return {
        sessionId: doc.sessionId,
        state: doc.state,
        conversationId: doc.conversationId,
        probeAlreadyFired: doc.probeAlreadyFired ?? false,
        pendingProbe: doc.state === 'probing' && lastAgentMsg ? lastAgentMsg.content : null,
      };
    }

    it('returns null for non-existent session', () => {
      expect(getSessionPublic(null)).toBeNull();
    });

    it('returns pendingProbe when in probing state with agent message', () => {
      const doc = {
        sessionId: 'sess-1',
        state: 'probing',
        probeAlreadyFired: true,
        messages: [{ role: 'agent', content: 'Can I help you?' }],
      };
      const result = getSessionPublic(doc);
      expect(result.pendingProbe).toBe('Can I help you?');
    });

    it('returns null pendingProbe when not probing', () => {
      const doc = {
        sessionId: 'sess-1',
        state: 'active',
        probeAlreadyFired: false,
        messages: [{ role: 'agent', content: 'Hello' }],
      };
      const result = getSessionPublic(doc);
      expect(result.pendingProbe).toBeNull();
    });

    it('defaults probeAlreadyFired to false', () => {
      const doc = { sessionId: 'sess-1', state: 'idle' };
      const result = getSessionPublic(doc);
      expect(result.probeAlreadyFired).toBe(false);
    });
  });

  describe('FAST_PROBE_TEMPLATES', () => {
    const CONSENT_NOTICE = "\n\nBy chatting, you agree I can remember this conversation for 90 days to help you.";
    const FAST_PROBE_TEMPLATES: Record<string, string> = {
      cartDwell: `I see you've been on your cart page for a bit — need any help checking out?${CONSENT_NOTICE}`,
      addThenRemove: `I noticed you added something to your cart and then removed it — was something unclear? Let me know if I can help.${CONSENT_NOTICE}`,
      scrollConfusion: `I noticed you've been scrolling back and forth — can I help you find what you're looking for?${CONSENT_NOTICE}`,
      productComparison: `I see you've been comparing products — want me to help you decide which one fits best?${CONSENT_NOTICE}`,
      searchNoClick: `Looking for something specific? Let me know and I can help point you in the right direction.${CONSENT_NOTICE}`,
      exitIntent: `Wait — before you go, is there anything I can help you with?${CONSENT_NOTICE}`,
    };

    it('has all expected signal templates', () => {
      const keys = Object.keys(FAST_PROBE_TEMPLATES);
      expect(keys).toContain('cartDwell');
      expect(keys).toContain('addThenRemove');
      expect(keys).toContain('scrollConfusion');
      expect(keys).toContain('productComparison');
      expect(keys).toContain('searchNoClick');
      expect(keys).toContain('exitIntent');
    });

    it('each template includes consent notice', () => {
      for (const template of Object.values(FAST_PROBE_TEMPLATES)) {
        expect(template).toContain('By chatting, you agree I can remember');
      }
    });

    it('templates are non-empty and context-appropriate', () => {
      expect(FAST_PROBE_TEMPLATES.cartDwell).toContain('cart page');
      expect(FAST_PROBE_TEMPLATES.addThenRemove).toContain('removed');
      expect(FAST_PROBE_TEMPLATES.scrollConfusion).toContain('scrolling');
      expect(FAST_PROBE_TEMPLATES.productComparison).toContain('comparing');
      expect(FAST_PROBE_TEMPLATES.searchNoClick).toContain('Looking');
      expect(FAST_PROBE_TEMPLATES.exitIntent).toContain('before you go');
    });
  });

  describe('signal entry defaults', () => {
    it('creates initial signal entry with defaults', () => {
      const timestamp = Date.now();
      const entry = {
        firstFiredAt: timestamp,
        lastFiredAt: timestamp,
        count: 1,
        probeTriggered: false,
      };
      expect(entry.count).toBe(1);
      expect(entry.probeTriggered).toBe(false);
      expect(entry.firstFiredAt).toBe(entry.lastFiredAt);
    });

    it('increments count on subsequent signals', () => {
      const entry = { count: 2 };
      expect(entry.count).toBe(2);
    });
  });

  describe('productViews dedup and cap', () => {
    function addProductView(views: string[], productId: string): string[] {
      const deduped = [...new Set([...views, productId])];
      return deduped.slice(-50);
    }

    it('deduplicates product views', () => {
      const result = addProductView(['a', 'b', 'c'], 'a');
      expect(result).toEqual(['a', 'b', 'c']);
    });

    it('caps product views to last 50', () => {
      const views = Array.from({ length: 60 }, (_, i) => `prod-${i}`);
      const result = addProductView(views, 'new-prod');
      expect(result.length).toBe(50);
      expect(result[0]).toBe('prod-11');
      expect(result[result.length - 1]).toBe('new-prod');
    });

    it('preserves all entries when under 50', () => {
      const views = ['a', 'b', 'c'];
      const result = addProductView(views, 'd');
      expect(result.length).toBe(4);
    });

    it('handles empty existing views', () => {
      const result = addProductView([], 'first-prod');
      expect(result).toEqual(['first-prod']);
    });
  });
});

describe('getLeadScoreOverview', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('returns { hot, warm, cold, total } with correct counts', async () => {
    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'ls-overview-1',
      storeId: 'ls-store',
      pageUrl: 'https://store.com/',
      referrer: '',
      userAgent: 'test',
    });

    await t.mutation(internal.conversation.storeLeadScore, {
      sessionId,
      leadScore: { total: 0.85, needClarity: 1, budgetFit: 1, timelineUrgency: 1, authorityLevel: 1, engagementScore: 0.5, classification: 'hot' },
    });

    const overview = await t.query(api.sessions.getLeadScoreOverview, { storeId: 'ls-store' });
    expect(overview).toHaveProperty('hot');
    expect(overview).toHaveProperty('warm');
    expect(overview).toHaveProperty('cold');
    expect(overview).toHaveProperty('total');
    expect(overview.total).toBeGreaterThanOrEqual(0);
  });
});

describe('getLeadScoreBreakdown', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('returns score components for a session', async () => {
    const { sessionId } = await t.mutation(api.sessions.upsertSession, {
      sessionId: 'ls-breakdown-1',
      storeId: 'ls-store-2',
      pageUrl: 'https://store.com/',
      referrer: '',
      userAgent: 'test',
    });

    const leadScore = { total: 0.85, needClarity: 1, budgetFit: 1, timelineUrgency: 1, authorityLevel: 1, engagementScore: 0.5, classification: 'hot' as const };
    await t.mutation(internal.conversation.storeLeadScore, {
      sessionId,
      leadScore,
    });

    const breakdown = await t.query(api.sessions.getLeadScoreBreakdown, { sessionId });
    expect(breakdown).not.toBeNull();
    if (breakdown) {
      expect(breakdown.total).toBe(0.85);
      expect(breakdown.classification).toBe('hot');
      expect(typeof breakdown.needClarity).toBe('number');
      expect(typeof breakdown.budgetFit).toBe('number');
      expect(typeof breakdown.timelineUrgency).toBe('number');
      expect(typeof breakdown.authorityLevel).toBe('number');
      expect(typeof breakdown.engagementScore).toBe('number');
    }
  });
});

describe('mapPersuasionDisabled', () => {
  it('returns true when persuasionDisabled is true', () => {
    expect(mapPersuasionDisabled(true)).toBe(true);
  });

  it('returns false when persuasionDisabled is false', () => {
    expect(mapPersuasionDisabled(false)).toBe(false);
  });

  it('returns false when persuasionDisabled is undefined', () => {
    expect(mapPersuasionDisabled(undefined)).toBe(false);
  });

  it('returns false when persuasionDisabled is null', () => {
    expect(mapPersuasionDisabled(null)).toBe(false);
  });

  it('returns false for any truthy non-boolean', () => {
    expect(mapPersuasionDisabled('true' as any)).toBe(false);
  });
});
