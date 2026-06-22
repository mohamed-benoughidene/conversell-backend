import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ================================================================
// health.ts — updateEmbeddingHealth upsert logic
// Approach: Mock ctx.db to test patch vs insert paths
// ================================================================
describe('updateEmbeddingHealth', () => {
  let mockDb: any;
  let mockCtx: any;
  let firstFn: any;
  let eqFn: any;

  beforeEach(() => {
    eqFn = vi.fn().mockReturnValue({}); // captures the eq("storeId", value) call
    firstFn = vi.fn();
    mockDb = {
      query: vi.fn(),
      patch: vi.fn(),
      insert: vi.fn(),
    };
    // Simulate the chain: query("embeddingHealth").withIndex("by_storeId", q => q.eq(...)).first()
    const withIndexFn = vi.fn((_indexName: string, arrowFn: (q: any) => any) => {
      // The arrow function receives a mock query builder and calls .eq() on it
      arrowFn({ eq: eqFn });
      return { first: firstFn };
    });
    mockDb.query.mockReturnValue({ withIndex: withIndexFn });
    mockCtx = { db: mockDb };
  });

  afterEach(() => vi.restoreAllMocks());

  it('patches existing document when found', async () => {
    firstFn.mockResolvedValue({ _id: 'doc123', storeId: 'S1' });
    const mod = await import('./health');
    await (mod as any).updateEmbeddingHealth(mockCtx, {
      storeId: 'S1', successCount: 10, failureCount: 0, apiReachable: true,
    });
    // Verify the query was built with correct table name
    expect(mockDb.query).toHaveBeenCalledWith('embeddingHealth');
    // Verify the index name was passed to withIndex
    const withIndexFn = mockDb.query.mock.results[0].value.withIndex;
    expect(withIndexFn).toHaveBeenCalledWith('by_storeId', expect.any(Function));
    // Verify that eq was called with "storeId" (kills StringLiteral mutation)
    expect(eqFn).toHaveBeenCalledWith('storeId', 'S1');
    // Verify patch/insert calls
    expect(mockDb.patch).toHaveBeenCalledWith('doc123', expect.objectContaining({ storeId: 'S1' }));
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it('inserts new document when not found', async () => {
    firstFn.mockResolvedValue(null);
    const mod = await import('./health');
    await (mod as any).updateEmbeddingHealth(mockCtx, {
      storeId: 'S1', successCount: 5, failureCount: 1, apiReachable: false,
    });
    expect(mockDb.query).toHaveBeenCalledWith('embeddingHealth');
    expect(eqFn).toHaveBeenCalledWith('storeId', 'S1');
    expect(mockDb.insert).toHaveBeenCalledWith('embeddingHealth', expect.objectContaining({ storeId: 'S1' }));
    expect(mockDb.patch).not.toHaveBeenCalled();
  });
});

// ================================================================
// classifier.ts — classifyQuery handler
// Approach: Test input validation + mock generateText for LLM path
// ================================================================
describe('classifyQuery handler', () => {
  let origEnv: any;

  beforeEach(() => { origEnv = { ...process.env }; });
  afterEach(() => { process.env = origEnv; vi.restoreAllMocks(); });

  it('returns simple for empty query', async () => {
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: '', storeId: 'S1' });
    expect(result.complexity).toBe('simple');
  });

  it('returns simple for whitespace-only query', async () => {
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: '   ', storeId: 'S1' });
    expect(result.complexity).toBe('simple');
  });

  it('returns fallback when API key missing', async () => {
    delete process.env.OPENROUTER_API_KEY;
    const mod = await import('./classifier');
    const result = await (mod as any).classifyQuery({}, { query: 'hello', storeId: 'S1' });
    expect(result.complexity).toBe('medium');
  });

  it('truncates very long queries', async () => {
    delete process.env.OPENROUTER_API_KEY;
    const mod = await import('./classifier');
    const longQuery = 'a'.repeat(5000);
    const result = await (mod as any).classifyQuery({}, { query: longQuery, storeId: 'S1' });
    expect(result).toBeDefined();
    expect(typeof result.complexity).toBe('string');
  });
});

// ================================================================
// sync.ts — buildSyncText, syncContent, deleteSyncedContent, retryFailedSync
// Approach: Pure function tests + mock rag for action handlers
// ================================================================
describe('sync actions', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it('buildSyncText returns null for short content', async () => {
    const { buildSyncText } = await import('./sync');
    expect(buildSyncText('product', { name: 'tiny' })).toBeNull();
  });

  it('buildSyncText builds policy text from body', async () => {
    const { buildSyncText } = await import('./sync');
    const text = buildSyncText('policy', { body: '30-day full refund policy for all unused items purchased online' });
    expect(text).toContain('30-day');
    expect(text!.length).toBeGreaterThanOrEqual(20);
  });

  it('syncContent returns failed on empty storeId and does not call ragSyncStatusUpdate', async () => {
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const result = await (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: '', documentId: 'doc1', docType: 'product', text: 'test product description here for testing purposes',
    });
    expect(result.status).toBe('failed');
    expect(mockRunMutation).not.toHaveBeenCalled();
  });

  it('syncContent returns failed on empty documentId and does not call ragSyncStatusUpdate', async () => {
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const result = await (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: '', docType: 'product', text: 'test product description here for testing purposes',
    });
    expect(result.status).toBe('failed');
    expect(mockRunMutation).not.toHaveBeenCalled();
  });
});



