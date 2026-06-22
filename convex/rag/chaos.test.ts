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

describe('syncContent — chaos testing: failure injection', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('recovers after transient network error on rag.add', async () => {
    mockRagAdd
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce({ entryId: 'e1', status: 'ready' });
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const resultPromise = (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'policy',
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

  it('marks as failed after repeated timeout errors', async () => {
    mockRagAdd.mockRejectedValue(new Error('timeout'));
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const resultPromise = (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'policy',
      text: 'a'.repeat(50),
    });
    await vi.advanceTimersByTimeAsync(7000);
    const result = await resultPromise;
    expect(result.status).toBe('failed');
    expect(mockRunMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'failed' })
    );
  });

  it('handles malformed rag.add response (non-Error throw)', async () => {
    mockRagAdd.mockRejectedValue({ code: 500, message: 'Internal' });
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const resultPromise = (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'policy',
      text: 'a'.repeat(50),
    });
    await vi.advanceTimersByTimeAsync(7000);
    const result = await resultPromise;
    expect(result.status).toBe('failed');
  });

  it('handles nullish rag.add rejection gracefully', async () => {
    mockRagAdd.mockRejectedValue(null);
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    const resultPromise = (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'policy',
      text: 'a'.repeat(50),
    });
    await vi.advanceTimersByTimeAsync(7000);
    const result = await resultPromise;
    expect(result.status).toBe('failed');
  });

  it('does not crash when runMutation fails during status update', async () => {
    mockRagAdd.mockResolvedValue({ entryId: 'e1', status: 'ready' });
    const mockRunMutation = vi.fn().mockRejectedValue(new Error('mutation failed'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mod = await import('./sync');
    const resultPromise = (mod as any).syncContent({ runMutation: mockRunMutation }, {
      storeId: 'S1', documentId: 'doc1', docType: 'policy',
      text: 'a'.repeat(50),
    });
    await vi.advanceTimersByTimeAsync(1000);
    const result = await resultPromise;
    expect(result.status).toBe('synced');
    consoleSpy.mockRestore();
  });
});

describe('deleteSyncedContent — chaos testing: failure injection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handles getNamespace failure and still marks status synced', async () => {
    mockRagGetNamespace.mockReset().mockRejectedValue(new Error('network error'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    await expect(
      (mod as any).deleteSyncedContent({ runMutation: mockRunMutation }, {
        storeId: 'S1', documentId: 'doc1', docType: 'policy',
      })
    ).resolves.toBeUndefined();
    expect(mockRunMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'synced' })
    );
    consoleSpy.mockRestore();
  });

  it('handles deleteByKey failure and still marks status synced', async () => {
    mockRagGetNamespace.mockReset().mockResolvedValue({ namespaceId: 'ns1' });
    mockRagDeleteByKey.mockReset().mockRejectedValue(new Error('DB error'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mod = await import('./sync');
    const mockRunMutation = vi.fn();
    await expect(
      (mod as any).deleteSyncedContent({ runMutation: mockRunMutation }, {
        storeId: 'S1', documentId: 'doc1', docType: 'policy',
      })
    ).resolves.toBeUndefined();
    expect(mockRunMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'synced' })
    );
    consoleSpy.mockRestore();
  });
});
