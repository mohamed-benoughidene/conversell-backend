import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('executor fetcher queries', () => {
  let mockDb: any;
  let mockCtx: any;

  beforeEach(() => {
    const getFn = vi.fn();
    mockDb = { get: getFn };
    mockCtx = { db: mockDb };
  });

  afterEach(() => vi.restoreAllMocks());

  it('fetchProductsByIds calls ctx.db.get for each ID', async () => {
    mockDb.get
      .mockResolvedValueOnce({ _id: 'p1', name: 'Shoe', price: '50' })
      .mockResolvedValueOnce({ _id: 'p2', name: 'Hat', price: '20' });
    const mod = await import('./executor');
    const result = await (mod as any).fetchProductsByIds(mockCtx, { ids: ['p1', 'p2'] });
    expect(result).toHaveLength(2);
    expect(mockDb.get).toHaveBeenCalledWith('p1');
    expect(mockDb.get).toHaveBeenCalledWith('p2');
  });

  it('fetchProductsByIds returns empty array when no IDs given', async () => {
    const mod = await import('./executor');
    const result = await (mod as any).fetchProductsByIds(mockCtx, { ids: [] });
    expect(result).toEqual([]);
    expect(mockDb.get).not.toHaveBeenCalled();
  });

  it('fetchPoliciesByIds calls ctx.db.get for each ID', async () => {
    mockDb.get
      .mockResolvedValueOnce({ _id: 'pol1', title: 'Return Policy' })
      .mockResolvedValueOnce(null);
    const mod = await import('./executor');
    const result = await (mod as any).fetchPoliciesByIds(mockCtx, { ids: ['pol1', 'pol2'] });
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('Return Policy');
  });

  it('fetchQAByIds returns results', async () => {
    mockDb.get.mockResolvedValue({ _id: 'qa1', question: 'Test?', answer: 'Yes' });
    const mod = await import('./executor');
    const result = await (mod as any).fetchQAByIds(mockCtx, { ids: ['qa1'] });
    expect(result).toHaveLength(1);
    expect(result[0].question).toBe('Test?');
  });

  it('fetchObjectionsByIds returns results', async () => {
    mockDb.get.mockResolvedValue({ _id: 'obj1', objection: 'Too expensive' });
    const mod = await import('./executor');
    const result = await (mod as any).fetchObjectionsByIds(mockCtx, { ids: ['obj1'] });
    expect(result).toHaveLength(1);
    expect(result[0].objection).toBe('Too expensive');
  });
});
