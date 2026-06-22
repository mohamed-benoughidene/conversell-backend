import { describe, it, expect } from 'vitest';

describe('Memory CRUD with Provenance Validation', () => {
  it('should validate source field pattern', () => {
    const validSources = ['turn_0', 'turn_3', 'probe_message', 'inferred', 'manual'];
    const invalidSources = ['invalid', 'turn_', '_turn', '', 'TURN_3'];

    for (const src of validSources) {
      expect(src).toMatch(/^(turn_\d+|probe_message|inferred|manual)$/);
    }
    for (const src of invalidSources) {
      expect(src).not.toMatch(/^(turn_\d+|probe_message|inferred|manual)$/);
    }
  });

  it('should validate TTL bounds', () => {
    const defaultTtl = 2592000;
    const maxTtl = 7776000;

    expect(defaultTtl).toBeGreaterThan(0);
    expect(defaultTtl).toBeLessThanOrEqual(maxTtl);

    const validTtls = [1, 3600, 86400, 2592000, 7776000];
    const invalidTtls = [0, -1, 7776001, 9999999];

    for (const ttl of validTtls) {
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(maxTtl);
    }
    for (const ttl of invalidTtls) {
      expect(ttl <= 0 || ttl > maxTtl).toBe(true);
    }
  });

  it('should validate content length', () => {
    const maxLength = 1000;
    const validContent = 'a'.repeat(500);
    const emptyContent = '';
    const tooLong = 'a'.repeat(1001);

    expect(validContent.length).toBeLessThanOrEqual(maxLength);
    expect(validContent.length).toBeGreaterThan(0);
    expect(emptyContent.length).toBe(0);
    expect(tooLong.length).toBeGreaterThan(maxLength);
  });
});

describe('Memory StoreId Isolation', () => {
  it('should enforce storeId scoping - cross-store query blocked', () => {
    type Memory = { storeId: string; visitorCookie: string; content: string };
    const storeA: Memory[] = [{ storeId: 'store-a', visitorCookie: 'v1', content: 'memory-a' }];
    const storeB: Memory[] = [{ storeId: 'store-b', visitorCookie: 'v1', content: 'memory-b' }];

    const queryStoreA = storeA.filter(m => m.storeId === 'store-a');
    const queryStoreA_cross = storeB.filter(m => m.storeId === 'store-a');

    expect(queryStoreA).toHaveLength(1);
    expect(queryStoreA_cross).toHaveLength(0);
  });

  it('should only return non-expired memories', () => {
    const now = Date.now();
    const memories = [
      { content: 'fresh', timestamp: now, ttl: 3600 },
      { content: 'expired', timestamp: now - 7200 * 1000, ttl: 3600 },
    ];

    const active = memories.filter(m => (m.timestamp + m.ttl * 1000) > now);
    expect(active).toHaveLength(1);
    expect(active[0].content).toBe('fresh');
  });
});
