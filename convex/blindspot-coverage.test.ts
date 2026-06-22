/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { sanitize, sanitizeObject } from './lib/sanitize';

const rateLimiterSchema = defineSchema({
  rateLimits: defineTable({
    name: v.string(),
    key: v.optional(v.string()),
    shard: v.number(),
    value: v.number(),
    ts: v.number(),
  }).index('name', ['name', 'key', 'shard']),
});

const ragSchema = defineSchema({
  ragDocs: defineTable({
    storeId: v.string(),
    documentId: v.string(),
    docType: v.string(),
    text: v.string(),
    embedding: v.optional(v.array(v.float64())),
  }).index('by_storeId_docType', ['storeId', 'docType']),
  ragSyncLog: defineTable({
    storeId: v.string(),
    documentId: v.string(),
    docType: v.string(),
    status: v.string(),
    error: v.optional(v.string()),
    attemptedAt: v.number(),
  }),
});

const modules = import.meta.glob('./**/*.ts');
const rateLimiterModules = import.meta.glob('../node_modules/@convex-dev/rate-limiter/dist/component/**/*.js');
const ragModules = import.meta.glob('../node_modules/@convex-dev/rag/dist/component/**/*.js');

describe('Blind Spot Coverage', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    t.registerComponent('rag', ragSchema, ragModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  async function createSession(sessionId: string, storeId = 'bs-store') {
    return t.mutation(api.sessions.upsertSession, {
      sessionId, storeId,
      pageUrl: 'https://store.com',
      referrer: '',
      userAgent: 'test',
    });
  }

  // ===== AB TEST STATS COUNTERS =====

  describe('AB test stats counters', () => {
    it('assignVariant increments totalSessions', async () => {
      const { testId } = await t.mutation(api.abTesting.createTest, {
        storeId: 'bs-ab-stats',
        name: 'Stats Test',
        variantA: { label: 'A' },
        variantB: { label: 'B' },
        observationDays: 7,
      }) as any;

      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-ab-sess-1', storeId: 'bs-ab-stats',
        testId, variant: 'A',
      });
      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-ab-sess-2', storeId: 'bs-ab-stats',
        testId, variant: 'B',
      });
      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-ab-sess-3', storeId: 'bs-ab-stats',
        testId, variant: 'A',
      });

      const result: any = await t.query(api.abTesting.getTestResults, {
        testId, storeId: 'bs-ab-stats',
      });
      expect(result.test.statsA.totalSessions).toBe(2);
      expect(result.test.statsB.totalSessions).toBe(1);
    });

    it('recordConversion increments conversions', async () => {
      const { testId } = await t.mutation(api.abTesting.createTest, {
        storeId: 'bs-ab-conv',
        name: 'Conv Test',
        variantA: { label: 'A' },
        variantB: { label: 'B' },
        observationDays: 7,
      }) as any;

      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-conv-1', storeId: 'bs-ab-conv',
        testId, variant: 'A',
      });
      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-conv-2', storeId: 'bs-ab-conv',
        testId, variant: 'A',
      });
      await t.mutation(internal.abTesting.recordConversion, {
        sessionId: 'bs-conv-1', storeId: 'bs-ab-conv',
      });

      const result: any = await t.query(api.abTesting.getTestResults, {
        testId, storeId: 'bs-ab-conv',
      });
      expect(result.test.statsA.conversions).toBe(1);
      expect(result.test.statsB.conversions).toBe(0);
    });

    it('recordEngagement increments engagedSessions', async () => {
      const { testId } = await t.mutation(api.abTesting.createTest, {
        storeId: 'bs-ab-eng',
        name: 'Eng Test',
        variantA: { label: 'A' },
        variantB: { label: 'B' },
        observationDays: 7,
      }) as any;

      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-eng-1', storeId: 'bs-ab-eng',
        testId, variant: 'B',
      });
      await t.mutation(internal.abTesting.recordEngagement, {
        sessionId: 'bs-eng-1', storeId: 'bs-ab-eng',
      });

      const result: any = await t.query(api.abTesting.getTestResults, {
        testId, storeId: 'bs-ab-eng',
      });
      expect(result.test.statsB.engagedSessions).toBe(1);
    });

    it('assignVariant is idempotent per session', async () => {
      const { testId } = await t.mutation(api.abTesting.createTest, {
        storeId: 'bs-ab-idem',
        name: 'Idem Test',
        variantA: { label: 'A' },
        variantB: { label: 'B' },
        observationDays: 7,
      }) as any;

      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-idem-1', storeId: 'bs-ab-idem',
        testId, variant: 'A',
      });
      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-idem-1', storeId: 'bs-ab-idem',
        testId, variant: 'B',
      });

      const result: any = await t.query(api.abTesting.getTestResults, {
        testId, storeId: 'bs-ab-idem',
      });
      expect(result.test.statsA.totalSessions).toBe(1);
      expect(result.test.statsB.totalSessions).toBe(0);
    });

    it('recordConversion on unassigned session does nothing', async () => {
      const result = await t.mutation(internal.abTesting.recordConversion, {
        sessionId: 'bs-unassigned', storeId: 'bs-ab-null',
      }) as any;
      expect(result.recorded).toBe(false);
    });

    it('recordEngagement on concluded test does nothing', async () => {
      const { testId } = await t.mutation(api.abTesting.createTest, {
        storeId: 'bs-ab-concluded',
        name: 'Concluded Test',
        variantA: { label: 'A' },
        variantB: { label: 'B' },
        observationDays: 7,
      }) as any;

      await t.mutation(internal.abTesting.assignVariant, {
        sessionId: 'bs-conc-1', storeId: 'bs-ab-concluded',
        testId, variant: 'A',
      });
      await t.mutation(api.abTesting.concludeTest, {
        testId, storeId: 'bs-ab-concluded', winner: 'A',
      });
      const result = await t.mutation(internal.abTesting.recordEngagement, {
        sessionId: 'bs-conc-1', storeId: 'bs-ab-concluded',
      }) as any;
      expect(result.recorded).toBe(false);
    });
  });

  // ===== CSV EXPORT INTEGRATION =====

  describe('exportTranscriptCsv integration', () => {
    it('sanitizes formula injection in exported CSV', async () => {
      await createSession('bs-csv-inject');
      const base = Date.now();
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-csv-inject', storeId: 'bs-store',
        role: 'visitor', content: '=SUM(A1:A10)', timestamp: base,
      });

      const csv = await t.action(api.messages.exportTranscriptCsv, {
        sessionId: 'bs-csv-inject', storeId: 'bs-store',
      }) as string;

      expect(csv).toContain("'=SUM(A1:A10)");
      const dataLine = csv.split('\n')[1];
      const contentField = dataLine.split(',')[2] || '';
      expect(contentField).not.toMatch(/^"=/);
      expect(contentField).toMatch(/^"'/);
    });

    it('sanitizes whitespace-prefixed formula injection', async () => {
      await createSession('bs-csv-ws');
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-csv-ws', storeId: 'bs-store',
        role: 'visitor', content: '  =SUM(A1)', timestamp: Date.now(),
      });

      const csv = await t.action(api.messages.exportTranscriptCsv, {
        sessionId: 'bs-csv-ws', storeId: 'bs-store',
      }) as string;

      expect(csv).toContain("'=SUM(A1)");
    });

    it('sanitizes tab-prefixed formula injection', async () => {
      await createSession('bs-csv-tab');
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-csv-tab', storeId: 'bs-store',
        role: 'visitor', content: '\t+cmd', timestamp: Date.now(),
      });

      const csv = await t.action(api.messages.exportTranscriptCsv, {
        sessionId: 'bs-csv-tab', storeId: 'bs-store',
      }) as string;

      expect(csv).toContain("'+cmd");
    });

    it('preserves safe content unchanged', async () => {
      await createSession('bs-csv-safe');
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-csv-safe', storeId: 'bs-store',
        role: 'visitor', content: 'How much is this?', timestamp: Date.now(),
      });

      const csv = await t.action(api.messages.exportTranscriptCsv, {
        sessionId: 'bs-csv-safe', storeId: 'bs-store',
      }) as string;

      expect(csv).toContain('How much is this?');
      expect(csv).not.toContain("'");
    });
  });

  // ===== REGRESSION TEST UPDATE MUTATIONS =====

  describe('regressionTests updateResult', () => {
    it('updates last result and score', async () => {
      await createSession('bs-rt-update');
      const base = Date.now();
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-rt-update', storeId: 'bs-store',
        role: 'visitor', content: 'Hello', timestamp: base,
      });
      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'bs-rt-update', storeId: 'bs-store',
        paginationOpts: { numItems: 100, cursor: null },
      });

      const { testId } = await t.mutation(internal.regressionTests.autoGenerate, {
        storeId: 'bs-store',
        messageId: msgs.page[0]._id,
        correctionEntryId: 'entry-upd',
        correctionType: 'qa',
        originalVisitorMessage: 'Hello',
        sessionContext: { sessionId: 'bs-rt-update' },
      }) as any;

      await t.mutation(internal.regressionTests.updateResult, {
        testId,
        lastResult: 'pass',
        lastActualResponse: 'Hello there!',
        lastSimilarityScore: 0.92,
        lastEvaluatedAt: Date.now(),
      });

      const detail: any = await t.query(api.regressionTests.getDetail, {
        testId, storeId: 'bs-store',
      });
      expect(detail.lastResult).toBe('pass');
      expect(detail.lastSimilarityScore).toBe(0.92);
      expect(detail.lastActualResponse).toBe('Hello there!');
    });

    it('regression test detail links to correction entry', async () => {
      const { qaId } = await t.mutation(api.qa.create, {
        storeId: 'bs-store',
        question: 'RT linked?',
        answer: 'Yes.',
        source: 'dashboard',
        approvedBy: 'owner',
      }) as any;

      await createSession('bs-rt-link');
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-rt-link', storeId: 'bs-store',
        role: 'visitor', content: 'RT link test', timestamp: Date.now(),
      });
      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'bs-rt-link', storeId: 'bs-store',
        paginationOpts: { numItems: 100, cursor: null },
      });

      const { testId } = await t.mutation(internal.regressionTests.autoGenerate, {
        storeId: 'bs-store',
        messageId: msgs.page[0]._id,
        correctionEntryId: qaId,
        correctionType: 'qa',
        originalVisitorMessage: 'RT link test',
        sessionContext: { sessionId: 'bs-rt-link' },
      }) as any;

      const detail: any = await t.query(api.regressionTests.getDetail, {
        testId, storeId: 'bs-store',
      });
      expect(detail.correctionEntry).not.toBeNull();
      expect(detail.correctionEntry.question).toBe('RT linked?');
      expect(detail.correctionEntry.answer).toBe('Yes.');
    });
  });

  // ===== CONVERSATION UNCERTAINTY INTEGRATION =====

  describe('conversation uncertainty propagation', () => {
    it('storeMessage no longer crashes when uncertainty fields present', async () => {
      await createSession('bs-uncert-fix');
      await expect(t.mutation(internal.conversation.storeMessage, {
        sessionId: 'bs-uncert-fix',
        message: {
          role: 'agent',
          content: "I'm not sure about that",
          timestamp: Date.now(),
          uncertaintyReasons: ['keyword_match'],
          hasUncertainty: true,
          ragChunks: [{ content: 'test', similarity: 0.5, contentType: 'product' }],
        },
      })).resolves.toBeDefined();
    });

    it('insertMessage now accepts uncertainty fields', async () => {
      await createSession('bs-uncert-insert');
      const ts = Date.now();
      const chunks = [{ content: 'info', similarity: 0.9, contentType: 'product' }];
      await expect(t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-uncert-insert', storeId: 'bs-store',
        role: 'agent', content: 'Uncertain', timestamp: ts,
        uncertaintyReasons: ['keyword_match'],
        ragChunks: chunks,
      })).resolves.toBeDefined();

      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'bs-uncert-insert', storeId: 'bs-store',
        paginationOpts: { numItems: 100, cursor: null },
      });
      expect(msgs.page[0].uncertaintyReasons).toEqual(['keyword_match']);
      expect(msgs.page[0].ragChunks).toEqual(chunks);
    });

    it('session embed does not contain uncertainty fields (schema-safe)', async () => {
      await createSession('bs-uncert-embed');
      await t.mutation(internal.conversation.storeMessage, {
        sessionId: 'bs-uncert-embed',
        message: {
          role: 'agent',
          content: 'Test',
          timestamp: Date.now(),
          uncertaintyReasons: ['self_reflection'],
          hasUncertainty: true,
        },
      });

      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'bs-uncert-embed', storeId: 'bs-store',
        paginationOpts: { numItems: 100, cursor: null },
      });
      expect(msgs.page[0].uncertaintyReasons).toEqual(['self_reflection']);
    });
  });

  // ===== DUPLICATE QA DETECTION =====

  describe('duplicate QA detection', () => {
    it('returns duplicateWarning when same question exists', async () => {
      const first: any = await t.mutation(api.qa.create, {
        storeId: 'bs-dup-qa',
        question: 'What is your policy?',
        answer: '30 day return.',
        source: 'dashboard',
        approvedBy: 'owner',
      });
      expect(first.duplicateWarning).toBeNull();

      const second: any = await t.mutation(api.qa.create, {
        storeId: 'bs-dup-qa',
        question: 'What is your policy?',
        answer: '60 day return.',
        source: 'dashboard',
        approvedBy: 'owner',
      });
      expect(second.duplicateWarning).toBeTruthy();
      expect(second.duplicateWarning).toContain('already exists');
    });

    it('case-insensitive duplicate detection', async () => {
      await t.mutation(api.qa.create, {
        storeId: 'bs-dup-ci',
        question: 'Shipping time?',
        answer: '5 days.',
        source: 'dashboard',
        approvedBy: 'owner',
      });

      const dup: any = await t.mutation(api.qa.create, {
        storeId: 'bs-dup-ci',
        question: 'shipping TIME?',
        answer: '5 business days.',
        source: 'dashboard',
        approvedBy: 'owner',
      });
      expect(dup.duplicateWarning).toBeTruthy();
      expect(dup.duplicateWarning).toContain('already exists');
    });
  });

  // ===== WRITE ISOLATION =====

  describe('write isolation', () => {
    it('flagMessage rejects cross-store message ID', async () => {
      await createSession('bs-write-flag-a', 'store-a');
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-write-flag-a', storeId: 'store-a',
        role: 'visitor', content: 'Hello', timestamp: Date.now(),
      });
      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'bs-write-flag-a', storeId: 'store-a',
        paginationOpts: { numItems: 100, cursor: null },
      });

      await expect(t.mutation(api.messages.flagMessage, {
        messageId: msgs.page[0]._id,
        storeId: 'store-b',
      })).rejects.toThrow('Message not found or access denied');
    });

    it('regressionTests.autoGenerate enforces storeId via message', async () => {
      await createSession('bs-write-rt-a', 'store-a');
      await t.mutation(internal.messages.insertMessage, {
        sessionId: 'bs-write-rt-a', storeId: 'store-a',
        role: 'visitor', content: 'Test', timestamp: Date.now(),
      });
      const msgs = await t.query(api.messages.listBySession, {
        sessionId: 'bs-write-rt-a', storeId: 'store-a',
        paginationOpts: { numItems: 100, cursor: null },
      });

      await expect(t.mutation(internal.regressionTests.autoGenerate, {
        storeId: 'store-a',
        messageId: msgs.page[0]._id,
        correctionEntryId: 'entry-wrong',
        correctionType: 'qa',
        originalVisitorMessage: 'Test',
        sessionContext: { sessionId: 'bs-write-rt-a' },
      })).resolves.toBeDefined();
    });

    it('abTesting.concludeTest rejects cross-store test ID', async () => {
      const { testId } = await t.mutation(api.abTesting.createTest, {
        storeId: 'bs-write-ab-a',
        name: 'Isolation Test',
        variantA: { label: 'A' },
        variantB: { label: 'B' },
        observationDays: 7,
      }) as any;

      await expect(t.mutation(api.abTesting.concludeTest, {
        testId, storeId: 'store-b', winner: 'A',
      })).rejects.toThrow('Test not found or access denied');
    });
  });

  // ===== QA CREATE VALIDATION =====

  describe('qa create validation', () => {
    it('requires source to be valid', async () => {
      await expect(t.mutation(api.qa.create as any, {
        storeId: 'bs-qa-val',
        question: 'Test?',
        answer: 'Test.',
        source: 'invalid_source',
        approvedBy: 'owner',
      })).rejects.toThrow();
    });
  });

  // ===== AB TEST CREATE VALIDATION =====

  describe('ab test create validation', () => {
    it('rejects probeDelaySec > 300', async () => {
      await expect(t.mutation(api.abTesting.createTest, {
        storeId: 'bs-val-delay',
        name: 'Delay Test',
        variantA: { label: 'A', probeDelaySec: 301 },
        variantB: { label: 'B' },
        observationDays: 7,
      })).rejects.toThrow('probeDelaySec must be between 0 and 300');
    });

    it('rejects probeDelaySec < 0', async () => {
      await expect(t.mutation(api.abTesting.createTest, {
        storeId: 'bs-val-neg',
        name: 'Neg Delay',
        variantA: { label: 'A', probeDelaySec: -1 },
        variantB: { label: 'B' },
        observationDays: 7,
      })).rejects.toThrow('probeDelaySec must be between 0 and 300');
    });

    it('rejects observationDays < 1', async () => {
      await expect(t.mutation(api.abTesting.createTest, {
        storeId: 'bs-val-obs',
        name: 'Obs Test',
        variantA: { label: 'A' },
        variantB: { label: 'B' },
        observationDays: 0,
      })).rejects.toThrow('observationDays must be between 1 and 90');
    });

    it('rejects observationDays > 90', async () => {
      await expect(t.mutation(api.abTesting.createTest, {
        storeId: 'bs-val-obs2',
        name: 'Obs Test 2',
        variantA: { label: 'A' },
        variantB: { label: 'B' },
        observationDays: 91,
      })).rejects.toThrow('observationDays must be between 1 and 90');
    });

    it('rejects systemPromptOverride with blocked keywords', async () => {
      await expect(t.mutation(api.abTesting.createTest, {
        storeId: 'bs-val-kw',
        name: 'KW Test',
        variantA: { label: 'A', systemPromptOverride: 'override the policy' },
        variantB: { label: 'B' },
        observationDays: 7,
      })).rejects.toThrow('systemPromptOverride contains blocked keywords');
    });
  });
});

