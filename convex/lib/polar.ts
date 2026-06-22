import { v } from 'convex/values';
import {
  internalMutation,
  internalQuery,
  query,
  action,
} from '../_generated/server';
import { internal, components } from '../_generated/api';
import { Polar, type WebhookEventHandlers } from '@convex-dev/polar';
import type { TierId, SubscriptionStatus as FeatureSubscriptionStatus } from './featureGates';
import { resolveFeatures } from './featureGates';

export type ProductKey = 'starterMonthly' | 'starterYearly' | 'growthMonthly' | 'growthYearly' | 'proMonthly' | 'proYearly';

export type PolarProductInfo = {
  name: string;
  priceAmount: number;
  currency: string;
  interval: string;
  description: string | null;
  benefits: string[];
};

export const polar = new Polar(components.polar, {
  products: {
    starterMonthly: process.env.POLAR_PRODUCT_STARTER_MONTHLY!,
    starterYearly: process.env.POLAR_PRODUCT_STARTER_YEARLY!,
    growthMonthly: process.env.POLAR_PRODUCT_GROWTH_MONTHLY!,
    growthYearly: process.env.POLAR_PRODUCT_GROWTH_YEARLY!,
    proMonthly: process.env.POLAR_PRODUCT_PRO_MONTHLY!,
    proYearly: process.env.POLAR_PRODUCT_PRO_YEARLY!,
  },
  server: process.env.POLAR_SANDBOX === 'true' ? 'sandbox' : 'production',
  getUserInfo: async () => {
    throw new Error(
      'getUserInfo is not supported in this app. ' +
        'Use wrapper actions that accept storeId explicitly.',
    );
  },
});

const PRODUCT_KEY_TIER_MAP: Record<ProductKey, TierId> = {
  starterMonthly: 'starter',
  starterYearly: 'starter',
  growthMonthly: 'growth',
  growthYearly: 'growth',
  proMonthly: 'pro',
  proYearly: 'pro',
};

export type TierState = {
  tier: TierId;
  status: FeatureSubscriptionStatus;
  conversationsThisMonth: number;
  conversationLimit: number;
  activeSignals: string[];
  persuasionTechniques: string[];
  whiteLabel: boolean;
  capExceeded: boolean;
  capUtilizationPercent: number;
  trialEndsAt?: number;
  billingUrl?: string;
};

const TIIER_RANK: Record<string, number> = { free: 0, starter: 1, growth: 2, pro: 3 };

export function mapProductKeyToTier(productKey: string | undefined): TierId {
  if (!productKey) return 'free';
  return PRODUCT_KEY_TIER_MAP[productKey as ProductKey] ?? 'free';
}

function mapPolarStatus(
  status: string,
): FeatureSubscriptionStatus {
  if (status === 'canceled') return 'cancelled';
  if (status === 'active') return 'active';
  if (status === 'past_due') return 'past_due';
  if (status === 'trialing') return 'trialing';
  return 'active';
}

export function isActiveSubscriptionStatus(status: string | undefined): boolean {
  return status === 'active' || status === 'trialing';
}

export function checkSubscriptionAccess(store: {
  subscriptionTier?: string;
  subscriptionStatus?: string;
  cancelAtPeriodEnd?: boolean;
  conversationsThisMonth?: number;
  conversationMonth?: string;
  subscriptionPeriodEnd?: number;
  trialEnd?: number;
}): { allowed: boolean; reason?: string } {
  const tier = store.subscriptionTier as TierId | undefined;
  const status = store.subscriptionStatus;
  const currentMonth = new Date().toISOString().slice(0, 7);
  const effectiveCount = (store.conversationMonth === currentMonth || !store.conversationMonth)
    ? (store.conversationsThisMonth ?? 0)
    : 0;

  const isPaidTier = tier === 'starter' || tier === 'growth' || tier === 'pro';

  if (isPaidTier && isActiveSubscriptionStatus(status)) {
    return { allowed: true };
  }

  if (isPaidTier && status === 'cancelled') {
    if (store.cancelAtPeriodEnd === false) {
      return { allowed: true };
    }
    return { allowed: true };
  }

  if (isPaidTier) {
    return { allowed: false, reason: 'Subscription is not active' };
  }

  const features = resolveFeatures(
    tier || 'free',
    (status || 'active') as FeatureSubscriptionStatus,
    store.subscriptionPeriodEnd,
    store.trialEnd,
  );

  const limit = features.conversationLimit;
  if (limit !== Infinity && effectiveCount >= limit) {
    return {
      allowed: false,
      reason: `This store has reached its monthly conversation limit of ${limit} — upgrade for more.`,
    };
  }

  return { allowed: true };
}

