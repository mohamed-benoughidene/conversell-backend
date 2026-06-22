import { v } from 'convex/values';
import { mutation, query, action, internalMutation, internalQuery } from './_generated/server';
import { api, internal } from './_generated/api';

export const updateSiteUrl = mutation({
  args: {
    storeId: v.string(),
    siteUrl: v.string(),
    currency: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) throw new Error(`Store not found: ${args.storeId}`);

    let normalized = args.siteUrl.trim();
    normalized = normalized.replace(/\/+$/, '');
    try {
      const parsed = new URL(normalized);
      parsed.hostname = parsed.hostname.toLowerCase();
      normalized = parsed.toString().replace(/\/+$/, '');
    } catch {
      normalized = normalized.toLowerCase();
    }

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (store.wpSiteUrl !== normalized) {
      patch.wpSiteUrl = normalized;
    }
    if (args.currency && store.currency !== args.currency) {
      patch.currency = args.currency;
    }
    if (Object.keys(patch).length > 1) {
      await ctx.db.patch(store._id, patch);
    }
  },
});

const ALGORITHM = { name: 'AES-GCM', length: 256 };

function hexToBytes(hex: string): ArrayBuffer {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes.buffer as ArrayBuffer;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function encrypt(plaintext: string): Promise<string> {
  const keyHex = process.env.CONVERSELL_ENCRYPTION_KEY;
  if (!keyHex) throw new Error('CONVERSELL_ENCRYPTION_KEY not set');
  const keyBytes = hexToBytes(keyHex);
  const key = await crypto.subtle.importKey('raw', keyBytes, ALGORITHM, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt({ ...ALGORITHM, iv }, key, encoded);
  return bytesToHex(iv) + ':' + bytesToHex(new Uint8Array(ciphertext));
}

async function decrypt(stored: string): Promise<string> {
  const [ivHex, ctHex] = stored.split(':');
  const keyHex = process.env.CONVERSELL_ENCRYPTION_KEY;
  if (!keyHex) throw new Error('CONVERSELL_ENCRYPTION_KEY not set');
  const keyBytes = hexToBytes(keyHex);
  const key = await crypto.subtle.importKey('raw', keyBytes, ALGORITHM, false, ['decrypt']);
  const iv = hexToBytes(ivHex);
  const ciphertext = hexToBytes(ctHex);
  const plaintext = await crypto.subtle.decrypt({ ...ALGORITHM, iv }, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

async function generateMagicLinkToken(storeId: string, email: string, _wpSiteUrl: string): Promise<string> {
  const secret = process.env.MAGIC_LINK_SECRET;
  if (!secret) throw new Error('MAGIC_LINK_SECRET not set');
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const payload = `${storeId}:${email}:${Date.now()}`;
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  const token = btoa(payload) + '.' + btoa(String.fromCharCode(...new Uint8Array(signature)));
  return token;
}

async function verifyMagicLinkSignature(token: string, storeId: string, email: string): Promise<boolean> {
  const secret = process.env.MAGIC_LINK_SECRET;
  if (!secret) throw new Error('MAGIC_LINK_SECRET not set');
  const encoder = new TextEncoder();
  const payload = `${storeId}:${email}:`;
  const savedPayload = token.split('.')[0];
  const decodedPayload = atob(savedPayload);
  const savedTimestamp = decodedPayload.replace(payload, '');
  const reconstructed = `${storeId}:${email}:${savedTimestamp}`;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const parts = token.split('.');
  const expectedSig = Uint8Array.from(atob(parts[1]), c => c.charCodeAt(0));
  return crypto.subtle.verify('HMAC', key, expectedSig, encoder.encode(reconstructed));
}

export const saveApiKeys = mutation({
  args: {
    storeId: v.string(),
    consumerKey: v.string(),
    consumerSecret: v.string(),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) throw new Error(`Store not found: ${args.storeId}`);

    const encrypted = await encrypt(JSON.stringify({
      consumerKey: args.consumerKey,
      consumerSecret: args.consumerSecret,
    }));

    await ctx.db.patch(store._id, {
      apiKeyEncrypted: encrypted,
      apiKeyStatus: 'unvalidated',
      status: 'active',
      updatedAt: Date.now(),
    });

    await ctx.scheduler.runAfter(0, api.stores.validateApiKeysAction, { storeId: args.storeId });
  },
});

export const rotateApiKeys = mutation({
  args: {
    storeId: v.string(),
    newConsumerKey: v.string(),
    newConsumerSecret: v.string(),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) throw new Error(`Store not found: ${args.storeId}`);

    const encrypted = await encrypt(JSON.stringify({
      consumerKey: args.newConsumerKey,
      consumerSecret: args.newConsumerSecret,
    }));

    await ctx.db.patch(store._id, {
      apiKeyEncrypted: encrypted,
      apiKeyStatus: 'unvalidated',
      updatedAt: Date.now(),
    });
  },
});

export const revokeApiKeys = mutation({
  args: {
    storeId: v.string(),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) throw new Error(`Store not found: ${args.storeId}`);

    await ctx.db.patch(store._id, {
      apiKeyStatus: 'invalid',
      status: 'disconnected',
      updatedAt: Date.now(),
    });
  },
});

export const getStore = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return null;
    const { apiKeyEncrypted: _, ...rest } = store;
    return rest;
  },
});

