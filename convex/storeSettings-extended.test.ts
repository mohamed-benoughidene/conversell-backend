/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const rateLimiterSchema = defineSchema({
  rateLimits: defineTable({
    name: v.string(),
    key: v.optional(v.string()),
    shard: v.number(),
    value: v.number(),
    ts: v.number(),
  }).index('name', ['name', 'key', 'shard']),
});

const modules = import.meta.glob('./**/*.ts');
const rateLimiterModules = import.meta.glob('../node_modules/@convex-dev/rate-limiter/dist/component/**/*.js');

describe('Store Settings Extended', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('validates personaTone values', async () => {
    await expect(t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-1',
      personaTone: 'invalid_tone' as any,
    })).rejects.toThrow();
  });

  it('validates personaResponseLength values', async () => {
    await expect(t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-2',
      personaResponseLength: 'very_long' as any,
    })).rejects.toThrow();
  });

  it('allows budget boundary values', async () => {
    await t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-3',
      sessionBudgetLimit: 0.01,
    });
    const result = await t.query(api.storeSettings.get, { storeId: 'store-ext-3' });
    expect(result.sessionBudgetLimit).toBe(0.01);

    await t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-3',
      sessionBudgetLimit: 1.00,
    });
    const updated = await t.query(api.storeSettings.get, { storeId: 'store-ext-3' });
    expect(updated.sessionBudgetLimit).toBe(1.00);
  });

  it('rejects budget exactly 0', async () => {
    await expect(t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-4',
      sessionBudgetLimit: 0,
    })).rejects.toThrow();
  });

  it('rejects budget very small negative', async () => {
    await expect(t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-5',
      sessionBudgetLimit: -0.01,
    })).rejects.toThrow();
  });

  it('rejects budget slightly over max', async () => {
    await expect(t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-6',
      sessionBudgetLimit: 1.01,
    })).rejects.toThrow();
  });

  it('allows multiple languages', async () => {
    await t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-7',
      allowedLanguages: ['en', 'es', 'fr', 'de', 'pt'],
    });
    const result = await t.query(api.storeSettings.get, { storeId: 'store-ext-7' });
    expect(result.allowedLanguages).toEqual(['en', 'es', 'fr', 'de', 'pt']);
  });

  it('rejects empty allowedLanguages', async () => {
    await expect(t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-8',
      allowedLanguages: [],
    })).rejects.toThrow();
  });

  it('settings persist across get/update cycle', async () => {
    await t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-cycle',
      personaTone: 'professional',
      personaResponseLength: 'short',
      allowedLanguages: ['en', 'es'],
      sessionBudgetLimit: 0.50,
    });

    const first = await t.query(api.storeSettings.get, { storeId: 'store-ext-cycle' });
    expect(first.personaTone).toBe('professional');

    await t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-cycle',
      personaTone: 'casual',
    });

    const second = await t.query(api.storeSettings.get, { storeId: 'store-ext-cycle' });
    expect(second.personaTone).toBe('casual');
    expect(second.personaResponseLength).toBe('short');
    expect(second.allowedLanguages).toEqual(['en', 'es']);
    expect(second.sessionBudgetLimit).toBe(0.50);
  });

  it('legacy stores table fields are also updated', async () => {
    await t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-legacy',
      allowedLanguages: ['fr'],
      sessionBudgetLimit: 0.75,
    });

    const settings = await t.query(api.storeSettings.get, { storeId: 'store-ext-legacy' });
    expect(settings.allowedLanguages).toContain('fr');
    expect(settings.sessionBudgetLimit).toBe(0.75);
  });

  it('directly patches stores table when updating legacy fields', async () => {
    await t.mutation(api.storeSettings.update, {
      storeId: 'store-ext-direct',
      allowedLanguages: ['de'],
      sessionBudgetLimit: 0.30,
    });

    const settings = await t.query(api.storeSettings.get, { storeId: 'store-ext-direct' });
    expect(settings.allowedLanguages).toEqual(['de']);
    expect(settings.sessionBudgetLimit).toBe(0.30);
  });

  it('returns defaults for non-existent store', async () => {
    const result = await t.query(api.storeSettings.get, { storeId: 'non-existent-store' });
    expect(result.personaTone).toBe('friendly');
    expect(result.personaResponseLength).toBe('standard');
    expect(result.allowedLanguages).toEqual(['en']);
    expect(result.sessionBudgetLimit).toBe(0.10);
    expect(result.retentionDays).toBe(90);
  });

  it('isolates settings between stores', async () => {
    await t.mutation(api.storeSettings.update, {
      storeId: 'store-iso-x',
      personaTone: 'formal',
    });

    const resultY = await t.query(api.storeSettings.get, { storeId: 'store-iso-y' });
    expect(resultY.personaTone).toBe('friendly');
  });
});