function getPolarProductsConfig(): Record<string, string> | undefined {
  try {
    return (polar as any).products as Record<string, string> | undefined;
  } catch {
    return undefined;
  }
}

function mapProductIdToKey(productId: string | undefined): ProductKey | undefined {
  if (!productId) return undefined;
  const config = getPolarProductsConfig();
  if (config) {
    for (const [key, id] of Object.entries(config)) {
      if (id === productId) return key as ProductKey;
    }
  }
  return undefined;
}

async function findStoreByCustomerId(
  ctx: any,
  customerId: string,
  customerExternalId?: string,
) {
  let store = await ctx.db
    .query('stores')
    .withIndex('by_polarCustomerId', (q: any) => q.eq('polarCustomerId', customerId))
    .first();
  if (!store && customerExternalId) {
    store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', (q: any) => q.eq('storeId', customerExternalId))
      .first();
  }
  return store;
}

export const listTierPrices = query({
  args: {},
  handler: async (ctx) => {
    const productsConfig = getPolarProductsConfig();
    if (!productsConfig) return null;

    let products: any[];
    try {
      products = await polar.listProducts(ctx, { includeArchived: false }) as any;
    } catch {
      return null;
    }

    if (!products || products.length === 0) return null;

    const result: Record<string, PolarProductInfo> = {};

    for (const [key, productId] of Object.entries(productsConfig)) {
      const product = products.find((p: any) => p.id === productId);
      if (!product) continue;

      const price = product.prices?.[0];
      result[key] = {
        name: product.name,
        priceAmount: price?.priceAmount ?? 0,
        currency: price?.priceCurrency ?? 'usd',
        interval: price?.recurringInterval ?? 'month',
        description: product.description,
        benefits: product.benefits?.map((b: any) => b.description) ?? [],
      };
    }

    if (Object.keys(result).length === 0) return null;
    return result;
  },
});

export const handleSubscriptionCreated = internalMutation({
  args: {
    customerId: v.string(),
    customerExternalId: v.optional(v.string()),
    subscriptionId: v.string(),
    productId: v.string(),
    currentPeriodEnd: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const store = await findStoreByCustomerId(ctx, args.customerId, args.customerExternalId);
    if (!store) return;

    const tier = mapProductKeyToTier(mapProductIdToKey(args.productId));
    const isNewPaid = store.subscriptionTier === 'free' || store.subscriptionStatus === 'trialing';

    await ctx.db.patch(store._id, {
      subscriptionTier: tier,
      subscriptionStatus: 'active',
      cancelAtPeriodEnd: false,
      subscriptionPeriodEnd: args.currentPeriodEnd,
      polarCustomerId: args.customerId,
      polarSubscriptionId: args.subscriptionId,
      ...(isNewPaid ? { conversationsThisMonth: 0 } : {}),
      updatedAt: Date.now(),
    });
  },
});

export const handleSubscriptionUpdated = internalMutation({
  args: {
    customerId: v.string(),
    customerExternalId: v.optional(v.string()),
    subscriptionId: v.string(),
    productId: v.string(),
    status: v.string(),
    cancelAtPeriodEnd: v.boolean(),
    currentPeriodEnd: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const store = await findStoreByCustomerId(ctx, args.customerId, args.customerExternalId);
    if (!store) return;

    const mappedStatus = mapPolarStatus(args.status);
    const tier = mapProductKeyToTier(mapProductIdToKey(args.productId));
    const prevTier = store.subscriptionTier;
    const isUpgrade = (TIIER_RANK[tier] ?? 0) > (TIIER_RANK[prevTier] ?? 0);

    const updateFields: Record<string, any> = {
      subscriptionTier: tier,
      subscriptionStatus: mappedStatus,
      cancelAtPeriodEnd: args.cancelAtPeriodEnd,
      subscriptionPeriodEnd: args.currentPeriodEnd,
      polarSubscriptionId: args.subscriptionId,
      updatedAt: Date.now(),
    };

    if (isUpgrade) {
      updateFields.conversationsThisMonth = 0;
    }

    await ctx.db.patch(store._id, updateFields as any);
  },
});

export const handleSubscriptionCancelled = internalMutation({
  args: {
    customerId: v.string(),
    customerExternalId: v.optional(v.string()),
    subscriptionId: v.string(),
    currentPeriodEnd: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const store = await findStoreByCustomerId(ctx, args.customerId, args.customerExternalId);
    if (!store) return;

    await ctx.db.patch(store._id, {
      subscriptionTier: store.subscriptionTier,
      subscriptionStatus: 'cancelled',
      cancelAtPeriodEnd: true,
      subscriptionPeriodEnd: args.currentPeriodEnd,
      updatedAt: Date.now(),
    });
  },
});

