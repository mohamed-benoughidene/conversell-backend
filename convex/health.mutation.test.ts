/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll } from 'vitest';
import { internal } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');

describe('updateEmbeddingHealth integration', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('inserts new health record', async () => {
    await t.mutation(internal.rag.health.updateEmbeddingHealth, {
      storeId: 'S1', successCount: 10, failureCount: 0, apiReachable: true,
    });
  });

  it('patches existing health record', async () => {
    await t.mutation(internal.rag.health.updateEmbeddingHealth, {
      storeId: 'S1', successCount: 10, failureCount: 0, apiReachable: true,
    });
    await t.mutation(internal.rag.health.updateEmbeddingHealth, {
      storeId: 'S1', successCount: 20, failureCount: 1, apiReachable: false,
    });
  });

  it('handles zero counts correctly', async () => {
    await t.mutation(internal.rag.health.updateEmbeddingHealth, {
      storeId: 'S2', successCount: 0, failureCount: 0, apiReachable: true,
    });
  });
});
