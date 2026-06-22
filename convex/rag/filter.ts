import type { VectorSearchResult } from "./types";

export function filterBySimilarity(
  results: VectorSearchResult[],
  threshold: number,
): VectorSearchResult[] {
  const filtered = results.filter(r => r._score >= threshold);
  const discarded = results.length - filtered.length;
  if (discarded > 0) {
    console.log(`[RAG Filter] Discarded ${discarded} of ${results.length} results below threshold ${threshold}`);
  }
  return filtered;
}
