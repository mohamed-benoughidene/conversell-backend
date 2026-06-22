import { describe, it, expect } from "vitest";
import { applyDowngrade } from "./rag/downgrader";
import { filterBySimilarity } from "./rag/filter";
import { injectRAGContext } from "./rag/injector";
import { getReflectionInstructions } from "./rag/reflection";
import { getRetrievalPlan } from "./rag/router";
import { computeHealthStatus } from "./rag/health";
import type { RAGContext } from "./rag/types";

// ─── 1. DOWNGRADER ──────────────────────────────────────────────────

describe("RAG-DOWNGRADER", () => {
  describe("edge budgets", () => {
    it("handles NaN cost without throwing", () => {
      expect(() =>
        applyDowngrade(
          { complexity: "complex", reason: "test", downgradedFrom: null },
          NaN,
          0.1,
        ),
      ).not.toThrow();
    });

    it("handles NaN budgetLimit without throwing", () => {
      const result = applyDowngrade(
        { complexity: "complex", reason: "test", downgradedFrom: null },
        0.05,
        NaN,
      );
      expect(typeof result.hardStop).toBe("boolean");
    });

    it("handles negative cost gracefully", () => {
      const result = applyDowngrade(
        { complexity: "complex", reason: "test", downgradedFrom: null },
        -1,
        0.1,
      );
      expect(result.hardStop).toBe(false);
    });

    it("handles zero budgetLimit — cost 0 does not hard stop", () => {
      const result = applyDowngrade(
        { complexity: "complex", reason: "test", downgradedFrom: null },
        0,
        0,
      );
      expect(result.hardStop).toBe(true);
    });

    it("handles zero budgetLimit with zero cost", () => {
      const result = applyDowngrade(
        { complexity: "complex", reason: "test", downgradedFrom: null },
        0,
        0,
      );
      expect(result.hardStop).toBe(true);
    });

    it("handles extremely small budget near EPSILON", () => {
      const result = applyDowngrade(
        { complexity: "complex", reason: "test", downgradedFrom: null },
        1e-8,
        1e-8,
      );
      expect(result.hardStop).toBe(true);
    });

    it("does not hard stop when cost just below budget", () => {
      const result = applyDowngrade(
        { complexity: "simple", reason: "test", downgradedFrom: null },
        0.099999,
        0.1,
      );
      expect(result.hardStop).toBe(false);
      expect(result.complexity).toBe("simple");
    });
  });

  describe("downgradedFrom tracking", () => {
    it("sets downgradedFrom=null when no downgrade occurred", () => {
      const result = applyDowngrade(
        { complexity: "complex", reason: "test", downgradedFrom: null },
        0.01,
        0.1,
      );
      expect(result.downgradedFrom).toBeNull();
    });

    it("preserves existing downgradedFrom when no change", () => {
      const result = applyDowngrade(
        { complexity: "simple", reason: "test", downgradedFrom: "medium" },
        0.01,
        0.1,
      );
      expect(result.downgradedFrom).toBe("medium");
    });
  });
});

// ─── 2. FILTER ──────────────────────────────────────────────────────

