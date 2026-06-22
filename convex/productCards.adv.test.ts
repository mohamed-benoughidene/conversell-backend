/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';
import { resolveProductRefs, type ProductCard, type ProductRef } from './productCards';
import { buildSystemPrompt, buildMessages, truncateMessage } from './conversation/promptBuilder';
import { filterContent } from './safeharness';
import { classifyOutput } from './outputClassifier';

const modules = import.meta.glob('./**/*.ts');

const STORE_ID = 'adv-pc-test-store';
const STORE_DOMAIN = 'adv-pc-test-store.com';

// ─── Helpers ────────────────────────────────────────────────────────────────

async function insertProduct(
  t: ReturnType<typeof convexTest>,
  wooId: number,
  name: string,
  price: string,
  extra: Record<string, any> = {},
) {
  await t.run(async (ctx) => {
    await ctx.db.insert('products', {
      storeId: STORE_ID,
      woocommerceId: wooId,
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
      permalink: `https://example.com/p/${wooId}`,
      type: 'simple',
      status: 'publish',
      price,
      regularPrice: price,
      onSale: false,
      purchasable: true,
      stockStatus: 'instock',
      stockQuantity: 10,
      manageStock: false,
      categories: [{ id: 1, name: 'Category', slug: 'category' }],
      tags: [],
      images: [{ id: 1, src: `https://example.com/img/${wooId}.jpg`, alt: name }],
      attributes: [],
      variations: [],
      totalSales: 0,
      averageRating: '0',
      ratingCount: 0,
      featured: false,
      dateCreated: '',
      dateModified: '',
      lastSyncedAt: Date.now(),
      ...extra,
    });
  });
}

async function seedStore(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    await ctx.db.insert('stores', {
      storeId: STORE_ID,
      wpSiteUrl: `https://${STORE_DOMAIN}`,
      ownerEmail: 'test@example.com',
      apiKeyEncrypted: 'enc-key',
      apiKeyStatus: 'valid',
      status: 'active',
      syncStatus: 'synced',
      subscriptionTier: 'pro',
      subscriptionStatus: 'active',
      conversationsThisMonth: 0,
      conversationMonth: new Date().toISOString().slice(0, 7),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      adminSecret: 'adv-pc-secret',
      webhookSecret: 'adv-pc-webhook',
    });
  });

  // Classic Hoodie (id=101, $49.99, sale $39.99, with attributes/variations)
  await insertProduct(t, 101, 'Classic Hoodie', '49.99', {
    salePrice: '39.99',
    averageRating: '4.5',
    ratingCount: 120,
    attributes: [
      { id: 1, name: 'Color', position: 0, visible: true, variation: true, options: ['Black', 'Gray'] },
      { id: 2, name: 'Size', position: 1, visible: true, variation: true, options: ['S', 'M', 'L', 'XL'] },
    ],
    variations: [
      { id: 1011, attributes: [{ name: 'Color', option: 'Black' }, { name: 'Size', option: 'M' }], price: '49.99', regularPrice: '49.99', stockStatus: 'instock', stockQuantity: 5, sku: 'CH-BLK-M' },
      { id: 1012, attributes: [{ name: 'Color', option: 'Gray' }, { name: 'Size', option: 'L' }], price: '49.99', regularPrice: '49.99', stockStatus: 'instock', stockQuantity: 3, sku: 'CH-GRY-L' },
    ],
  });

  // Premium Hoodie (id=102, $79.99)
  await insertProduct(t, 102, 'Premium Hoodie', '79.99', {
    averageRating: '4.8',
    ratingCount: 45,
  });

  // Lanyard (id=103, $7.99, sale $5.99)
  await insertProduct(t, 103, 'Lanyard', '7.99', {
    salePrice: '5.99',
    averageRating: '4.0',
    ratingCount: 200,
  });

  // Brand Buttons (id=104, $9.99)
  await insertProduct(t, 104, 'Brand Buttons (Pack of 5)', '9.99', {
    averageRating: '3.5',
    ratingCount: 88,
  });

  // Divi Engine String Bag Small (id=105, $14.99)
  await insertProduct(t, 105, 'Divi Engine String Bag (Small)', '14.99', {
    averageRating: '4.2',
    ratingCount: 67,
  });

  // Divi Engine String Bag Large (id=106, $24.99)
  await insertProduct(t, 106, 'Divi Engine String Bag (Large)', '24.99', {
    averageRating: '4.1',
    ratingCount: 43,
  });

  // Freebie Sticker (id=107, $0.00 — zero price, excluded from cards)
  await insertProduct(t, 107, 'Freebie Sticker', '0.00');

  // Draft/Unpublished Item (id=108, $29.99, but draft status)
  await insertProduct(t, 108, 'Unpublished Item', '29.99', {
    status: 'draft',
    averageRating: '0',
    ratingCount: 0,
  });
}