// ================================================================
// coordinator.ts — retrieveContext
// Approach: Mock ctx.runQuery + ctx.runAction, test pipeline decisions
// ================================================================
describe('retrieveContext pipeline', () => {
  let mockCtx: any;

  beforeEach(() => {
    mockCtx = {
      runQuery: vi.fn(),
      runAction: vi.fn(),
    };
  });

  afterEach(() => vi.restoreAllMocks());

  it('returns empty context on missing query', async () => {
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: '', storeId: 'S1', sessionId: 'SES1' });
    expect(result.empty).toBe(true);
    expect(mockCtx.runQuery).not.toHaveBeenCalled();
  });

  it('returns empty context on missing storeId', async () => {
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: '', sessionId: 'SES1' });
    expect(result.empty).toBe(true);
  });

  it('returns empty context on missing sessionId', async () => {
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: 'S1', sessionId: '' });
    expect(result.empty).toBe(true);
  });

  it('returns empty context when session query fails', async () => {
    mockCtx.runQuery.mockRejectedValueOnce(new Error('DB error'));
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: 'S1', sessionId: 'SES1' });
    expect(result.empty).toBe(true);
  });

  it('returns empty context when store query fails', async () => {
    mockCtx.runQuery
      .mockResolvedValueOnce({ totalCost: 0.05 })
      .mockRejectedValueOnce(new Error('DB error'));
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: 'S1', sessionId: 'SES1' });
    expect(result.empty).toBe(true);
  });

  it('returns empty context on hard stop (budget exceeded)', async () => {
    mockCtx.runQuery
      .mockResolvedValueOnce({ totalCost: 0.12 })
      .mockResolvedValueOnce({ sessionBudgetLimit: 0.10 });
    mockCtx.runAction.mockResolvedValue({ complexity: 'medium', reason: 'test', downgradedFrom: null });
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: 'S1', sessionId: 'SES1' });
    expect(result.empty).toBe(true);
  });

  it('returns empty context for simple classification (no retrieval)', async () => {
    mockCtx.runQuery
      .mockResolvedValueOnce({ totalCost: 0.01 })
      .mockResolvedValueOnce({ sessionBudgetLimit: 0.10 });
    mockCtx.runAction.mockResolvedValue({ complexity: 'simple', reason: 'greeting', downgradedFrom: null });
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: 'S1', sessionId: 'SES1' });
    expect(result.empty).toBe(true);
    expect(result.retrievalCalls).toBe(0);
  });

  it('attempts catalog search for medium query (search fails → empty)', async () => {
    mockCtx.runQuery
      .mockResolvedValueOnce({ totalCost: 0.01 })
      .mockResolvedValueOnce({ sessionBudgetLimit: 0.10 });
    mockCtx.runAction
      .mockResolvedValueOnce({ complexity: 'medium', reason: 'product', downgradedFrom: null });
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: 'S1', sessionId: 'SES1' });
    expect(result.retrievalCalls).toBe(1);
    expect(result.empty).toBe(true);
  });

  it('returns empty context with retrievalCalls=1 when classifier fails (fallback to medium)', async () => {
    mockCtx.runQuery
      .mockResolvedValueOnce({ totalCost: 0.01 })
      .mockResolvedValueOnce({ sessionBudgetLimit: 0.10 });
    mockCtx.runAction.mockRejectedValue(new Error('LLM error'));
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: 'S1', sessionId: 'SES1' });
    expect(result.retrievalCalls).toBe(1);
    expect(result.empty).toBe(true);
  });

  it('returns empty context with retrievalCalls=1 when parallel search fails', async () => {
    mockCtx.runQuery
      .mockResolvedValueOnce({ totalCost: 0.01 })
      .mockResolvedValueOnce({ sessionBudgetLimit: 0.10 });
    mockCtx.runAction
      .mockResolvedValueOnce({ complexity: 'medium', reason: 'product question', downgradedFrom: null });
    const mod = await import('./coordinator');
    const result = await (mod as any).retrieveContext(mockCtx, { query: 'hello', storeId: 'S1', sessionId: 'SES1' });
    expect(result.retrievalCalls).toBe(1);
    expect(result.empty).toBe(true);
  });
});

// ================================================================
// executor.ts — validateSearchResult + resolveTemplateVariables
// Approach: Already heavily tested via chaos + property tests
// ================================================================
describe('executor remaining coverage', () => {
  it('validateSearchResult handles all edge cases', async () => {
    const { validateSearchResult } = await import('./executor');
    expect(validateSearchResult({ entryId: 'a', score: 0.9 })).toBe(true);
    expect(validateSearchResult(null)).toBe(false);
    expect(validateSearchResult(undefined)).toBe(false);
    expect(validateSearchResult({ entryId: '', score: 0.9 })).toBe(false);
    expect(validateSearchResult({ entryId: 'a', score: NaN })).toBe(false);
    expect(validateSearchResult({ entryId: 'a', score: Infinity })).toBe(false);
    expect(validateSearchResult({ entryId: 'a', score: -1 })).toBe(false);
    expect(validateSearchResult({ entryId: 'a', score: 0 })).toBe(true);
  });

  it('resolveTemplateVariables handles all edge cases', async () => {
    const { resolveTemplateVariables } = await import('./executor');
    expect(resolveTemplateVariables('Hello ${name}', {}, { name: 'World' })).toBe('Hello World');
    expect(resolveTemplateVariables('plain', {}, {})).toBe('plain');
    expect(resolveTemplateVariables('${missing}', {}, {})).toBe('${missing}');
    expect(resolveTemplateVariables('${a} ${b}', {}, { a: '1', b: '2' })).toBe('1 2');
  });
});