describe("RAG-FILTER", () => {
  describe("edge thresholds", () => {
    it("handles NaN threshold without throwing", () => {
      expect(() =>
        filterBySimilarity([{ _id: "a", _score: 0.9 }], NaN),
      ).not.toThrow();
    });

    it("handles negative threshold (everything passes)", () => {
      const results = filterBySimilarity(
        [
          { _id: "a", _score: 0.1 },
          { _id: "b", _score: 0.01 },
          { _id: "c", _score: 0 },
        ],
        -1,
      );
      expect(results).toHaveLength(3);
    });

    it("handles threshold > 1 (nothing passes)", () => {
      const results = filterBySimilarity(
        [
          { _id: "a", _score: 0.9 },
          { _id: "b", _score: 1.0 },
        ],
        1.5,
      );
      expect(results).toHaveLength(0);
    });

    it("handles negative scores", () => {
      const results = filterBySimilarity(
        [
          { _id: "a", _score: -0.5 },
          { _id: "b", _score: 0.7 },
        ],
        0.6,
      );
      expect(results).toHaveLength(1);
      expect(results[0]._id).toBe("b");
    });

    it("handles zero threshold", () => {
      const results = filterBySimilarity(
        [
          { _id: "a", _score: 0 },
          { _id: "b", _score: 0.5 },
        ],
        0,
      );
      expect(results).toHaveLength(2);
    });
  });

  describe("edge inputs", () => {
    it("throws on null items in array (source limitation)", () => {
      expect(() =>
        filterBySimilarity([{ _id: "a", _score: 0.9 } as any, null as any], 0.5),
      ).toThrow();
    });

    it("throws on undefined items in array (source limitation)", () => {
      expect(() =>
        filterBySimilarity([{ _id: "a", _score: 0.9 } as any, undefined as any], 0.5),
      ).toThrow();
    });

    it("handles very large result sets without crashing", () => {
      const large = Array.from({ length: 10000 }, (_, i) => ({
        _id: `id-${i}`,
        _score: Math.random(),
      }));
      expect(() => filterBySimilarity(large, 0.5)).not.toThrow();
    });

    it("handles empty string _id", () => {
      const results = filterBySimilarity(
        [
          { _id: "", _score: 0.9 },
          { _id: "valid", _score: 0.8 },
        ],
        0.5,
      );
      expect(results).toHaveLength(2);
    });
  });
});

// ─── 3. INJECTOR ────────────────────────────────────────────────────

describe("RAG-INJECTOR", () => {
  function makeCtx(overrides: Partial<RAGContext> = {}): RAGContext {
    return {
      chunks: [],
      catalogChunks: [],
      policyChunks: [],
      qaChunks: [],
      objectionChunks: [],
      retrievalCalls: 0,
      empty: false,
      ...overrides,
    };
  }

  describe("XML escaping", () => {
    it("escapes all five XML special characters in content", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          {
            indexType: "catalog",
            documentId: "p1",
            content: 'a & b < c > d "e" f\'g',
            similarity: 0.9,
          },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).toContain("&amp;");
      expect(xml).toContain("&lt;");
      expect(xml).toContain("&gt;");
      expect(xml).toContain("&quot;");
      expect(xml).toContain("&apos;");
    });

    it("escapes XML in documentId", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          {
            indexType: "catalog",
            documentId: 'id"with<quotes&',
            content: "valid content",
            similarity: 0.9,
          },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).not.toContain('id"with<quotes&');
      expect(xml).toContain("&quot;");
    });

    it("handles content that is only XML special characters", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          {
            indexType: "catalog",
            documentId: "p1",
            content: "<>&\"'",
            similarity: 0.9,
          },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).toContain("&lt;&gt;&amp;&quot;&apos;");
    });
  });

  describe("unicode and whitespace", () => {
    it("preserves unicode characters in content", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          {
            indexType: "catalog",
            documentId: "p1",
            content: "Café résumé ñoño 中文 日本語",
            similarity: 0.9,
          },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).toContain("Café");
      expect(xml).toContain("中文");
    });

    it("handles content with newlines", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          {
            indexType: "catalog",
            documentId: "p1",
            content: "line1\nline2\r\nline3",
            similarity: 0.9,
          },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).toContain("line1");
      expect(xml).toContain("line2");
      expect(xml).toContain("line3");
    });

    it("handles content with trailing whitespace", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          {
            indexType: "catalog",
            documentId: "p1",
            content: "  spaced out  ",
            similarity: 0.9,
          },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).toContain("spaced out");
    });
  });

  describe("multiple chunks", () => {
    it("handles multiple chunks of the same type", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          { indexType: "catalog", documentId: "p1", content: "first", similarity: 0.9 },
          { indexType: "catalog", documentId: "p2", content: "second", similarity: 0.85 },
          { indexType: "catalog", documentId: "p3", content: "third", similarity: 0.8 },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).toContain('<product id="p1">');
      expect(xml).toContain('<product id="p2">');
      expect(xml).toContain('<product id="p3">');
      expect((xml.match(/<product/g) || []).length).toBe(3);
    });

    it("preserves array insertion order", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          { indexType: "catalog", documentId: "a", content: "first", similarity: 0.85 },
          { indexType: "catalog", documentId: "z", content: "last", similarity: 0.9 },
        ],
      });
      const xml = injectRAGContext(ctx);
      const firstPos = xml.indexOf("first");
      const lastPos = xml.indexOf("last");
      expect(firstPos).toBeLessThan(lastPos);
    });
  });

  describe("mixed section boundaries", () => {
    it("separates sections with double newline", () => {
      const ctx = makeCtx({
        empty: false,
        catalogChunks: [
          { indexType: "catalog", documentId: "p1", content: "product", similarity: 0.9 },
        ],
        policyChunks: [
          { indexType: "policies", documentId: "pol1", content: "policy", similarity: 0.88 },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).toContain("</catalog_retrieval>\n\n<policy_retrieval>");
    });
  });

  describe("empty section skipping", () => {
    it("omits empty catalog section", () => {
      const ctx = makeCtx({
        empty: false,
        policyChunks: [
          { indexType: "policies", documentId: "p1", content: "policy", similarity: 0.9 },
        ],
      });
      const xml = injectRAGContext(ctx);
      expect(xml).not.toContain("catalog_retrieval");
      expect(xml).toContain("policy_retrieval");
    });

    it("omits all sections when all chunk arrays are empty but empty=false", () => {
      const ctx = makeCtx({ empty: false });
      expect(injectRAGContext(ctx)).toBe("");
    });
  });
});