export const getStoreStatus = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return null;
    return {
      status: store.status,
      syncStatus: store.syncStatus,
      subscriptionTier: store.subscriptionTier,
      apiKeyStatus: store.apiKeyStatus,
      conversationsThisMonth: store.conversationsThisMonth,
      lastSyncError: store.lastSyncError,
    };
  },
});

export const getForSync = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return null;
    return store;
  },
});

export const getDecryptedApiKeys = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store || !store.apiKeyEncrypted) return null;
    const decrypted = await decrypt(store.apiKeyEncrypted);
    return JSON.parse(decrypted) as { consumerKey: string; consumerSecret: string };
  },
});

export const registerStore = mutation({
  args: {
    email: v.string(),
    wpSiteUrl: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const cleanedSiteUrl = args.wpSiteUrl;
    const cleanedEmail = args.email;

    let normalizedSiteUrl = cleanedSiteUrl.trim();
    normalizedSiteUrl = normalizedSiteUrl.replace(/\/+$/, '');
    try {
      const parsed = new URL(normalizedSiteUrl);
      parsed.hostname = parsed.hostname.toLowerCase();
      normalizedSiteUrl = parsed.toString().replace(/\/+$/, '');
    } catch {
      normalizedSiteUrl = normalizedSiteUrl.toLowerCase();
    }

    let existingStore = await ctx.db
      .query('stores')
      .withIndex('by_wpSiteUrl', q => q.eq('wpSiteUrl', normalizedSiteUrl))
      .order('asc')
      .first();

    if (!existingStore) {
      existingStore = await ctx.db
        .query('stores')
        .withIndex('by_wpSiteUrl', q => q.eq('wpSiteUrl', normalizedSiteUrl + '/'))
        .order('asc')
        .first();
    }

    if (existingStore) {
      const token = await generateMagicLinkToken(existingStore.storeId, args.email, args.wpSiteUrl);

      await ctx.db.patch(existingStore._id, {
        status: 'pending_activation',
        ownerEmail: cleanedEmail,
        wpSiteUrl: normalizedSiteUrl,
        updatedAt: now,
      });

      await ctx.db.insert('magicLinkTokens', {
        token,
        storeId: existingStore.storeId,
        email: args.email,
        wpSiteUrl: args.wpSiteUrl,
        expiresAt: now + 24 * 60 * 60 * 1000,
        used: false,
        createdAt: now,
      });

      await ctx.scheduler.runAfter(0, internal.email.sendMagicLink, {
        email: args.email,
        storeId: existingStore.storeId,
        token,
        wpSiteUrl: args.wpSiteUrl,
      });

      return { storeId: existingStore.storeId, token };
    }

    const storeId = crypto.randomUUID();
    const token = await generateMagicLinkToken(storeId, args.email, args.wpSiteUrl);

    await ctx.db.insert('stores', {
      storeId,
      wpSiteUrl: normalizedSiteUrl,
      ownerEmail: cleanedEmail,
      apiKeyEncrypted: '',
      apiKeyStatus: 'unvalidated',
      status: 'pending_activation',
      syncStatus: 'never_synced',
      subscriptionTier: 'free',
      subscriptionStatus: 'active',
      conversationsThisMonth: 0,
      conversationMonth: new Date().toISOString().slice(0, 7),
      allowedLanguages: ['en'],
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert('magicLinkTokens', {
      token,
      storeId,
      email: args.email,
      wpSiteUrl: args.wpSiteUrl,
      expiresAt: now + 24 * 60 * 60 * 1000,
      used: false,
      createdAt: now,
    });

    await ctx.scheduler.runAfter(0, internal.email.sendMagicLink, {
      email: args.email,
      storeId,
      token,
      wpSiteUrl: args.wpSiteUrl,
    });

    return { storeId, token };
  },
});

export const deactivateStore = mutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    await ctx.db.patch(store._id, {
      apiKeyEncrypted: '',
      apiKeyStatus: 'unvalidated',
      status: 'disconnected',
      updatedAt: Date.now(),
    });
  },
});

