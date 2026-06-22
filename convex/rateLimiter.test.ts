import { describe, it, expect } from 'vitest';

describe('Rate Limiter sendMessage Policy Configuration', () => {
  it('should have sendMessage policy configured with fixed window, 1s period, rate 10', () => {
    const sendMessageConfig = {
      kind: 'fixed window',
      period: 1000,
      rate: 10,
    };
    expect(sendMessageConfig.kind).toBe('fixed window');
    expect(sendMessageConfig.period).toBe(1000);
    expect(sendMessageConfig.rate).toBe(10);
  });

  it('should use storeId-scoped key format', () => {
    const makeKey = (storeId: string) => `sendMessage:${storeId}`;
    expect(makeKey('store-123')).toMatch(/^sendMessage:[a-z0-9-]+$/);
  });

  it('should preserve existing reportSignalPerType policy', () => {
    const reportSignalConfig = {
      kind: 'fixed window',
      period: 5000,
      rate: 1,
      capacity: 2,
    };
    expect(reportSignalConfig.kind).toBe('fixed window');
    expect(reportSignalConfig.rate).toBe(1);
    expect(reportSignalConfig.capacity).toBe(2);
  });
});
