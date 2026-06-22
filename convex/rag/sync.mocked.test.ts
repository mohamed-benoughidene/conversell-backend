/// <reference types="vite/client" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockRagAdd = vi.fn();
const mockRagGetNamespace = vi.fn();
const mockRagDeleteByKey = vi.fn();
const mockRagSearch = vi.fn();

vi.mock('./index', () => ({
  rag: {
    add: mockRagAdd,
    getNamespace: mockRagGetNamespace,
    deleteByKey: mockRagDeleteByKey,
    search: mockRagSearch,
  },
}));

describe('sync actions — mocked rag', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('syncContent calls rag.add and returns synced on success', async () => {
    mockRagAdd.mockResolvedValue({ entryId: 'e1', status: 'ready' });
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const result = await (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'product',
      text: 'a'.repeat(50),
    });
    expect(result.status).toBe('synced');
    expect(mockRagAdd).toHaveBeenCalled();
    expect(mockRunMutation).toHaveBeenCalled();
  });

  it('syncContent retries on failure and returns failed when exhausted', async () => {
    mockRagAdd.mockRejectedValue(new Error('API error'));
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const resultPromise = (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'product',
      text: 'a'.repeat(50),
    });
    await vi.advanceTimersByTimeAsync(7000);
    const result = await resultPromise;
    expect(result.status).toBe('failed');
    expect(mockRagAdd.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(mockRunMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'failed' })
    );
  });

  it('syncContent succeeds on first retry after initial failure', async () => {
    mockRagAdd
      .mockRejectedValueOnce(new Error('temp error'))
      .mockResolvedValueOnce({ entryId: 'e1', status: 'ready' });
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const resultPromise = (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'product',
      text: 'a'.repeat(50),
    });
    await vi.advanceTimersByTimeAsync(2000);
    const result = await resultPromise;
    expect(result.status).toBe('synced');
    expect(mockRunMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'synced' })
    );
  });

  it('deleteSyncedContent calls rag.getNamespace and rag.deleteByKey with correct args', async () => {
    mockRagGetNamespace.mockReset().mockResolvedValue({ namespaceId: 'ns1' });
    mockRagDeleteByKey.mockReset();
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    await (mod as any).deleteSyncedContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'product',
    });
    expect(mockRagGetNamespace).toHaveBeenCalledWith(expect.anything(), { namespace: 'S1' });
    expect(mockRagDeleteByKey).toHaveBeenCalledWith(expect.anything(), {
      namespaceId: 'ns1', key: 'product:doc1',
    });
    expect(mockRunMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'synced' })
    );
  });

  it('deleteSyncedContent does not crash when namespace not found', async () => {
    mockRagGetNamespace.mockReset().mockResolvedValue(null);
    mockRagDeleteByKey.mockReset();
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    await expect(
      (mod as any).deleteSyncedContent({ runMutation: mockRunMutation }, {
        storeId: 'S1', documentId: 'doc1', docType: 'product',
      })
    ).resolves.toBeUndefined();
    expect(mockRagDeleteByKey).not.toHaveBeenCalled();
    expect(mockRunMutation).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('deleteSyncedContent does not crash on rag.deleteByKey failure', async () => {
    mockRagGetNamespace.mockReset().mockResolvedValue({ namespaceId: 'ns1' });
    mockRagDeleteByKey.mockReset().mockRejectedValue(new Error('delete failed'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    await expect(
      (mod as any).deleteSyncedContent({ runMutation: mockRunMutation }, {
        storeId: 'S1', documentId: 'doc1', docType: 'product',
      })
    ).resolves.toBeUndefined();
    consoleSpy.mockRestore();
    expect(mockRunMutation).toHaveBeenCalled();
  });

  it('getFailedSyncs queries with by_ragSyncStatus index', async () => {
    const mockCollect = vi.fn().mockResolvedValue([
      { _id: 'd1', storeId: 'S1', body: 'Policy text here for testing purposes' },
    ]);
    const mockEq = vi.fn().mockReturnThis();
    const mockFilter = { eq: mockEq, collect: mockCollect };
    const mockWithIndex = vi.fn().mockImplementation((_name, cb) => cb(mockFilter));
    const mockQuery = vi.fn().mockReturnValue({ withIndex: mockWithIndex });
    const mockCtx = { db: { query: mockQuery } };
    const mod = await import('./sync');
    const result = await (mod as any).getFailedSyncs(mockCtx, { table: 'policies' });
    expect(result).toHaveLength(1);
    expect(result[0]._id).toBe('d1');
    expect(mockWithIndex).toHaveBeenCalledWith('by_ragSyncStatus', expect.any(Function));
  });

  it('retryFailedSync iterates all 4 tables and triggers syncContent for matching docs', async () => {
    const mockQuery = vi.fn();
    const mockAction = vi.fn().mockResolvedValue({ status: 'synced' });
    const mockCtx = { runQuery: mockQuery, runAction: mockAction };

    mockQuery.mockImplementation(async (_ref: any, args: any) => {
      if (args.table === 'products') {
        return [{ _id: 'p1', storeId: 'S1', name: 'Widget', description: 'A high-quality widget for all your needs' }];
      }
      if (args.table === 'policies') {
        return [{ _id: 'd1', storeId: 'S1', body: 'Policy text long enough for testing purpose' }];
      }
      return [];
    });

    const mod = await import('./sync');
    await (mod as any).retryFailedSync(mockCtx);
    expect(mockQuery).toHaveBeenCalledTimes(4);
    expect(mockAction).toHaveBeenCalledTimes(2);
    expect(mockAction).toHaveBeenNthCalledWith(1, expect.anything(), expect.objectContaining({ docType: 'product' }));
    expect(mockAction).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({ docType: 'policy' }));
  });

  it('retryFailedSync skips docs with text below min length', async () => {
    const mockQuery = vi.fn();
    const mockAction = vi.fn();
    const mockCtx = { runQuery: mockQuery, runAction: mockAction };

    mockQuery.mockImplementation(async (_ref: any, args: any) => {
      if (args.table === 'products') {
        return [{ _id: 'p1', storeId: 'S1', name: 'tiny' }];
      }
      return [];
    });

    const mod = await import('./sync');
    await (mod as any).retryFailedSync(mockCtx);
    expect(mockAction).not.toHaveBeenCalled();
  });

  it('retryFailedSync handles empty results gracefully', async () => {
    const mockQuery = vi.fn().mockResolvedValue([]);
    const mockAction = vi.fn();
    const mockCtx = { runQuery: mockQuery, runAction: mockAction };

    const mod = await import('./sync');
    await (mod as any).retryFailedSync(mockCtx);
    expect(mockAction).not.toHaveBeenCalled();
  });
});