export const validateMagicLink = query({
  args: {
    token: v.string(),
    wpSiteUrl: v.string(),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db
      .query('magicLinkTokens')
      .withIndex('by_token', q => q.eq('token', args.token))
      .first();

    if (!doc) return { valid: false, reason: 'Token not found' };
    if (doc.used) return { valid: false, reason: 'Token already used' };
    if (doc.expiresAt < Date.now()) return { valid: false, reason: 'Token expired' };
    if (doc.wpSiteUrl !== args.wpSiteUrl) return { valid: false, reason: 'Site URL mismatch' };

    const signatureValid = await verifyMagicLinkSignature(args.token, doc.storeId, doc.email);
    if (!signatureValid) return { valid: false, reason: 'Invalid signature' };

    return { valid: true, storeId: doc.storeId, email: doc.email };
  },
});

export const cleanupExpiredTokens = internalMutation({
  args: {},
  handler: async (ctx) => {
    const tokens = await ctx.db.query('magicLinkTokens').collect();
    const now = Date.now();
    let removed = 0;
    for (const token of tokens) {
      if (token.expiresAt < now) {
        await ctx.db.delete(token._id);
        removed++;
      } else if (token.used && token.createdAt < now - 7 * 24 * 60 * 60 * 1000) {
        await ctx.db.delete(token._id);
        removed++;
      }
    }
    return { removed };
  },
});

export const resetMonthlyCounters = internalMutation({
  args: {},
  handler: async (ctx) => {
    const currentMonth = new Date().toISOString().slice(0, 7);
    const stores = await ctx.db.query('stores').collect();
    let reset = 0;
    for (const store of stores) {
      if (store.conversationMonth !== currentMonth) {
        await ctx.db.patch(store._id, {
          conversationsThisMonth: 0,
          conversationMonth: currentMonth,
          updatedAt: Date.now(),
        });
        reset++;
      }
    }
    return { reset };
  },
});

export const patchCurrency = internalMutation({
  args: { storeId: v.string(), currency: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store || store.currency === args.currency) return;
    await ctx.db.patch(store._id, { currency: args.currency, updatedAt: Date.now() });
  },
});

export const validateApiKeysAction = action({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    try {
      const store = await ctx.runQuery(internal.stores.getForSync, { storeId: args.storeId });
      if (!store) return;

      const keys = await ctx.runQuery(internal.stores.getDecryptedApiKeys, { storeId: args.storeId });
      if (!keys) return;

      const auth = btoa(`${keys.consumerKey}:${keys.consumerSecret}`);
      const baseUrl = `${store.wpSiteUrl.replace(/\/$/, '')}/wp-json/wc/v3`;

      const res = await fetch(`${baseUrl}/system_status`, {
        headers: { Authorization: `Basic ${auth}` },
      });

      if (res.ok) {
        const systemData = await res.json() as { environment?: { currency?: string } };
        const currency = systemData?.environment?.currency;
        if (currency) {
          await ctx.runMutation(internal.stores.patchCurrency, { storeId: args.storeId, currency });
        }
        await ctx.runMutation(internal.stores.setApiKeyValid, { storeId: args.storeId });
        await ctx.scheduler.runAfter(0, api.products.syncAll, { storeId: args.storeId });
      } else {
        await ctx.runMutation(internal.stores.setApiKeyInvalid, { storeId: args.storeId });
      }
    } catch {
      await ctx.runMutation(internal.stores.setApiKeyInvalid, { storeId: args.storeId });
    }
  },
});

