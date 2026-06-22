import { describe, it, expect } from 'vitest';

describe('Objections module', () => {
  describe('list filtering by tag', () => {
    function filterByTag(docs: Array<{ tags: string[] }>, tagFilter?: string) {
      if (!tagFilter) return docs;
      return docs.filter(d => d.tags.includes(tagFilter));
    }

    it('returns all docs when no tag filter', () => {
      const docs = [
        { tags: ['pricing'] },
        { tags: ['shipping'] },
      ];
      expect(filterByTag(docs)).toHaveLength(2);
    });

    it('filters by tag', () => {
      const docs = [
        { tags: ['pricing'] },
        { tags: ['shipping'] },
        { tags: ['pricing', 'general'] },
      ];
      const filtered = filterByTag(docs, 'pricing');
      expect(filtered).toHaveLength(2);
    });

    it('returns empty array when no docs match tag', () => {
      const docs = [{ tags: ['shipping'] }];
      expect(filterByTag(docs, 'pricing')).toHaveLength(0);
    });
  });

  describe('upsertObjection data construction', () => {
    function buildObjectionData(args: {
      storeId: string;
      objection: string;
      triggerPhrases: string[];
      responseTemplate: string;
      tags: string[];
      variables: Record<string, string>;
    }) {
      return {
        storeId: args.storeId,
        objection: args.objection,
        triggerPhrases: args.triggerPhrases,
        responseTemplate: args.responseTemplate,
        tags: args.tags,
        variables: args.variables,
        ragSyncStatus: 'pending' as const,
      };
    }

    it('builds correct data for new objection', () => {
      const data = buildObjectionData({
        storeId: 'store-1',
        objection: 'Too expensive',
        triggerPhrases: ['too pricey', 'costs too much'],
        responseTemplate: 'Let me show you our value',
        tags: ['pricing'],
        variables: {},
      });
      expect(data.storeId).toBe('store-1');
      expect(data.ragSyncStatus).toBe('pending');
      expect(data.triggerPhrases).toHaveLength(2);
    });
  });

  describe('update patch construction', () => {
    function buildUpdatePatch<T extends Record<string, any>>(args: {
      objectionId: string;
      storeId: string;
      objection?: string;
      triggerPhrases?: string[];
      responseTemplate?: string;
      tags?: string[];
      variables?: Record<string, string>;
    }): T {
      const patch: Record<string, any> = { ragSyncStatus: 'pending' as const };
      if (args.objection !== undefined) patch.objection = args.objection;
      if (args.triggerPhrases !== undefined) patch.triggerPhrases = args.triggerPhrases;
      if (args.responseTemplate !== undefined) patch.responseTemplate = args.responseTemplate;
      if (args.tags !== undefined) patch.tags = args.tags;
      if (args.variables !== undefined) patch.variables = args.variables;
      return patch as T;
    }

    it('only includes provided fields in patch', () => {
      const patch = buildUpdatePatch({
        objectionId: 'obj-1',
        storeId: 'store-1',
        objection: 'Updated objection',
      });
      expect(patch.objection).toBe('Updated objection');
      expect(patch.ragSyncStatus).toBe('pending');
      expect((patch as any).triggerPhrases).toBeUndefined();
      expect((patch as any).responseTemplate).toBeUndefined();
    });
  });

  describe('delete cascading to regression tests', () => {
    function findLinkedTests(
      tests: Array<{ _id: string; correctionEntryId: string; status: string }>,
      objectionId: string
    ) {
      const toStale: string[] = [];
      for (const test of tests) {
        if (test.correctionEntryId === objectionId && test.status === 'active') {
          toStale.push(test._id);
        }
      }
      return toStale;
    }

    it('finds linked active regression tests', () => {
      const tests = [
        { _id: 't1', correctionEntryId: 'obj-1', status: 'active' },
        { _id: 't2', correctionEntryId: 'obj-1', status: 'stale' },
        { _id: 't3', correctionEntryId: 'obj-2', status: 'active' },
      ];

      const toStale = findLinkedTests(tests, 'obj-1');
      expect(toStale).toEqual(['t1']);
    });

    it('returns empty when no linked tests', () => {
      expect(findLinkedTests([], 'obj-1')).toEqual([]);
    });
  });
});