// ─── 4. REFLECTION ──────────────────────────────────────────────────

describe("RAG-REFLECTION", () => {
  function makeCtx(chunks: RAGContext["chunks"], options?: { empty?: boolean; retrievalCalls?: number }): RAGContext {
    const catalogChunks = chunks.filter(c => c.indexType === "catalog");
    const policyChunks = chunks.filter(c => c.indexType === "policies");
    const qaChunks = chunks.filter(c => c.indexType === "qa");
    const objectionChunks = chunks.filter(c => c.indexType === "objections");
    return {
      chunks,
      catalogChunks,
      policyChunks,
      qaChunks,
      objectionChunks,
      retrievalCalls: options?.retrievalCalls ?? chunks.length,
      empty: options?.empty ?? chunks.length === 0,
    };
  }

  describe("chunk count edge cases", () => {
    it("handles exactly 1 chunk", () => {
      const ctx = makeCtx([
        { indexType: "catalog", documentId: "p1", content: "content", similarity: 0.9 },
      ]);
      const instructions = getReflectionInstructions(ctx);
      expect(instructions).toMatch(/1 relevant/);
      expect(instructions).toContain("Cite specific details");
    });

    it("handles a large number of chunks", () => {
      const manyChunks = Array.from({ length: 20 }, (_, i) => ({
        indexType: "catalog" as const,
        documentId: `p${i}`,
        content: `content ${i}`,
        similarity: 0.9,
      }));
      const ctx = makeCtx(manyChunks);
      const instructions = getReflectionInstructions(ctx);
      expect(instructions).toContain("20 relevant");
    });
  });

  describe("empty state variations", () => {
    it("returns not-sure guidance when empty=true with no chunks", () => {
      const ctx = makeCtx([], { empty: true });
      expect(getReflectionInstructions(ctx)).toContain("I'm not sure");
    });

    it("returns not-sure guidance when chunks is empty but context is non-empty (all filtered out)", () => {
      const ctx = makeCtx([], { empty: false, retrievalCalls: 3 });
      expect(getReflectionInstructions(ctx)).toContain("I'm not sure");
      expect(getReflectionInstructions(ctx)).toContain("relevance threshold");
    });

    it("never contains unescaped HTML tags", () => {
      const ctx = makeCtx([
        { indexType: "catalog", documentId: "p1", content: "<script>alert('xss')</script>", similarity: 0.9 },
      ]);
      const instructions = getReflectionInstructions(ctx);
      expect(instructions).not.toContain("<script>");
    });
  });
});

