import { describe, it, expect, vi, beforeEach } from 'vitest';
import { filterBySimilarity } from './filter';

describe('filterBySimilarity', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('should keep results with _score >= threshold', () => {
    const results = [
      { _id: 'a', _score: 0.92 },
      { _id: 'b', _score: 0.78 },
      { _id: 'c', _score: 0.88 },
    ];
    const filtered = filterBySimilarity(results, 0.85);
    expect(filtered).toHaveLength(2);
    expect(filtered[0]._id).toBe('a');
    expect(filtered[1]._id).toBe('c');
  });

  it('should return empty array when no results meet threshold', () => {
    const results = [
      { _id: 'a', _score: 0.5 },
      { _id: 'b', _score: 0.6 },
    ];
    const filtered = filterBySimilarity(results, 0.85);
    expect(filtered).toHaveLength(0);
  });

  it('should return all results when all meet threshold', () => {
    const results = [
      { _id: 'a', _score: 0.9 },
      { _id: 'b', _score: 0.95 },
    ];
    const filtered = filterBySimilarity(results, 0.85);
    expect(filtered).toHaveLength(2);
  });

  it('should return empty array for empty input', () => {
    const filtered = filterBySimilarity([], 0.85);
    expect(filtered).toHaveLength(0);
  });

  it('should handle exact threshold match', () => {
    const results = [
      { _id: 'a', _score: 0.85 },
      { _id: 'b', _score: 0.84 },
    ];
    const filtered = filterBySimilarity(results, 0.85);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]._id).toBe('a');
  });

  // ---- Kill mutations on the discarded > 0 branch (console.log side effect) ----
  it('should log when some results are discarded', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const results = [
      { _id: 'a', _score: 0.92 },
      { _id: 'b', _score: 0.1 },
    ];
    filterBySimilarity(results, 0.85);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining('Discarded 1 of 2 results below threshold 0.85')
    );
  });

  it('should NOT log when no results are discarded', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const results = [
      { _id: 'a', _score: 0.92 },
      { _id: 'b', _score: 0.95 },
    ];
    filterBySimilarity(results, 0.85);
    expect(spy).not.toHaveBeenCalled();
  });

  it('should NOT log for empty input', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    filterBySimilarity([], 0.85);
    expect(spy).not.toHaveBeenCalled();
  });
});
