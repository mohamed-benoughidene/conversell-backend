/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll } from 'vitest';
import { api, internal } from './_generated/api';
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

describe('Messages Module', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  async function createSession(sessionId: string, storeId = 'store-1') {
    return t.mutation(api.sessions.upsertSession, {
      sessionId,
      storeId,
      pageUrl: 'https://store.com/product/test',
      referrer: '',
      userAgent: 'test',
    });
  }

  describe('insertMessage', () => {
    it('stores a message in the messages table', async () => {
      await createSession('msg-insert-1');
      const ts = Date.now();

      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'msg-insert-1',
        storeId: 'store-1',
        role: 'visitor',
        content: 'Hello, I need help',
        timestamp: ts,
      });

      const result = await t.query(api.messages.listBySession, {
        sessionId: 'msg-insert-1',
        storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });

      expect(result.page.length).toBe(1);
      expect(result.page[0].content).toBe('Hello, I need help');
      expect(result.page[0].role).toBe('visitor');
    });

    it('stores agent messages with optional fields', async () => {
      await createSession('msg-insert-2');
      const ts = Date.now();

      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'msg-insert-2',
        storeId: 'store-1',
        role: 'agent',
        content: 'How can I help you?',
        timestamp: ts,
        intent: 'neutral_browse',
        thought: 'Visitor needs assistance',
      });

      const result = await t.query(api.messages.listBySession, {
        sessionId: 'msg-insert-2',
        storeId: 'store-1',
        paginationOpts: { numItems: 100, cursor: null },
      });

      expect(result.page.length).toBe(1);
      expect(result.page[0].intent).toBe('neutral_browse');
    });
  });

  describe('listBySession', () => {
    it('paginates messages correctly', async () => {
      await createSession('msg-pagination-1');

      for (let i = 0; i < 5; i++) {
        await t.mutation(internal.messages.insertMessage, {
          sessionId: 'msg-pagination-1',
          storeId: 'store-1',
          role: 'visitor',
          content: `Message ${i}`,
          timestamp: Date.now() + i,
        });
      }

      const page1 = await t.query(api.messages.listBySession, {
        sessionId: 'msg-pagination-1',
        storeId: 'store-1',
        paginationOpts: { numItems: 3, cursor: null },
      });

      expect(page1.page.length).toBe(3);
      expect(page1.isDone).toBe(false);
    });
  });
});

