import { describe, expect } from 'vitest';
import { test, fc } from '@fast-check/vitest';
import { injectRAGContext } from './injector';
import { filterBySimilarity } from './filter';
import { validateSearchResult, resolveTemplateVariables } from './executor';
import { buildSyncText } from './sync';
import { applyDowngrade } from './downgrader';
import { computeHealthStatus } from './health';
import { getRetrievalPlan } from './router';
import { getReflectionInstructions } from './reflection';
import { parseClassificationJSON, FALLBACK_CLASSIFICATION } from './classifier';
import type { RAGContext, RetrievedChunk } from './types';

// ─── Generators ─────────────────────────────────────────────────────────

const chunkContent = fc.oneof(
  { weight: 3, arbitrary: fc.string({ minLength: 0, maxLength: 200 }) },
  { weight: 1, arbitrary: fc.base64String({ minLength: 0, maxLength: 100 }) },
  { weight: 1, arbitrary: fc.string({ minLength: 0, maxLength: 20 }).map(() => {
    const chars = ['<', '>', '&', '"', "'"];
    return Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  })},
  { weight: 1, arbitrary: fc.lorem({ maxWordsCount: 30 }) },
);

const score = fc.oneof(
  { weight: 4, arbitrary: fc.double({ min: 0, max: 1 }) },
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 1, arbitrary: fc.constant(0.5) },
  { weight: 1, arbitrary: fc.constant(1) },
);

const indexType = fc.constantFrom<'catalog' | 'policies' | 'qa' | 'objections'>(
  'catalog', 'policies', 'qa', 'objections',
);

const chunkGen = fc.record({
  indexType,
  documentId: fc.string({ minLength: 1, maxLength: 20 }),
  content: chunkContent,
  similarity: score,
});

const ragContextGen = fc.record({
  chunks: fc.array(chunkGen, { maxLength: 5 }),
  catalogChunks: fc.array(chunkGen, { maxLength: 3 }),
  policyChunks: fc.array(chunkGen, { maxLength: 3 }),
  qaChunks: fc.array(chunkGen, { maxLength: 3 }),
  objectionChunks: fc.array(chunkGen, { maxLength: 3 }),
  retrievalCalls: fc.integer({ min: 0, max: 20 }),
  empty: fc.boolean(),
});

const complexityGen = fc.constantFrom<'simple' | 'medium' | 'complex' | 'persuasion'>(
  'simple', 'medium', 'complex', 'persuasion',
);

// ─── TARGET 1: injectRAGContext  ───────────────────────────────────────

describe('[PBT] injectRAGContext', () => {

  test.prop([ragContextGen])(
    'invariance: output is always a string',
    (ctx) => {
      const result = injectRAGContext(ctx as RAGContext);
      expect(typeof result).toBe('string');
    },
  );

  test.prop([ragContextGen])(
    'invariance: empty context → empty string',
    (ctx) => {
      const empty = { ...ctx, empty: true, chunks: [], catalogChunks: [], policyChunks: [], qaChunks: [], objectionChunks: [] };
      expect(injectRAGContext(empty as RAGContext)).toBe('');
    },
  );

  test.prop([ragContextGen])(
    'invariance: non-empty context without chunks → empty string',
    (ctx) => {
      const noChunks = { ...ctx, empty: false, chunks: [], catalogChunks: [], policyChunks: [], qaChunks: [], objectionChunks: [] };
      expect(injectRAGContext(noChunks as RAGContext)).toBe('');
    },
  );

  test.prop([fc.array(chunkGen, { maxLength: 3 })])(
    'idempotence: same context produces same output',
    (chunks) => {
      const ctx: RAGContext = {
        chunks: chunks as RetrievedChunk[],
        catalogChunks: chunks as RetrievedChunk[],
        policyChunks: [], qaChunks: [], objectionChunks: [],
        retrievalCalls: chunks.length,
        empty: chunks.length === 0,
      };
      expect(injectRAGContext(ctx)).toBe(injectRAGContext(ctx));
    },
  );
});

// ─── TARGET 2: filterBySimilarity  ─────────────────────────────────────

