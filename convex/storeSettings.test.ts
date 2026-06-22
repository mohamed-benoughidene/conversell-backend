/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');

describe('Store Settings', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it('returns defaults when no document exists', async () => {
    const result = await t.runQuery(api.storeSettings.get, { storeId: 'test-store' });
    expect(result.personaTone).toBe('friendly');
    expect(result.personaResponseLength).toBe('standard');
    expect(result.allowedLanguages).toEqual(['en']);
    expect(result.sessionBudgetLimit).toBe(0.10);
    expect(result.retentionDays).toBe(90);
  });

  it('can update persona tone', async () => {
    await t.runMutation(api.storeSettings.update, {
      storeId: 'test-store-2',
      personaTone: 'professional',
      personaResponseLength: 'short',
    });

    const result = await t.runQuery(api.storeSettings.get, { storeId: 'test-store-2' });
    expect(result.personaTone).toBe('professional');
    expect(result.personaResponseLength).toBe('short');
  });

  it('accepts allowed languages', async () => {
    await t.runMutation(api.storeSettings.update, {
      storeId: 'test-store-3',
      allowedLanguages: ['en', 'es'],
      sessionBudgetLimit: 0.50,
    });

    const result = await t.runQuery(api.storeSettings.get, { storeId: 'test-store-3' });
    expect(result.allowedLanguages).toEqual(['en', 'es']);
    expect(result.sessionBudgetLimit).toBe(0.50);
  });

  it('rejects empty allowedLanguages', async () => {
    await expect(t.runMutation(api.storeSettings.update, {
      storeId: 'test-store-4',
      allowedLanguages: [],
    })).rejects.toThrow();
  });

  it('rejects sessionBudgetLimit > 1.00', async () => {
    await expect(t.runMutation(api.storeSettings.update, {
      storeId: 'test-store-5',
      sessionBudgetLimit: 2.00,
    })).rejects.toThrow();
  });

  it('rejects sessionBudgetLimit <= 0', async () => {
    await expect(t.runMutation(api.storeSettings.update, {
      storeId: 'test-store-6',
      sessionBudgetLimit: 0,
    })).rejects.toThrow();
  });

  it('partial update preserves existing fields', async () => {
    await t.runMutation(api.storeSettings.update, {
      storeId: 'test-store-7',
      personaTone: 'casual',
      personaResponseLength: 'detailed',
      allowedLanguages: ['en'],
      sessionBudgetLimit: 0.25,
    });

    await t.runMutation(api.storeSettings.update, {
      storeId: 'test-store-7',
      personaTone: 'formal',
    });

    const result = await t.runQuery(api.storeSettings.get, { storeId: 'test-store-7' });
    expect(result.personaTone).toBe('formal');
    expect(result.personaResponseLength).toBe('detailed');
  });
});