export const handleSubscriptionRevoked = internalMutation({
  args: {
    customerId: v.string(),
    customerExternalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const store = await findStoreByCustomerId(ctx, args.customerId, args.customerExternalId);
    if (!store) return;

    await ctx.db.patch(store._id, {
      subscriptionTier: 'free',
      subscriptionStatus: 'active',
      cancelAtPeriodEnd: undefined,
      subscriptionPeriodEnd: undefined,
      polarCustomerId: undefined,
      polarSubscriptionId: undefined,
      updatedAt: Date.now(),
    });
  },
});

export const polarEvents: WebhookEventHandlers = {
  'subscription.created': async (ctx, event) => {
    const { data } = event;
    await ctx.runMutation(internal.lib.polar.handleSubscriptionCreated, {
      customerId: data.customer.id,
      customerExternalId: data.customer.externalId ?? undefined,
      subscriptionId: data.id,
      productId: data.product.id,
      currentPeriodEnd: data.currentPeriodEnd?.getTime(),
    });
  },
  'subscription.active': async (ctx, event) => {
    const { data } = event;
    await ctx.runMutation(internal.lib.polar.handleSubscriptionCreated, {
      customerId: data.customer.id,
      customerExternalId: data.customer.externalId ?? undefined,
      subscriptionId: data.id,
      productId: data.product.id,
      currentPeriodEnd: data.currentPeriodEnd?.getTime(),
    });
  },
  'subscription.updated': async (ctx, event) => {
    const { data } = event;
    await ctx.runMutation(internal.lib.polar.handleSubscriptionUpdated, {
      customerId: data.customer.id,
      customerExternalId: data.customer.externalId ?? undefined,
      subscriptionId: data.id,
      productId: data.product.id,
      status: data.status,
      cancelAtPeriodEnd: data.cancelAtPeriodEnd,
      currentPeriodEnd: data.currentPeriodEnd?.getTime(),
    });
  },
  'subscription.canceled': async (ctx, event) => {
    const { data } = event;
    await ctx.runMutation(internal.lib.polar.handleSubscriptionCancelled, {
      customerId: data.customer.id,
      customerExternalId: data.customer.externalId ?? undefined,
      subscriptionId: data.id,
      currentPeriodEnd: data.currentPeriodEnd?.getTime(),
    });
  },
  'subscription.uncanceled': async (ctx, event) => {
    const { data } = event;
    await ctx.runMutation(internal.lib.polar.handleSubscriptionUpdated, {
      customerId: data.customer.id,
      customerExternalId: data.customer.externalId ?? undefined,
      subscriptionId: data.id,
      productId: data.product.id,
      status: data.status,
      cancelAtPeriodEnd: data.cancelAtPeriodEnd,
      currentPeriodEnd: data.currentPeriodEnd?.getTime(),
    });
  },
  'subscription.revoked': async (ctx, event) => {
    const { data } = event;
    await ctx.runMutation(internal.lib.polar.handleSubscriptionRevoked, {
      customerId: data.customer.id,
      customerExternalId: data.customer.externalId ?? undefined,
    });
  },
};

export const generateCheckoutLink = action({
  args: { storeId: v.string(), productKey: v.optional(v.string()) },
  handler: async (ctx, args): Promise<string> => {
    if (!process.env.POLAR_ORGANIZATION_TOKEN) {
      throw new Error('POLAR_ORGANIZATION_TOKEN not configured');
    }
    const store = await ctx.runQuery(internal.stores.getForSync, {
      storeId: args.storeId,
    });
    if (!store) throw new Error('Store not found');

    const productKey = (args.productKey || 'proMonthly') as ProductKey;
    const productsConfig = getPolarProductsConfig();
    const productId = productsConfig?.[productKey];
    if (!productId) throw new Error(`No Polar product ID configured for key: ${productKey}`);

    const { Polar } = await import('@polar-sh/sdk');
    const sdk = new Polar({
      accessToken: process.env.POLAR_ORGANIZATION_TOKEN,
      server: process.env.POLAR_SANDBOX === 'true' ? 'sandbox' : 'production',
    });

    // Find or create customer in Polar directly (bypasses component's stale table)
    const email = store.ownerEmail || `checkout-${args.storeId}@conversell.app`;
    const customerId = await resolvePolarCustomer(sdk, args.storeId, email);

    const origin = store.wpSiteUrl || 'https://example.com';
    const successUrl = `${origin}/wp-admin/admin.php?page=conversell#/billing`;

    // No active subscription — proceed with checkout
    const checkout = await sdk.checkouts.create({
      products: [productId],
      customerId,
      customerEmail: email,
      successUrl,
      embedOrigin: origin,
      allowDiscountCodes: true,
    } as any);
    const checkoutUrl = (checkout as any).url;

    // Persist the Polar customer ID for future use (portal, etc.)
    await ctx.runMutation(internal.lib.polar.setPolarCustomerId, {
      storeId: args.storeId,
      polarCustomerId: customerId,
    });
    await ctx.runMutation(components.polar.lib.insertCustomer, {
      id: customerId,
      userId: args.storeId,
      metadata: undefined,
    });

    return checkoutUrl;
  },
});