export const getAllowedLanguages = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return ['en'];
    return (store.allowedLanguages?.length ? store.allowedLanguages : ['en']) as string[];
  },
});

export const incrementConversationCount = internalMutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    await ctx.db.patch(store._id, {
      conversationsThisMonth: store.conversationsThisMonth + 1,
      updatedAt: Date.now(),
    });
  },
});

export const setApiKeyValid = internalMutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    await ctx.db.patch(store._id, {
      apiKeyStatus: 'valid',
      updatedAt: Date.now(),
    });
  },
});

export const setApiKeyInvalid = internalMutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    await ctx.db.patch(store._id, {
      apiKeyStatus: 'invalid',
      updatedAt: Date.now(),
    });
  },
});

export const setAllowedLanguages = internalMutation({
  args: { storeId: v.string(), languages: v.array(v.string()) },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    await ctx.db.patch(store._id, { allowedLanguages: args.languages, updatedAt: Date.now() });
  },
});

export const claimStore = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const doc = await ctx.db
      .query('magicLinkTokens')
      .withIndex('by_token', q => q.eq('token', args.token))
      .first();
    if (!doc) throw new Error('Token not found');
    if (doc.used) throw new Error('Token already used');
    if (doc.expiresAt < Date.now()) throw new Error('Token expired');

    await ctx.db.patch(doc._id, { used: true });

    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', doc.storeId))
      .first();
    if (store) {
      await ctx.db.patch(store._id, {
        status: 'email_verified',
        updatedAt: Date.now(),
      });
    }
  },
});

export const setTestWebhookSecret = mutation({
  args: {
    storeId: v.string(),
    webhookSecret: v.string(),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) throw new Error('Store not found');
    await ctx.db.patch(store._id, { webhookSecret: args.webhookSecret, updatedAt: Date.now() });
  },
});

export const setAdminSecret = mutation({
  args: { storeId: v.id('stores'), adminSecret: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.storeId, { adminSecret: args.adminSecret });
  },
});

export const getStoreById = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
  },
});

export const getByPolarCustomerId = internalQuery({
  args: { customerId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query('stores')
      .withIndex('by_polarCustomerId', q => q.eq('polarCustomerId', args.customerId))
      .first();
  },
});

export const listActiveStores = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query('stores')
      .withIndex('by_status', q => q.eq('status', 'active'))
      .collect();
  },
});

export const hasActiveStores = internalQuery({
  args: {},
  handler: async (ctx) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_status', q => q.eq('status', 'active'))
      .first();
    return store !== null;
  },
});

export const getThemeConfig = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();

    const config = store?.themeConfig;
    if (!config) return null;

    if ('activeMode' in config || 'light' in config || 'lightTheme' in config || 'darkTheme' in config) {
      return {
        activeMode: 'light',
        light: {},
        dark: {},
        ...config,
      };
    }

    return {
      activeMode: 'light' as const,
      light: config,
      dark: {},
    };
  },
});

