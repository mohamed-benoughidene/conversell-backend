import { v } from 'convex/values';
import { mutation, query } from './_generated/server';

const DEFAULTS = {
  personaTone: 'friendly' as const,
  personaResponseLength: 'standard' as const,
  allowedLanguages: ['en'],
  sessionBudgetLimit: 0.10,
};

export const get = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const [settings, store, retConfig, webhook] = await Promise.all([
      ctx.db.query('storeSettings').withIndex('by_storeId', q => q.eq('storeId', args.storeId)).first(),
      ctx.db.query('stores').withIndex('by_storeId', q => q.eq('storeId', args.storeId)).first(),
      ctx.db.query('retentionConfigs').withIndex('by_storeId', q => q.eq('storeId', args.storeId)).first(),
      ctx.db.query('webhookConfigs').withIndex('by_storeId', q => q.eq('storeId', args.storeId)).first(),
    ]);

    return {
      personaTone: settings?.personaTone ?? DEFAULTS.personaTone,
      personaResponseLength: settings?.personaResponseLength ?? DEFAULTS.personaResponseLength,
      allowedLanguages: settings?.allowedLanguages ?? store?.allowedLanguages ?? DEFAULTS.allowedLanguages,
      sessionBudgetLimit: settings?.sessionBudgetLimit ?? store?.sessionBudgetLimit ?? DEFAULTS.sessionBudgetLimit,
      retentionDays: retConfig?.retentionDays ?? 90,
      crmWebhookUrl: webhook?.webhookUrl ?? null,

    };
  },
});

export const update = mutation({
  args: {
    storeId: v.string(),
    personaTone: v.optional(v.union(v.literal('friendly'), v.literal('professional'), v.literal('casual'), v.literal('formal'))),
    personaResponseLength: v.optional(v.union(v.literal('short'), v.literal('standard'), v.literal('detailed'))),
    allowedLanguages: v.optional(v.array(v.string())),
    sessionBudgetLimit: v.optional(v.float64()),
  },
  handler: async (ctx, args) => {
    if (args.allowedLanguages !== undefined && args.allowedLanguages.length === 0) {
      throw new Error('At least one language must be allowed');
    }
    if (args.sessionBudgetLimit !== undefined && (args.sessionBudgetLimit <= 0 || args.sessionBudgetLimit > 1.00)) {
      throw new Error('sessionBudgetLimit must be > 0 and ≤ 1.00');
    }

    const existing = await ctx.db
      .query('storeSettings')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();

    const settingsPatch: Record<string, any> = { updatedAt: Date.now() };
    if (args.personaTone !== undefined) settingsPatch.personaTone = args.personaTone;
    if (args.personaResponseLength !== undefined) settingsPatch.personaResponseLength = args.personaResponseLength;
    if (args.allowedLanguages !== undefined) settingsPatch.allowedLanguages = args.allowedLanguages;
    if (args.sessionBudgetLimit !== undefined) settingsPatch.sessionBudgetLimit = args.sessionBudgetLimit;

    if (Object.keys(settingsPatch).length > 1) {
      if (existing) {
        await ctx.db.patch(existing._id, settingsPatch);
      } else {
        await ctx.db.insert('storeSettings', {
          storeId: args.storeId,
          personaTone: args.personaTone ?? 'friendly',
          personaResponseLength: args.personaResponseLength ?? 'standard',
          allowedLanguages: args.allowedLanguages ?? ['en'],
          sessionBudgetLimit: args.sessionBudgetLimit ?? 0.10,
          updatedAt: Date.now(),
        });
      }
    }

    if (args.allowedLanguages !== undefined || args.sessionBudgetLimit !== undefined) {
      const store = await ctx.db
        .query('stores')
        .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
        .first();
      if (store) {
        const storePatch: Record<string, any> = {};
        if (args.allowedLanguages !== undefined) storePatch.allowedLanguages = args.allowedLanguages;
        if (args.sessionBudgetLimit !== undefined) storePatch.sessionBudgetLimit = args.sessionBudgetLimit;
        storePatch.updatedAt = Date.now();
        await ctx.db.patch(store._id, storePatch);
      }
    }

    return { success: true };
  },
});