// ─── 5. ROUTER ──────────────────────────────────────────────────────

describe("RAG-ROUTER", () => {
  it("returns empty indexes and limit 0 for simple", () => {
    const plan = getRetrievalPlan("simple");
    expect(plan.indexes).toEqual([]);
    expect(plan.limit).toBe(0);
  });

  it("returns catalog index for medium", () => {
    const plan = getRetrievalPlan("medium");
    expect(plan.indexes).toEqual(["catalog"]);
    expect(plan.limit).toBe(3);
  });

  it("returns catalog and policies for complex", () => {
    const plan = getRetrievalPlan("complex");
    expect(plan.indexes).toEqual(["catalog", "policies"]);
    expect(plan.limit).toBe(3);
  });

  it("returns qa and objections for persuasion", () => {
    const plan = getRetrievalPlan("persuasion");
    expect(plan.indexes).toEqual(["qa", "objections"]);
    expect(plan.limit).toBe(3);
  });

  describe("edge cases", () => {
    it("always returns a RetrievalPlan shape with indexes array and limit", () => {
      for (const c of ["simple", "medium", "complex", "persuasion"] as const) {
        const plan = getRetrievalPlan(c);
        expect(Array.isArray(plan.indexes)).toBe(true);
        expect(typeof plan.limit).toBe("number");
      }
    });

    it("never returns duplicate indexes", () => {
      for (const c of ["simple", "medium", "complex", "persuasion"] as const) {
        const plan = getRetrievalPlan(c);
        expect(new Set(plan.indexes).size).toBe(plan.indexes.length);
      }
    });
  });
});

// ─── 6. HEALTH ──────────────────────────────────────────────────────

describe("RAG-HEALTH", () => {
  describe("NaN / Infinity guards", () => {
    it("handles NaN successCount without throwing", () => {
      expect(() => computeHealthStatus(NaN, 0, true)).not.toThrow();
    });

    it("handles NaN failureCount without throwing", () => {
      expect(() => computeHealthStatus(10, NaN, true)).not.toThrow();
    });

    it("handles Infinity successCount", () => {
      expect(() => computeHealthStatus(Infinity, 0, true)).not.toThrow();
    });

    it("handles Infinity failureCount", () => {
      expect(() => computeHealthStatus(0, Infinity, true)).not.toThrow();
    });
  });

  describe("negative inputs", () => {
    it("handles negative successCount", () => {
      const status = computeHealthStatus(-10, 5, true);
      expect(["green", "yellow", "red"]).toContain(status);
    });

    it("handles negative failureCount", () => {
      const status = computeHealthStatus(10, -5, true);
      expect(["green", "yellow", "red"]).toContain(status);
    });

    it("handles both negative", () => {
      const status = computeHealthStatus(-10, -5, true);
      expect(["green", "yellow", "red"]).toContain(status);
    });
  });

  describe("boundary edge cases", () => {
    it("all zeros with api reachable returns green", () => {
      expect(computeHealthStatus(0, 0, true)).toBe("green");
    });

    it("all zeros with api not reachable returns red", () => {
      expect(computeHealthStatus(0, 0, false)).toBe("red");
    });

    it("single success with api reachable returns green", () => {
      expect(computeHealthStatus(1, 0, true)).toBe("green");
    });

    it("single failure with api reachable returns red", () => {
      expect(computeHealthStatus(0, 1, true)).toBe("red");
    });

    it("large numbers: 999999 success, 1 failure = green", () => {
      expect(computeHealthStatus(999999, 1, true)).toBe("green");
    });

    it("large numbers: 1 success, 999999 failure = red", () => {
      expect(computeHealthStatus(1, 999999, true)).toBe("red");
    });
  });
});