describe('Message export and format utilities', () => {
  describe('exportTranscriptCsv row format', () => {
    function buildCsvRow(msg: { timestamp: number; role: string; content: string; intent?: string }): string {
      const timestamp = new Date(msg.timestamp).toISOString();
      const sanitized = msg.content.replace(/^\s+/, '').replace(/^[=+\-@]/, "'$&");
      const content = `"${sanitized.replace(/"/g, '""')}"`;
      const intent = msg.intent || '';
      return `${timestamp},${msg.role},${content},${intent}`;
    }

    it('formats CSV row correctly', () => {
      const row = buildCsvRow({
        timestamp: 1700000000000,
        role: 'visitor',
        content: 'Hello, world!',
        intent: 'buying_signal',
      });
      expect(row).toContain(',visitor,');
      expect(row).toContain('Hello, world!');
      expect(row).toContain('buying_signal');
    });

    it('escapes double quotes in content', () => {
      const row = buildCsvRow({
        timestamp: 1700000000000,
        role: 'agent',
        content: 'He said "hello"',
      });
      expect(row).toContain('""hello""');
    });

    it('sanitizes content starting with =', () => {
      const row = buildCsvRow({
        timestamp: 1700000000000,
        role: 'agent',
        content: '=SUM(A1:A10)',
      });
      expect(row).toContain("'=SUM");
    });

    it('sanitizes content starting with -', () => {
      const row = buildCsvRow({
        timestamp: 1700000000000,
        role: 'agent',
        content: '-alert(1)',
      });
      expect(row).toContain("'-alert");
    });

    it('uses empty intent when not provided', () => {
      const row = buildCsvRow({
        timestamp: 1700000000000,
        role: 'visitor',
        content: 'Hi',
      });
      expect(row.endsWith(',')).toBe(true);
    });
  });

  describe('searchTranscripts logic', () => {
    function searchMessages(
      messages: Array<{ sessionId: string; content: string; timestamp: number }>,
      keyword: string
    ) {
      const matchingSessionIds = new Map<string, { matchCount: number; firstMatchTimestamp: number }>();

      for (const msg of messages) {
        if (msg.content.toLowerCase().includes(keyword.toLowerCase())) {
          const existing = matchingSessionIds.get(msg.sessionId);
          if (existing) {
            existing.matchCount++;
            if (msg.timestamp < existing.firstMatchTimestamp) {
              existing.firstMatchTimestamp = msg.timestamp;
            }
          } else {
            matchingSessionIds.set(msg.sessionId, { matchCount: 1, firstMatchTimestamp: msg.timestamp });
          }
        }
      }

      return matchingSessionIds;
    }

    it('finds matching messages by keyword', () => {
      const messages = [
        { sessionId: 's1', content: 'I need help with my order', timestamp: 100 },
        { sessionId: 's2', content: 'What is the price?', timestamp: 200 },
        { sessionId: 's1', content: 'My order status', timestamp: 300 },
      ];

      const results = searchMessages(messages, 'order');
      expect(results.size).toBe(1);
      expect(results.get('s1')!.matchCount).toBe(2);
    });

    it('is case-insensitive', () => {
      const messages = [
        { sessionId: 's1', content: 'Order status', timestamp: 100 },
      ];
      const results = searchMessages(messages, 'order');
      expect(results.size).toBe(1);
    });

    it('returns empty map when no matches', () => {
      const messages = [
        { sessionId: 's1', content: 'Hello', timestamp: 100 },
      ];
      const results = searchMessages(messages, 'xyz');
      expect(results.size).toBe(0);
    });
  });

  describe('listSessions outcome mapping', () => {
    function getOutcome(s: { orderId?: string | null; state: string }): string {
      return s.orderId ? 'converted'
        : s.state === 'resolved' ? 'resolved'
        : s.state === 'dismissed' ? 'dismissed'
        : s.state;
    }

    it('maps orderId to converted', () => {
      expect(getOutcome({ orderId: '123', state: 'active' })).toBe('converted');
    });

    it('maps resolved state', () => {
      expect(getOutcome({ state: 'resolved' })).toBe('resolved');
    });

    it('maps dismissed state', () => {
      expect(getOutcome({ state: 'dismissed' })).toBe('dismissed');
    });

    it('maps active state', () => {
      expect(getOutcome({ state: 'active' })).toBe('active');
    });

    it('maps idle state', () => {
      expect(getOutcome({ state: 'idle' })).toBe('idle');
    });
  });

  describe('listSessions filtering logic', () => {
    function applyFilters(
      sessions: Array<{ createdAt: number; state: string; leadScore?: { total: number }; hasFlaggedMessages?: boolean; hasUncertainMessages?: boolean }>,
      filters?: { dateFrom?: number; dateTo?: number; state?: string; leadScoreMin?: number; leadScoreMax?: number; flaggedOnly?: boolean; uncertainOnly?: boolean }
    ) {
      let filtered = sessions;
      if (!filters) return filtered;
      const { dateFrom, dateTo, state, leadScoreMin, leadScoreMax, flaggedOnly, uncertainOnly } = filters;
      if (dateFrom) filtered = filtered.filter(s => s.createdAt >= dateFrom);
      if (dateTo) filtered = filtered.filter(s => s.createdAt <= dateTo);
      if (state) filtered = filtered.filter(s => s.state === state);
      if (leadScoreMin !== undefined) filtered = filtered.filter(s => (s.leadScore?.total ?? 0) >= leadScoreMin);
      if (leadScoreMax !== undefined) filtered = filtered.filter(s => (s.leadScore?.total ?? 0) <= leadScoreMax);
      if (flaggedOnly) filtered = filtered.filter(s => s.hasFlaggedMessages);
      if (uncertainOnly) filtered = filtered.filter(s => s.hasUncertainMessages);
      return filtered;
    }

    const mockSessions = [
      { createdAt: 100, state: 'active', leadScore: { total: 50 }, hasFlaggedMessages: false, hasUncertainMessages: true },
      { createdAt: 200, state: 'dismissed', leadScore: { total: 30 }, hasFlaggedMessages: true, hasUncertainMessages: false },
      { createdAt: 300, state: 'resolved', leadScore: { total: 80 }, hasFlaggedMessages: false, hasUncertainMessages: false },
    ];

    it('filters by state', () => {
      expect(applyFilters(mockSessions, { state: 'active' })).toHaveLength(1);
      expect(applyFilters(mockSessions, { state: 'dismissed' })).toHaveLength(1);
    });

    it('filters by date range', () => {
      expect(applyFilters(mockSessions, { dateFrom: 150 })).toHaveLength(2);
      expect(applyFilters(mockSessions, { dateTo: 150 })).toHaveLength(1);
    });

    it('filters by lead score min', () => {
      expect(applyFilters(mockSessions, { leadScoreMin: 40 })).toHaveLength(2);
    });

    it('filters by lead score max', () => {
      expect(applyFilters(mockSessions, { leadScoreMax: 40 })).toHaveLength(1);
    });

    it('filters flagged only', () => {
      expect(applyFilters(mockSessions, { flaggedOnly: true })).toHaveLength(1);
    });

    it('filters uncertain only', () => {
      expect(applyFilters(mockSessions, { uncertainOnly: true })).toHaveLength(1);
    });

    it('combines multiple filters', () => {
      const result = applyFilters(mockSessions, { state: 'active', leadScoreMin: 40 });
      expect(result).toHaveLength(1);
    });

    it('returns all sessions with no filters', () => {
      expect(applyFilters(mockSessions)).toHaveLength(3);
    });
  });

  describe('listUncertainSessions logic', () => {
    function groupUncertainBySession(
      messages: Array<{ sessionId: string; hasUncertainty?: boolean; uncertaintyReasons?: string[]; timestamp: number }>
    ) {
      const uncertainMessages = messages.filter(m => m.hasUncertainty === true);
      const bySession = new Map<string, { count: number; reasons: Map<string, number>; createdAt: number }>();

      for (const msg of uncertainMessages) {
        const existing = bySession.get(msg.sessionId) || { count: 0, reasons: new Map(), createdAt: 0 };
        existing.count++;
        if (msg.uncertaintyReasons) {
          for (const reason of msg.uncertaintyReasons) {
            existing.reasons.set(reason, (existing.reasons.get(reason) || 0) + 1);
          }
        }
        if (msg.timestamp > existing.createdAt) {
          existing.createdAt = msg.timestamp;
        }
        bySession.set(msg.sessionId, existing);
      }
      return bySession;
    }

    it('groups uncertain messages by session', () => {
      const msgs = [
        { sessionId: 's1', hasUncertainty: true, uncertaintyReasons: ['keyword_match'], timestamp: 100 },
        { sessionId: 's1', hasUncertainty: true, uncertaintyReasons: ['low_rag_similarity'], timestamp: 200 },
        { sessionId: 's2', hasUncertainty: true, uncertaintyReasons: ['keyword_match'], timestamp: 150 },
      ];
      const grouped = groupUncertainBySession(msgs);
      expect(grouped.size).toBe(2);
      expect(grouped.get('s1')!.count).toBe(2);
      expect(grouped.get('s2')!.count).toBe(1);
    });

    it('filters out non-uncertain messages', () => {
      const msgs = [
        { sessionId: 's1', hasUncertainty: true, timestamp: 100 },
        { sessionId: 's1', hasUncertainty: false, timestamp: 200 },
      ];
      const grouped = groupUncertainBySession(msgs);
      expect(grouped.size).toBe(1);
    });
  });

  describe('CSV export sanitization', () => {
    function buildCsvField(content: string): string {
      const sanitized = content.replace(/^\s+/, '').replace(/^[=+\-@]/, "'$&");
      return `"${sanitized.replace(/"/g, '""')}"`;
    }

    it('escapes double quotes', () => {
      expect(buildCsvField('He said "hello"')).toBe('"He said ""hello"""');
    });

    it('prevents CSV injection for = prefix', () => {
      const result = buildCsvField('=SUM(A1:A10)');
      expect(result).toContain("'=SUM(A1:A10)");
    });

    it('prevents CSV injection for - prefix', () => {
      const result = buildCsvField('-2+5');
      expect(result).toContain("'-2+5");
    });

    it('prevents CSV injection for + prefix', () => {
      const result = buildCsvField('+cmd|dir');
      expect(result).toContain("'+cmd|dir");
    });

    it('prevents CSV injection for @ prefix', () => {
      const result = buildCsvField('@some formula');
      expect(result).toContain("'@some formula");
    });

    it('handles normal content without injection', () => {
      expect(buildCsvField('Hello')).toBe('"Hello"');
    });
  });
});