async function resolvePolarCustomer(
  sdk: any,
  storeId: string,
  email: string,
): Promise<string> {
  let customerId: string | undefined;
  try {
    const list = await sdk.customers.list({ email, limit: 1 } as any);
    const items = (list as any).result?.items;
    customerId = items?.[0]?.id;
  } catch {
    // lookup failed, will create below
  }
  if (!customerId) {
    const created = await sdk.customers.create({
      type: 'individual',
      email,
      externalId: storeId,
      metadata: { storeId },
    } as any);
    customerId = created.id;
  }
  return customerId!;
}

export const generateCustomerPortalUrl = action({
  args: { storeId: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const store = await ctx.runQuery(internal.stores.getForSync, {
      storeId: args.storeId,
    });
    if (!store) throw new Error('Store not found');

    const { Polar } = await import('@polar-sh/sdk');
    const sdk = new Polar({
      accessToken: process.env.POLAR_ORGANIZATION_TOKEN ?? '',
      server: process.env.POLAR_SANDBOX === 'true' ? 'sandbox' : 'production',
    });

    let customerId = store.polarCustomerId;

    // Verify the stored customer ID is still valid in Polar
    if (customerId) {
      try {
        await sdk.customers.get({ id: customerId } as any);
      } catch {
        customerId = undefined;
      }
    }

    // Recover: customer was deleted or never persisted in Polar
    if (!customerId) {
      const email = store.ownerEmail || `portal-${args.storeId}@conversell.app`;
      customerId = await resolvePolarCustomer(sdk, args.storeId, email);
      await ctx.runMutation(internal.lib.polar.setPolarCustomerId, {
        storeId: args.storeId,
        polarCustomerId: customerId,
      });
    }

    const session = await sdk.customerSessions.create({ customerId } as any);

    return (session as any).customerPortalUrl;
  },
});

export const syncPolarProducts = action({
  args: {},
  handler: async (ctx) => {
    await polar.syncProducts(ctx as any);
  },
});

export const ingestConversationEvent = action({
  args: {
    storeId: v.string(),
    costDollars: v.optional(v.number()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
  },
  handler: async (_ctx, args) => {
    const { Polar } = await import('@polar-sh/sdk');
    const sdk = new Polar({
      accessToken: process.env.POLAR_ORGANIZATION_TOKEN,
      server: process.env.POLAR_SANDBOX === 'true' ? 'sandbox' : 'production',
    });
    const metadata: Record<string, any> = {};
    if (args.costDollars !== undefined) {
      const costCents = Math.round(args.costDollars * 100);
      metadata._cost = { amount: costCents, currency: 'usd' };
    }
    if (args.inputTokens !== undefined || args.outputTokens !== undefined) {
      metadata._llm = {
        vendor: 'openrouter',
        model: 'deepseek/deepseek-v4-flash',
        inputTokens: args.inputTokens ?? 0,
        outputTokens: args.outputTokens ?? 0,
        totalTokens: (args.inputTokens ?? 0) + (args.outputTokens ?? 0),
      };
    }
    await sdk.events.ingest({
      events: [{
        name: 'conversations',
        externalCustomerId: args.storeId,
        metadata,
      }],
    });
  },
});

export const listAllProducts = query({
  args: {},
  handler: async (ctx) => {
    const products = await polar.listProducts(ctx as any);
    const productKeys = Object.keys(getPolarProductsConfig() ?? {});
    return {
      products,
      productKeys,
    };
  },
});

export const checkSubscriptionTier = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', (q) => q.eq('storeId', args.storeId))
      .first();
    if (!store) return { allowed: false, reason: 'Store not found' };

    return checkSubscriptionAccess(store);
  },
});