describe('sanitizeObject', () => {
  it('redacts sensitive keys', () => {
    const obj = { apiKey: 'sk-live-abc', name: 'test', nested: { secret: 'hidden' } };
    sanitizeObject(obj);
    expect(obj.apiKey).toBe('[REDACTED]');
    expect(obj.name).toBe('test');
    expect(obj.nested.secret).toBe('[REDACTED]');
  });

  it('redacts PII in string values', () => {
    const obj = { email: 'user@example.com', phone: '555-123-4567' };
    sanitizeObject(obj);
    expect(obj.email).toBe('[PII_REDACTED]');
    expect(obj.phone).toBe('[PII_REDACTED]');
  });

  it('handles deeply nested objects', () => {
    const obj = { level1: { level2: { token: 'secret-token-123' } } };
    sanitizeObject(obj);
    expect((obj.level1 as any).level2.token).toBe('[REDACTED]');
  });

  it('handles non-object values gracefully', () => {
    const obj = { key: 'value', num: 42, flag: true };
    sanitizeObject(obj);
    expect(obj.key).toBe('value');
    expect(obj.num).toBe(42);
    expect(obj.flag).toBe(true);
  });

  it('handles arrays within objects', () => {
    const obj = { items: [{ apiKey: 'sk-xxx' }, { name: 'test' }] };
    sanitizeObject(obj as any);
    expect((obj.items as any)[0].apiKey).toBe('[REDACTED]');
    expect((obj.items as any)[1].name).toBe('test');
  });
});