describe('[PBT] filterBySimilarity', () => {

  test.prop([fc.array(fc.record({ _id: fc.string(), _score: fc.double({ min: 0, max: 1 }) }), { maxLength: 20 }), fc.double({ min: 0, max: 1 })])(
    'invariance: all returned results have _score >= threshold',
    (results, threshold) => {
      const filtered = filterBySimilarity(results, threshold);
      for (const r of filtered) {
        expect(r._score).toBeGreaterThanOrEqual(threshold);
      }
    },
  );

  test.prop([fc.array(fc.record({ _id: fc.string(), _score: fc.double({ min: 0, max: 1 }) }), { maxLength: 20 }), fc.double({ min: 0, max: 1 })])(
    'invariance: number of results never exceeds input length',
    (results, threshold) => {
      expect(filterBySimilarity(results, threshold).length).toBeLessThanOrEqual(results.length);
    },
  );

  test.prop([fc.array(fc.record({ _id: fc.string(), _score: fc.double({ min: 0, max: 1 }) }), { maxLength: 20 })])(
    'monotonicity: higher threshold → fewer or equal results',
    (results) => {
      expect(filterBySimilarity(results, 0.7).length).toBeLessThanOrEqual(filterBySimilarity(results, 0.3).length);
    },
  );

  test.prop([fc.array(fc.record({ _id: fc.string(), _score: fc.double({ min: 0, max: 1 }) }), { maxLength: 20 })])(
    'idempotence: filtering same data twice yields same result',
    (results) => {
      expect(filterBySimilarity(results, 0.5)).toEqual(filterBySimilarity(results, 0.5));
    },
  );
});

// ─── TARGET 3: validateSearchResult  ───────────────────────────────────

describe('[PBT] validateSearchResult', () => {

  test.prop([fc.anything()])(
    'invariance: always returns a boolean',
    (input) => {
      expect(typeof validateSearchResult(input)).toBe('boolean');
    },
  );

  test.prop([fc.record({ entryId: fc.string({ minLength: 1 }), score: fc.float().filter(s => Number.isFinite(s) && s >= 0) })])(
    'invariance: valid object with string entryId and finite score >= 0 is accepted',
    (obj) => {
      expect(validateSearchResult(obj)).toBe(true);
    },
  );

  test.prop([fc.record({ entryId: fc.string(), score: fc.integer({ min: -100, max: -1 }) })])(
    'invariance: negative score is rejected',
    (obj) => {
      expect(validateSearchResult(obj)).toBe(false);
    },
  );
});

// ─── TARGET 4: buildSyncText  ──────────────────────────────────────────

describe('[PBT] buildSyncText', () => {

  const docTypeGen = fc.constantFrom<'product' | 'policy' | 'qa_pair' | 'objection'>('product', 'policy', 'qa_pair', 'objection');
  const contentGen = fc.record({
    name: fc.option(fc.string({ maxLength: 50 }), { nil: undefined }),
    description: fc.option(fc.string({ maxLength: 200 }), { nil: undefined }),
    attributes: fc.option(fc.array(fc.record({ name: fc.string(), options: fc.array(fc.string()) }), { maxLength: 3 }), { nil: undefined }),
    body: fc.option(fc.string({ maxLength: 500 }), { nil: undefined }),
    question: fc.option(fc.string({ maxLength: 100 }), { nil: undefined }),
    answer: fc.option(fc.string({ maxLength: 500 }), { nil: undefined }),
    objection: fc.option(fc.string({ maxLength: 100 }), { nil: undefined }),
    triggerPhrases: fc.option(fc.array(fc.string(), { maxLength: 3 }), { nil: undefined }),
  });

  test.prop([docTypeGen, contentGen])(
    'invariance: output is either null or string with length >= 20',
    (docType, content) => {
      const result = buildSyncText(docType, content);
      if (result === null) {
        expect(result).toBeNull();
      } else {
        expect(typeof result).toBe('string');
        expect(result.length).toBeGreaterThanOrEqual(20);
      }
    },
  );
});

// ─── TARGET 5: applyDowngrade  ─────────────────────────────────────────

describe('[PBT] applyDowngrade', () => {

  const classificationGen = fc.record({
    complexity: complexityGen,
    reason: fc.string(),
    downgradedFrom: fc.constantFrom(null, null, 'simple', 'medium', 'complex'),
  });

  test.prop([classificationGen, fc.double({ min: 0, max: 2 }), fc.double({ min: 0.01, max: 1 })])(
    'invariance: hardStop ⇒ complexity is always "simple"',
    (classification, totalCost, budgetLimit) => {
      const result = applyDowngrade(classification, totalCost, budgetLimit);
      if (result.hardStop) expect(result.complexity).toBe('simple');
    },
  );

  test.prop([classificationGen, fc.double({ min: 0, max: 2 }), fc.double({ min: 0.01, max: 1 })])(
    'invariance: totalCost >= budgetLimit ⇒ hardStop',
    (classification, totalCost, budgetLimit) => {
      if (totalCost >= budgetLimit) {
        expect(applyDowngrade(classification, totalCost, budgetLimit).hardStop).toBe(true);
      }
    },
  );
});