// NOTE: Convex OCC retries mitigate but do not eliminate race conditions on concurrent
// conversations. At extreme concurrency near cap boundaries, increments may be lost.
// For high-throughput stores, consider using the @convex-dev/aggregate component.
export const checkAndIncrementConversationCount = internalMutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', (q) => q.eq('storeId', args.storeId))
      .first();
    if (!store)
      return {
        allowed: false,
        reason: 'Store not found',
        conversationsThisMonth: 0,
      };

    const currentMonth = new Date().toISOString().slice(0, 7);
    let conversationsThisMonth = store.conversationsThisMonth ?? 0;
    let conversationMonth = store.conversationMonth;
    let emailSent80Percent = store.emailSent80Percent;
    let emailSent100Percent = store.emailSent100Percent;

    if (conversationMonth !== currentMonth) {
      conversationsThisMonth = 0;
      conversationMonth = currentMonth;
      emailSent80Percent = false;
      emailSent100Percent = false;
    }

    conversationsThisMonth += 1;

    const features = resolveFeatures(
      store.subscriptionTier as TierId,
      store.subscriptionStatus as FeatureSubscriptionStatus,
      store.subscriptionPeriodEnd,
      store.trialEnd,
    );

    const limit = features.conversationLimit;
    const overLimit = limit !== Infinity && conversationsThisMonth >= limit;
    const utilizationPercent = limit !== Infinity
      ? Math.round((conversationsThisMonth / limit) * 100)
      : 0;

    const shouldSend80Percent = limit !== Infinity
      && utilizationPercent >= 80
      && !emailSent80Percent;
    const shouldSend100Percent = limit !== Infinity
      && overLimit
      && !emailSent100Percent;

    if (shouldSend80Percent) {
      emailSent80Percent = true;
      const fn = (internal.emails as any).capWarning.sendCap80PercentWarning;
      await ctx.scheduler.runAfter(0, fn, {
        storeEmail: store.ownerEmail,
        storeName: store.wpSiteUrl || store.storeId,
        tier: store.subscriptionTier,
        currentCount: conversationsThisMonth,
        limit: limit,
      });
    }

    if (shouldSend100Percent) {
      emailSent100Percent = true;
      const fn = (internal.emails as any).capWarning.sendCap100PercentBlocked;
      await ctx.scheduler.runAfter(0, fn, {
        storeEmail: store.ownerEmail,
        storeName: store.wpSiteUrl || store.storeId,
        tier: store.subscriptionTier,
        upgradeTier: 'starter',
        upgradeUrl: `${store.wpSiteUrl}/wp-admin/admin.php?page=conversell#/billing`,
      });
    }

    await ctx.db.patch(store._id, {
      conversationsThisMonth,
      conversationMonth,
      ...(emailSent80Percent !== undefined ? { emailSent80Percent } : {}),
      ...(emailSent100Percent !== undefined ? { emailSent100Percent } : {}),
    });

    return {
      allowed: !overLimit,
      conversationsThisMonth,
      overLimit,
      conversationLimit: limit,
      utilizationPercent,
      tier: store.subscriptionTier,
    };
  },
});

export const getStoreTierState = query({
  args: { storeId: v.string() },
  handler: async (ctx, args): Promise<TierState> => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', (q) => q.eq('storeId', args.storeId))
      .first();

    if (!store) throw new Error('Store not found');

    const tier = store.subscriptionTier as TierId;
    const status = store.subscriptionStatus as FeatureSubscriptionStatus;

    const features = resolveFeatures(
      tier,
      status,
      store.subscriptionPeriodEnd,
      store.trialEnd,
    );

    const currentMonth = new Date().toISOString().slice(0, 7);
    const effectiveCount = (store.conversationMonth === currentMonth || !store.conversationMonth)
      ? store.conversationsThisMonth
      : 0;

    const capExceeded = features.conversationLimit !== Infinity
      ? effectiveCount >= features.conversationLimit
      : false;

    return {
      tier,
      status,
      conversationsThisMonth: effectiveCount,
      conversationLimit: features.conversationLimit,
      activeSignals: features.activeSignals,
      persuasionTechniques: features.persuasionTechniques,
      whiteLabel: features.whiteLabel,
      capExceeded,
      capUtilizationPercent: features.conversationLimit !== Infinity
        ? Math.min(100, Math.round((effectiveCount / features.conversationLimit) * 100))
        : 0,
      trialEndsAt: store.trialEnd ?? undefined,
    };
  },
});

export const setPolarCustomerId = internalMutation({
  args: { storeId: v.string(), polarCustomerId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', (q) => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    await ctx.db.patch(store._id, {
      polarCustomerId: args.polarCustomerId,
      updatedAt: Date.now(),
    });
  },
});