const updateThemeConfigValidator = v.optional(v.object({
  activeMode: v.optional(v.union(v.literal('light'), v.literal('dark'))),
  lightTheme: v.optional(v.string()),
  darkTheme: v.optional(v.string()),
  light: v.optional(v.object({
    accent: v.optional(v.string()),
    accentRgb: v.optional(v.string()),
    onAccent: v.optional(v.string()),
    textPrimary: v.optional(v.string()),
    textSecondary: v.optional(v.string()),
    textPlaceholder: v.optional(v.string()),
    textDisclaimer: v.optional(v.string()),
    iconMuted: v.optional(v.string()),
    surfacePanel: v.optional(v.string()),
    surfaceInput: v.optional(v.string()),
    surfaceSecondary: v.optional(v.string()),
    surfaceInteractiveHover: v.optional(v.string()),
    surfaceInteractiveActive: v.optional(v.string()),
    surfaceInteractiveElevatedHover: v.optional(v.string()),
    borderSubtle: v.optional(v.string()),
    borderGlass: v.optional(v.string()),
    borderChip: v.optional(v.string()),
    link: v.optional(v.string()),
    codeSurface: v.optional(v.string()),
    codeBorder: v.optional(v.string()),
    accentFillSoft: v.optional(v.string()),
    accentFillStrong: v.optional(v.string()),
    focusRing: v.optional(v.string()),
    overlayBackdrop: v.optional(v.string()),
  })),
  dark: v.optional(v.object({
    accent: v.optional(v.string()),
    accentRgb: v.optional(v.string()),
    onAccent: v.optional(v.string()),
    textPrimary: v.optional(v.string()),
    textSecondary: v.optional(v.string()),
    textPlaceholder: v.optional(v.string()),
    textDisclaimer: v.optional(v.string()),
    iconMuted: v.optional(v.string()),
    surfacePanel: v.optional(v.string()),
    surfaceInput: v.optional(v.string()),
    surfaceSecondary: v.optional(v.string()),
    surfaceInteractiveHover: v.optional(v.string()),
    surfaceInteractiveActive: v.optional(v.string()),
    surfaceInteractiveElevatedHover: v.optional(v.string()),
    borderSubtle: v.optional(v.string()),
    borderGlass: v.optional(v.string()),
    borderChip: v.optional(v.string()),
    link: v.optional(v.string()),
    codeSurface: v.optional(v.string()),
    codeBorder: v.optional(v.string()),
    accentFillSoft: v.optional(v.string()),
    accentFillStrong: v.optional(v.string()),
    focusRing: v.optional(v.string()),
    overlayBackdrop: v.optional(v.string()),
  })),
  accent: v.optional(v.string()),
  accentRgb: v.optional(v.string()),
  onAccent: v.optional(v.string()),
  textPrimary: v.optional(v.string()),
  textSecondary: v.optional(v.string()),
  textPlaceholder: v.optional(v.string()),
  textDisclaimer: v.optional(v.string()),
  surfacePanel: v.optional(v.string()),
  surfaceInput: v.optional(v.string()),
  surfaceSecondary: v.optional(v.string()),
  surfaceInteractiveHover: v.optional(v.string()),
  surfaceInteractiveActive: v.optional(v.string()),
  surfaceInteractiveElevatedHover: v.optional(v.string()),
  borderSubtle: v.optional(v.string()),
  borderGlass: v.optional(v.string()),
  link: v.optional(v.string()),
  fontFamily: v.optional(v.string()),
  fontWeightRegular: v.optional(v.number()),
  fontWeightInput: v.optional(v.number()),
  fontWeightMedium: v.optional(v.number()),
  fontWeightStrong: v.optional(v.number()),
  fontWeightCtaPrimary: v.optional(v.number()),
  fontSizeBody: v.optional(v.string()),
  fontSizeLabel: v.optional(v.string()),
  radiusShellCompact: v.optional(v.string()),
  radiusShellPanel: v.optional(v.string()),
  radiusCard: v.optional(v.string()),
  radiusCta: v.optional(v.string()),
  radiusPill: v.optional(v.string()),
  shadowShellElevated: v.optional(v.string()),
  shadowShellSide: v.optional(v.string()),
  shadowInteractiveHover: v.optional(v.string()),
  glassBlur: v.optional(v.string()),
  glassSaturate: v.optional(v.string()),
  glassEffectAlphaStart: v.optional(v.number()),
  glassEffectAlphaEnd: v.optional(v.number()),
}));

export const updateThemeConfig = mutation({
  args: {
    storeId: v.string(),
    themeConfig: updateThemeConfigValidator,
    secret: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) throw new Error(`Store not found: ${args.storeId}`);

    if (store.webhookSecret) {
      if (!args.secret || args.secret !== store.webhookSecret) {
        throw new Error('Unauthorized: invalid admin secret');
      }
    }

    await ctx.db.patch(store._id, {
      themeConfig: args.themeConfig,
      updatedAt: Date.now(),
    });
  },
});
