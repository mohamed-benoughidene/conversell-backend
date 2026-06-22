import { describe, it, expect } from 'vitest';
import { computeHealthStatus } from './health';

describe('computeHealthStatus', () => {
  it('returns green when total is 0', () => {
    expect(computeHealthStatus(0, 0, true)).toBe('green');
  });

  it('returns green for zero failures', () => {
    expect(computeHealthStatus(100, 0, true)).toBe('green');
  });

  it('returns green when failRate is below 0.1', () => {
    expect(computeHealthStatus(91, 9, true)).toBe('green');
  });

  it('returns yellow when failRate is exactly 0.1', () => {
    expect(computeHealthStatus(9, 1, true)).toBe('yellow');
  });

  it('returns yellow when failRate is at 0.2', () => {
    expect(computeHealthStatus(8, 2, true)).toBe('yellow');
  });

  it('returns yellow when failRate is exactly 0.5', () => {
    expect(computeHealthStatus(5, 5, true)).toBe('yellow');
  });

  it('returns red when failRate is above 0.5', () => {
    expect(computeHealthStatus(49, 51, true)).toBe('red');
  });

  it('returns red when all requests fail', () => {
    expect(computeHealthStatus(0, 100, true)).toBe('red');
  });

  it('returns red when api is not reachable', () => {
    expect(computeHealthStatus(100, 0, false)).toBe('red');
  });

  it('returns red when api is not reachable even with mixed results', () => {
    expect(computeHealthStatus(5, 5, false)).toBe('red');
  });

  it('handles large numbers correctly', () => {
    expect(computeHealthStatus(900000, 100000, true)).toBe('yellow');
  });

  it('handles single failure scenario', () => {
    expect(computeHealthStatus(0, 1, true)).toBe('red');
  });

  it('handles 90% success rate (10% failure)', () => {
    expect(computeHealthStatus(90, 10, true)).toBe('yellow');
  });

  it('handles 50% failure rate exactly', () => {
    expect(computeHealthStatus(5, 5, true)).toBe('yellow');
  });

  it('returns green for single success', () => {
    expect(computeHealthStatus(1, 0, true)).toBe('green');
  });

  it('returns yellow for single failure with zero total (impossible state)', () => {
    expect(computeHealthStatus(0, 0, false)).toBe('red');
  });

  it('returns green when failRate is just below 0.1 threshold', () => {
    expect(computeHealthStatus(901, 99, true)).toBe('green');
    expect(computeHealthStatus(91, 9, true)).toBe('green');
  });

  it('returns yellow when failRate is just above 0.1 threshold', () => {
    expect(computeHealthStatus(89, 11, true)).toBe('yellow');
    expect(computeHealthStatus(899, 101, true)).toBe('yellow');
  });

  it('returns red when failRate is just above 0.5 threshold', () => {
    expect(computeHealthStatus(49, 51, true)).toBe('red');
    expect(computeHealthStatus(499, 501, true)).toBe('red');
  });

  it('returns yellow when failRate is exactly 0.1 with small numbers', () => {
    expect(computeHealthStatus(9, 1, true)).toBe('yellow');
  });

  it('returns red when all requests fail with api reachable', () => {
    expect(computeHealthStatus(0, 1, true)).toBe('red');
    expect(computeHealthStatus(0, 100, true)).toBe('red');
  });
});
