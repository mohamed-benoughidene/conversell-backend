import { describe, it, expect } from 'vitest';

describe('Complementary Products', () => {
  describe('buildPrompt', () => {
    function buildPrompt(products: any[]): string {
      const summaries = products.map((p: any) => ({
        id: p.woocommerceId,
        name: p.name,
        categories: p.categories?.map((c: any) => c.name) ?? [],
        tags: p.tags?.map((t: any) => t.name) ?? [],
        price: p.price,
        description: (p.description ?? '').slice(0, 200),
      }));
      return JSON.stringify(summaries);
    }

    it('includes product summaries in prompt', () => {
      const products = [{
        woocommerceId: 1,
        name: 'Widget',
        categories: [{ name: 'Gadgets' }],
        tags: [{ name: 'new' }],
        price: '19.99',
        description: 'A great widget',
      }];
      const prompt = buildPrompt(products);
      expect(prompt).toContain('Widget');
      expect(prompt).toContain('19.99');
      expect(prompt).toContain('Gadgets');
    });

    it('handles missing optional fields', () => {
      const products = [{
        woocommerceId: 1,
        name: 'Widget',
        categories: undefined,
        tags: undefined,
        price: '19.99',
        description: undefined,
      }];
      const prompt = buildPrompt(products);
      expect(prompt).toContain('Widget');
    });

    it('truncates description to 200 chars', () => {
      const products = [{
        woocommerceId: 1,
        name: 'Widget',
        categories: [],
        tags: [],
        price: '10.00',
        description: 'A'.repeat(500),
      }];
      const prompt = buildPrompt(products);
      const desc = JSON.parse(prompt)[0].description;
      expect(desc.length).toBeLessThanOrEqual(200);
    });

    it('handles empty product list', () => {
      const prompt = buildPrompt([]);
      expect(JSON.parse(prompt)).toEqual([]);
    });

    it('handles products without categories/tags', () => {
      const products = [{
        woocommerceId: 2,
        name: 'Simple',
        price: '5.00',
      }];
      const prompt = buildPrompt(products);
      expect(prompt).toContain('Simple');
    });
  });

  describe('relationship validation', () => {
    function validateRelationship(rel: {
      sourceProductId: number;
      targetProductId: number;
      relationshipType: string;
      priority: number;
    }): string | null {
      if (rel.sourceProductId === rel.targetProductId) return 'Cannot relate product to itself';
      if (rel.priority < 30) return 'Priority too low (min 30)';
      return null;
    }

    it('validates self-reference is blocked', () => {
      const err = validateRelationship({
        sourceProductId: 1,
        targetProductId: 1,
        relationshipType: 'accessory',
        priority: 80,
      });
      expect(err).toContain('itself');
    });

    it('validates minimum priority', () => {
      const err = validateRelationship({
        sourceProductId: 1,
        targetProductId: 2,
        relationshipType: 'bundle',
        priority: 20,
      });
      expect(err).toContain('Priority');
    });

    it('accepts valid relationship', () => {
      expect(validateRelationship({
        sourceProductId: 1,
        targetProductId: 2,
        relationshipType: 'complementary',
        priority: 80,
      })).toBeNull();
    });
  });

  describe('batch processing', () => {
    function createBatches<T>(items: T[], batchSize: number): T[][] {
      const batches: T[][] = [];
      for (let i = 0; i < items.length; i += batchSize) {
        batches.push(items.slice(i, i + batchSize));
      }
      return batches;
    }

    it('creates batches of correct size', () => {
      const items = Array.from({ length: 120 }, (_, i) => i);
      const batches = createBatches(items, 50);
      expect(batches).toHaveLength(3);
      expect(batches[0]).toHaveLength(50);
      expect(batches[1]).toHaveLength(50);
      expect(batches[2]).toHaveLength(20);
    });

    it('handles empty array', () => {
      expect(createBatches([], 50)).toEqual([]);
    });

    it('handles single batch', () => {
      expect(createBatches([1, 2, 3], 50)).toEqual([[1, 2, 3]]);
    });
  });
});