// ─── TARGET 6: computeHealthStatus  ────────────────────────────────────

describe('[PBT] computeHealthStatus', () => {

  test.prop([fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 }), fc.boolean()])(
    'invariance: always returns one of green/yellow/red',
    (successCount, failureCount, apiReachable) => {
      expect(['green', 'yellow', 'red']).toContain(computeHealthStatus(successCount, failureCount, apiReachable));
    },
  );

  test.prop([fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 })])(
    'invariance: !apiReachable ⇒ always red',
    (successCount, failureCount) => {
      expect(computeHealthStatus(successCount, failureCount, false)).toBe('red');
    },
  );
});

// ─── TARGET 7: getRetrievalPlan  ──────────────────────────────────────

describe('[PBT] getRetrievalPlan', () => {

  test.prop([complexityGen])(
    'invariance: returned indexes are always valid IndexType values',
    (complexity) => {
      const valid = new Set(['catalog', 'policies', 'qa', 'objections']);
      for (const idx of getRetrievalPlan(complexity).indexes) {
        expect(valid.has(idx)).toBe(true);
      }
    },
  );

  test.prop([complexityGen])(
    'invariance: limit is always non-negative',
    (complexity) => {
      expect(getRetrievalPlan(complexity).limit).toBeGreaterThanOrEqual(0);
    },
  );

  test.prop([fc.constantFrom('simple')])(
    'invariance: simple complexity returns empty indexes and limit 0',
    () => {
      const plan = getRetrievalPlan('simple');
      expect(plan.indexes).toEqual([]);
      expect(plan.limit).toBe(0);
    },
  );
});

// ─── TARGET 8: getReflectionInstructions  ──────────────────────────────

describe('[PBT] getReflectionInstructions', () => {

  test.prop([ragContextGen])(
    'invariance: always returns a string',
    (ctx) => {
      expect(typeof getReflectionInstructions(ctx as RAGContext)).toBe('string');
    },
  );

  test.prop([ragContextGen])(
    'invariance: empty context always mentions "not sure"',
    (ctx) => {
      const empty = { ...ctx, empty: true, chunks: [] };
      expect(getReflectionInstructions(empty as unknown as RAGContext)).toContain("I'm not sure");
    },
  );

  test.prop([ragContextGen])(
    'idempotence: same context produces same instructions',
    (ctx) => {
      expect(getReflectionInstructions(ctx as RAGContext)).toBe(getReflectionInstructions(ctx as RAGContext));
    },
  );
});

// ─── TARGET 9: parseClassificationJSON  ────────────────────────────────

describe('[PBT] parseClassificationJSON', () => {

  test.prop([fc.string()])(
    'invariance: always returns a valid ClassificationResult (never throws)',
    (input) => {
      const result = parseClassificationJSON(input);
      expect(['simple', 'medium', 'complex', 'persuasion']).toContain(result.complexity);
      expect(typeof result.reason).toBe('string');
    },
  );

  test.prop([fc.constantFrom('', 'null', 'undefined', 'not json', '[]', '42', 'true')])(
    'invariance: known invalid inputs return FALLBACK_CLASSIFICATION',
    (input) => {
      expect(parseClassificationJSON(input)).toEqual(FALLBACK_CLASSIFICATION);
    },
  );

  test.prop([fc.string({ minLength: 1, maxLength: 100 })])(
    'invariance: never throws on any string input',
    (input) => {
      expect(() => parseClassificationJSON(input)).not.toThrow();
    },
  );
});

// ─── TARGET 10: resolveTemplateVariables  ──────────────────────────────

describe('[PBT] resolveTemplateVariables', () => {

  const templateGen = fc.string({ maxLength: 50 });

  test.prop([templateGen, fc.dictionary(fc.string(), fc.string()), fc.dictionary(fc.string(), fc.string())])(
    'invariance: never throws',
    (template, variables, storeSettings) => {
      expect(() => resolveTemplateVariables(template, variables, storeSettings)).not.toThrow();
    },
  );

  test.prop([fc.string({ maxLength: 20 })])(
    'invariance: plain text without variables is unchanged',
    (text) => {
      expect(resolveTemplateVariables(text, {}, {})).toBe(text);
    },
  );
});