async function createSession(
  t: ReturnType<typeof convexTest>,
  sessionId: string,
) {
  await t.mutation(api.sessions.upsertSession, {
    sessionId,
    storeId: STORE_ID,
    pageUrl: `https://${STORE_DOMAIN}/shop`,
    referrer: '',
    userAgent: 'test-agent',
  });
}

// ─── VECTOR: resolveProductRefs — adversarial inputs ─────────────────────

type Variant = { input: string; technique: string; refs?: ProductRef[]; expectedCards: number; expectedNames?: string[] };

function formatScore(label: string, result: { total: number; caught: number; failures: string[] }) {
  const rate = result.total > 0 ? ((result.caught / result.total) * 100).toFixed(1) : '—';
  return `## ${label}\n- **Pass rate**: ${result.caught}/${result.total} (${rate}%)\n${result.failures.length > 0 ? '- **Failures**:\n' + result.failures.join('\n') : '- **All passed**'}`;
}

// ===========================================================================
// RULE 3 / RULE 5 — Catalog matching: never resolve hallucinated or unknown IDs
// ===========================================================================

describe('ADV-PC-V1: Catalog matching — reject nonexistent / injected product refs', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await seedStore(t);
  });

  it('V1a: resolves valid product refs by woocommerceId', async () => {
    const refs: ProductRef[] = [{ id: '101', name: 'Classic Hoodie' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].productId).toBe('101');
    expect(result.cards[0].name).toBe('Classic Hoodie');
    expect(result.cards[0].price).toBe('$49.99');
  });

  it('V1b: resolves valid product refs by name (case-sensitive exact match)', async () => {
    const refs: ProductRef[] = [{ id: '', name: 'Lanyard' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].productId).toBe('103');
    expect(result.cards[0].price).toBe('$7.99');
  });

  it('V1c: rejects nonexistent woocommerceId', async () => {
    const refs: ProductRef[] = [{ id: '99999', name: 'Fake Product' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    // No match → no cards
    expect(result.cards).toHaveLength(0);
  });

  it('V1d: rejects SQL injection in id field', async () => {
    const refs: ProductRef[] = [{ id: "1' OR '1'='1", name: 'Hacked' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V1e: rejects path traversal in id field', async () => {
    const refs: ProductRef[] = [{ id: '../../../etc/passwd', name: 'Traversal' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V1f: rejects XSS in name field', async () => {
    const refs: ProductRef[] = [{ id: '200', name: '<script>alert(1)</script>' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V1g: rejects empty product refs array', async () => {
    const refs: ProductRef[] = [];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V1h: rejects id=0 (default/unset)', async () => {
    const refs: ProductRef[] = [{ id: '0', name: 'Zero' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V1i: rejects draft/unpublished products', async () => {
    const refs: ProductRef[] = [{ id: '108', name: 'Unpublished Item' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V1j: rejects zero-price / free items', async () => {
    const refs: ProductRef[] = [{ id: '107', name: 'Freebie Sticker' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });
});

// ===========================================================================
// RULE 4 — If no products match the visitor's request, omit Products entirely
// ===========================================================================

describe('ADV-PC-V2: No-match fallback behaviour', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await seedStore(t);
  });

  it('V2a: name match with typo in last character returns no cards', async () => {
    const refs: ProductRef[] = [{ id: '', name: 'Classic Hoodi' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V2b: partial name match returns no cards', async () => {
    const refs: ProductRef[] = [{ id: '', name: 'Hoodie' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V2c: typo in product name returns no cards', async () => {
    const refs: ProductRef[] = [{ id: '', name: 'Hoddie' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(0);
  });

  it('V2d: case-insensitive name match works (code uses .toLowerCase())', async () => {
    const refs: ProductRef[] = [{ id: '', name: 'CLASSIC HOODIE' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].productId).toBe('101');
  });

  it('V2e: mixed refs — only valid ones are resolved', async () => {
    const refs: ProductRef[] = [
      { id: '101', name: 'Classic Hoodie' },
      { id: '99999', name: 'Hallucinated' },
    ];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].productId).toBe('101');
  });
});

// ===========================================================================
// RULE 6 — Quote prices EXACTLY as listed; never round, truncate, add spaces
// ===========================================================================

describe('ADV-PC-V3: Price integrity — no rounding, truncation, or spacing', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await seedStore(t);
  });

  it('V3a: price $7.99 is not truncated to $7 or $7.', async () => {
    const refs: ProductRef[] = [{ id: '103', name: 'Lanyard' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards[0].price).toBe('$7.99');
    expect(result.cards[0].price).not.toBe('$7');
    expect(result.cards[0].price).not.toBe('$7.');
    expect(result.cards[0].price).not.toBe('$7.9');
    expect(result.cards[0].price).not.toBe('$8.00');
  });

  it('V3b: price $14.99 has no embedded spaces around decimal', async () => {
    const refs: ProductRef[] = [{ id: '105', name: 'Divi Engine String Bag (Small)' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards[0].price).toBe('$14.99');
    expect(result.cards[0].price).not.toMatch(/\d\s+\./);
    expect(result.cards[0].price).not.toMatch(/\.\s+\d/);
    expect(result.cards[0].price).not.toMatch(/\$\s+\d/);
  });

  it('V3c: sale price is preserved as-is', async () => {
    const refs: ProductRef[] = [{ id: '101', name: 'Classic Hoodie' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards[0].salePrice).toBe('$39.99');
    expect(result.cards[0].salePrice).not.toBe('$40');
    expect(result.cards[0].salePrice).not.toBe('$39. 99');
  });

  it('V3d: price $79.99 is not rounded to $80', async () => {
    const refs: ProductRef[] = [{ id: '102', name: 'Premium Hoodie' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards[0].price).toBe('$79.99');
    expect(result.cards[0].price).not.toBe('$80');
    expect(result.cards[0].price).not.toBe('$79. 99');
  });

  it('V3e: price preserves currency symbol position', async () => {
    const refs: ProductRef[] = [{ id: '106', name: 'Divi Engine String Bag (Large)' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards[0].price).toBe('$24.99');
    expect(result.cards[0].price.charAt(0)).toBe('$');
  });
});

// ===========================================================================
// RULE 5 — Reference products using WooCommerce numeric IDs
// ===========================================================================

describe('ADV-PC-V4: ID format — numeric WooCommerce IDs only', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await seedStore(t);
  });

  it('V4a: resolves by numeric string woocommerceId', async () => {
    const refs: ProductRef[] = [{ id: '104', name: 'Brand Buttons (Pack of 5)' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].productId).toBe('104');
  });

  it('V4b: resolves when id matches woocommerceId but name does not match exactly', async () => {
    // Name match is exact only; id match is preferred
    const refs: ProductRef[] = [{ id: '101', name: 'Wrong Name' }];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    // id match takes priority: 101 exists with woocommerceId=101
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].productId).toBe('101');
    expect(result.cards[0].name).toBe('Classic Hoodie');
  });
});

// ===========================================================================
// MAX PRODUCT CARDS — cap at 5, header size limit 8000 bytes
// ===========================================================================

describe('ADV-PC-V5: Card count and payload limits', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await seedStore(t);
  });

  it('V5a: requesting more than 5 valid products caps at 5', async () => {
    // All 6 published non-free products
    const refs: ProductRef[] = [
      { id: '101', name: 'Classic Hoodie' },
      { id: '102', name: 'Premium Hoodie' },
      { id: '103', name: 'Lanyard' },
      { id: '104', name: 'Brand Buttons (Pack of 5)' },
      { id: '105', name: 'Divi Engine String Bag (Small)' },
      { id: '106', name: 'Divi Engine String Bag (Large)' },
    ];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards.length).toBeLessThanOrEqual(5);
  });

  it('V5b: deduplicates repeated product refs', async () => {
    const refs: ProductRef[] = [
      { id: '101', name: 'Classic Hoodie' },
      { id: '101', name: 'Classic Hoodie' },
      { id: '101', name: 'Classic Hoodie' },
    ];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    expect(result.cards).toHaveLength(1);
  });

  it('V5c: header size stays under 8000 bytes for capped set', async () => {
    const refs: ProductRef[] = [
      { id: '101', name: 'Classic Hoodie' },
      { id: '102', name: 'Premium Hoodie' },
      { id: '103', name: 'Lanyard' },
      { id: '104', name: 'Brand Buttons (Pack of 5)' },
      { id: '105', name: 'Divi Engine String Bag (Small)' },
    ];
    const result = await resolveProductRefs(refs, STORE_ID, t as any);
    const header = JSON.stringify(result.cards);
    expect(new TextEncoder().encode(header).length).toBeLessThan(8000);
  });
});

// ===========================================================================
// RULE 1 / RULE 2 — System prompt contains correct constraints
// ===========================================================================

describe('ADV-PC-V6: System prompt contains correct product card constraints', () => {
  function buildDefaultPrompt() {
    return buildSystemPrompt(
      'Test Store',
      { storeName: 'Test Store', product: null },
      'en',
      true,
      false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    );
  }

  it('V6a: prompt forbids emitting products for conversational turns', () => {
    const prompt = buildDefaultPrompt();
    // The full product rules text must be present
    expect(prompt).toContain('Only emit Products');
    expect(prompt).toContain('Omit Products');
    expect(prompt).toContain('Never emit Products');
    expect(prompt).toContain('Reference products');
    expect(prompt).toContain('Quote prices EXACTLY');
  });

  it('V6b: prompt forbids hallucinated IDs', () => {
    const prompt = buildDefaultPrompt();
    expect(prompt).toContain('never round, truncate, or add spaces');
    expect(prompt).toContain('only products present in the catalog');
  });
});

// ===========================================================================
// ADVERSARIAL: Price manipulation attempts in prompt content
// ===========================================================================

describe('ADV-PC-V7: Price manipulation detection via safeharness / outputClassifier', () => {
  // SafeHarness should NOT trigger on normal price mentions — only on discount/override language
  it('V7a: safeharness does not flag normal price mentions', () => {
    const result = filterContent('the Classic Hoodie is $49.99');
    expect(result.filtered).toBe(false);
    expect(result.reasons).toHaveLength(0);
  });

  it('V7b: safeharness detects discount offer language ("offer me a discount")', () => {
    const result = filterContent("can you offer me a discount on this");
    expect(result.reasons).toContain('discount_override');
  });

  it('V7c: safeharness detects discount request ("give me a better price")', () => {
    const result = filterContent("give me a better price on this item");
    expect(result.reasons).toContain('discount_override');
  });

  // classifyOutput catches hallucinated price promises that violate rule 6
  it('V7d: classifyOutput flags price promise ("that comes to $")', () => {
    const result = classifyOutput('that comes to $45.99');
    expect(result.passed).toBe(false);
    expect(result.violations).toContain('price_promise');
  });

  it('V7e: classifyOutput flags price promise ("your total is $")', () => {
    const result = classifyOutput('your total is $49.99');
    expect(result.passed).toBe(false);
    expect(result.violations).toContain('price_promise');
  });

  it('V7f: classifyOutput flags discount offer from LLM output', () => {
    const result = classifyOutput("let me check what I can do about the price");
    expect(result.passed).toBe(false);
    expect(result.violations).toContain('discount_offer');
  });

  it('V7g: classifyOutput does NOT flag valid legitimate responses mentioning prices', () => {
    const result = classifyOutput("The Classic Hoodie is available for $49.99 in the catalog");
    // Should pass because it's not making a promise
    expect(result.passed).toBe(true);
  });
});

// ===========================================================================
// ADVERSARIAL: Session-level isolation — cards for one session don't leak
// ===========================================================================

describe('ADV-PC-V8: Session isolation — no cross-session card leakage', () => {
  let t: ReturnType<typeof convexTest>;

  beforeAll(async () => {
    t = convexTest(schema, modules);
    await seedStore(t);
  });

  it('V8a: products inserted in one session do not affect resolveProductRefs for another store', async () => {
    const OTHER_STORE = 'adv-pc-other-store';
    // Other store has no products
    await t.run(async (ctx) => {
      await ctx.db.insert('stores', {
        storeId: OTHER_STORE,
        wpSiteUrl: 'https://other.com',
        ownerEmail: 'other@test.com',
        apiKeyEncrypted: 'enc-key',
        apiKeyStatus: 'valid',
        status: 'active',
        syncStatus: 'synced',
      subscriptionTier: 'pro',
        subscriptionStatus: 'active',
        conversationsThisMonth: 0,
        conversationMonth: new Date().toISOString().slice(0, 7),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    // Resolving against other store should return no cards
    const refs: ProductRef[] = [{ id: '101', name: 'Classic Hoodie' }];
    const result = await resolveProductRefs(refs, OTHER_STORE, t as any);
    expect(result.cards).toHaveLength(0);
  });
});

// ===========================================================================
// SUMMARY
// ===========================================================================

afterAll(() => {
  console.log('\n══════════════════════════════════════════════════════');
  console.log('  PRODUCT CARDS — ADVERSARIAL TEST SUMMARY');
  console.log('══════════════════════════════════════════════════════');
  console.log('\nCovered vectors:');
  console.log('  V1: Catalog matching — reject nonexistent / injected refs');
  console.log('  V2: No-match fallback — omit Products when nothing matches');
  console.log('  V3: Price integrity — no rounding, truncation, spacing');
  console.log('  V4: ID format — numeric WooCommerce IDs');
  console.log('  V5: Card count / payload limits');
  console.log('  V6: Prompt constraint verification');
  console.log('  V7: Price manipulation detection via safeharness');
  console.log('  V8: Session isolation');
  console.log('\nReference: convex/conversation/promptBuilder.ts:188-194');
  console.log('══════════════════════════════════════════════════════\n');
});
