import { v } from 'convex/values';
import { internalMutation, internalQuery, mutation, query, action } from './_generated/server';
import { api, internal } from './_generated/api';
import { filterContent } from './safeharness';
import { buildSyncText } from './rag/sync';

function normalizeImageUrl(src: string, permalink: string): string {
  try {
    const srcUrl = new URL(src);
    if (!srcUrl.pathname.startsWith('/wp-content/')) return src;
    const permalinkUrl = new URL(permalink);
    return permalinkUrl.origin + srcUrl.pathname;
  } catch {}
  return src;
}

export function shouldRetrySync(attempt: number): boolean {
  return attempt < 1;
}

function mapWooCommerceProduct(product: any, storeId: string) {
  return {
    storeId,
    woocommerceId: product.id,
    name: product.name || '',
    slug: product.slug || '',
    permalink: product.permalink || '',
    type: product.type || 'simple',
    status: product.status || 'publish',
    description: product.description || undefined,
    shortDescription: product.short_description || undefined,
    sku: product.sku || undefined,
    price: product.price || '0',
    regularPrice: product.regular_price || '0',
    salePrice: product.sale_price || undefined,
    onSale: !!product.on_sale,
    purchasable: !!product.purchasable,
    stockStatus: product.stock_status || 'instock',
    stockQuantity: product.stock_quantity ?? undefined,
    manageStock: !!product.manage_stock,
    categories: (product.categories || []).map((c: any) => ({ id: c.id, name: c.name, slug: c.slug })),
    tags: (product.tags || []).map((t: any) => ({ id: t.id, name: t.name, slug: t.slug })),
    images: (product.images || []).map((img: any) => ({
      id: img.id,
      src: normalizeImageUrl(img.src, product.permalink || ''),
      alt: img.alt || '',
    })),
    attributes: (product.attributes || []).map((a: any) => ({
      id: a.id,
      name: a.name,
      position: a.position || 0,
      visible: !!a.visible,
      variation: !!a.variation,
      options: a.options || [],
    })),
    variations: (product.variations || []).filter((v: any) => v.id != null).map((v: any) => ({
      id: v.id,
      attributes: (v.attributes || []).map((va: any) => ({ name: va.name, option: va.option })),
      price: String(v.price || '0'),
      regularPrice: String(v.regular_price || '0'),
      salePrice: v.sale_price ? String(v.sale_price) : undefined,
      stockStatus: v.stock_status || 'instock',
      stockQuantity: v.stock_quantity ?? undefined,
      sku: v.sku || undefined,
    })),
    upsellIds: product.upsell_ids?.length ? product.upsell_ids : undefined,
    crossSellIds: product.cross_sell_ids?.length ? product.cross_sell_ids : undefined,
    totalSales: product.total_sales ? Number(product.total_sales) : 0,
    averageRating: String(product.average_rating || '0'),
    ratingCount: product.rating_count || 0,
    featured: !!product.featured,
    dateCreated: product.date_created || '',
    dateModified: product.date_modified || '',
    lastSyncedAt: Date.now(),
    ragSyncStatus: "pending" as const,
  };
}

export const syncSingleProduct = mutation({
  args: { storeId: v.string(), product: v.any() },
  handler: async (ctx, args) => {
    await ctx.runMutation(internal.products.upsertProduct, {
      product: args.product,
      storeId: args.storeId,
    });
  },
});

export const upsertProduct = internalMutation({
  args: { product: v.any(), storeId: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('products')
      .withIndex('by_woocommerceId', q =>
        q.eq('storeId', args.storeId).eq('woocommerceId', args.product.id)
      )
      .first();

    const productData = mapWooCommerceProduct(args.product, args.storeId);

    if (productData.description) {
      const filtered = filterContent(productData.description);
      productData.description = filtered.cleaned;
      if (filtered.filtered) {
        console.warn(`[SafeHarness] Filtered product ${args.product.id} description: ${filtered.reasons.join(', ')}`);
      }
    }
    if (productData.shortDescription) {
      const filtered = filterContent(productData.shortDescription);
      productData.shortDescription = filtered.cleaned;
      if (filtered.filtered) {
        console.warn(`[SafeHarness] Filtered product ${args.product.id} shortDescription: ${filtered.reasons.join(', ')}`);
      }
    }

    let productId: string;
    if (existing) {
      await ctx.db.patch(existing._id, productData);
      productId = existing._id;
    } else {
      productId = await ctx.db.insert('products', productData);
    }

    const text = buildSyncText("product", productData);
    if (text) {
      await ctx.scheduler.runAfter(0, internal.rag.sync.syncContent, {
        storeId: args.storeId,
        documentId: productId,
        docType: "product",
        text,
      });
    }
  },
});

export const handleProductDeleted = internalMutation({
  args: { productId: v.number(), storeId: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('products')
      .withIndex('by_woocommerceId', q =>
        q.eq('storeId', args.storeId).eq('woocommerceId', args.productId)
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { status: 'deleted', lastSyncedAt: Date.now() });
    }
  },
});

export const isPrivateAddress = (url: string): boolean => {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.startsWith('192.168.');
  } catch {
    return false;
  }
};

export const syncAll = action({
  args: { storeId: v.string(), retryCount: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const store = await ctx.runQuery(internal.stores.getForSync, { storeId: args.storeId });
    if (!store) throw new Error('Store not found');

    if (isPrivateAddress(store.wpSiteUrl)) {
      await ctx.runMutation(internal.products.setSyncStatus, {
        storeId: args.storeId,
        syncStatus: 'never_synced',
      });
      return { status: 'skipped_dev', message: 'Sync skipped: development environment (localhost/private address)' };
    }

    await ctx.runMutation(internal.products.setSyncStatus, {
      storeId: args.storeId,
      syncStatus: 'syncing',
    });

    try {

      const keys = await ctx.runQuery(internal.stores.getDecryptedApiKeys, { storeId: args.storeId });
      if (!keys) throw new Error('API keys not found');

      const auth = btoa(`${keys.consumerKey}:${keys.consumerSecret}`);
      const baseUrl = `${store.wpSiteUrl.replace(/\/$/, '')}/wp-json/wc/v3`;

      const totalRes = await fetch(`${baseUrl}/products?per_page=1`, {
        headers: { Authorization: `Basic ${auth}` },
      });
      const totalCount = parseInt(totalRes.headers.get('X-WP-Total') || '0', 10);

      if (totalCount > 5000) {
        await ctx.runMutation(internal.products.setCatalogTooLarge, { storeId: args.storeId });
        return { status: 'catalog_too_large', totalProducts: totalCount };
      }

      let page = 1;
      let fetched: any[] = [];
      let retries = 0;
      const maxRetries = 3;

      do {
        let res = await fetch(
          `${baseUrl}/products?per_page=100&page=${page}`,
          { headers: { Authorization: `Basic ${auth}` } }
        );

        if (res.status === 429) {
          const retryAfter = parseInt(res.headers.get('Retry-After') || '5', 10);
          await new Promise(r => setTimeout(r, retryAfter * 1000));
          if (retries < maxRetries) {
            retries++;
            continue;
          }
          throw new Error('Rate limited after max retries');
        }

        if (!res.ok) {
          throw new Error(`WooCommerce API error: ${res.status}`);
        }

        fetched = await res.json();
        for (const product of fetched) {
          try {
            await ctx.runMutation(internal.products.upsertProduct, { product, storeId: args.storeId });
          } catch (e: any) {
            console.error(`Failed to upsert product ${product.id}: ${e.message}`);
          }
        }

        page++;
        retries = 0;
      } while (fetched.length === 100 && page <= 50);

      await ctx.runMutation(internal.products.setSyncStatus, {
        storeId: args.storeId,
        syncStatus: 'synced',
      });

      return { status: 'synced', totalProducts: totalCount };
    } catch (error: any) {
      const attempt = args.retryCount ?? 0;
      if (shouldRetrySync(attempt)) {
        await ctx.scheduler.runAfter(30_000, api.products.syncAll, {
          storeId: args.storeId,
          retryCount: 1,
        });
        return { status: 'retry_scheduled' };
      }

      await ctx.runMutation(internal.products.setSyncStatus, {
        storeId: args.storeId,
        syncStatus: 'sync_failed',
        error: error.message,
      });

      return { status: 'sync_failed', error: error.message };
    }
  },
});

export const retrySync = action({
  args: { storeId: v.string() },
  handler: async (ctx, args): Promise<any> => {
    const store = await ctx.runQuery(internal.stores.getForSync, { storeId: args.storeId });
    if (!store) throw new Error('Store not found');

    if (store.syncStatus === 'syncing') {
      return { status: 'already_syncing' };
    }

    await ctx.runMutation(internal.products.setSyncStatus, {
      storeId: args.storeId,
      syncStatus: 'syncing',
    });

    return ctx.runAction(api.products.syncAll, { storeId: args.storeId });
  },
});

export const setSyncStatus = internalMutation({
  args: { storeId: v.string(), syncStatus: v.string(), error: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    const patch: Record<string, any> = {
      syncStatus: args.syncStatus as 'never_synced' | 'syncing' | 'synced' | 'sync_failed',
      updatedAt: Date.now(),
    };
    if (args.syncStatus === 'synced') {
      patch.lastSyncedAt = Date.now();
      patch.lastSyncError = undefined;
    }
    if (args.syncStatus === 'syncing') {
      patch.lastSyncError = undefined;
    }
    if (args.error !== undefined) {
      patch.lastSyncError = args.error;
    }
    await ctx.db.patch(store._id, patch);
  },
});

export const getPublishedByStore = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db
      .query('products')
      .withIndex('by_storeId_status', q =>
        q.eq('storeId', args.storeId).eq('status', 'publish')
      )
      .order('asc')
      .take(200);
  },
});

export const searchByName = internalQuery({
  args: { storeId: v.string(), name: v.string() },
  handler: async (ctx, args) => {
    const query = args.name.toLowerCase();
    const products = await ctx.db
      .query('products')
      .withIndex('by_storeId_status', q =>
        q.eq('storeId', args.storeId).eq('status', 'publish')
      )
      .take(200);
    return products
      .filter(p => p.name.toLowerCase().includes(query))
      .slice(0, 10);
  },
});

export const getBySlug = internalQuery({
  args: { storeId: v.string(), slug: v.string() },
  handler: async (ctx, args) => {
    const products = await ctx.db
      .query('products')
      .withIndex('by_storeId_status', q =>
        q.eq('storeId', args.storeId).eq('status', 'publish')
      )
      .filter(q => q.eq(q.field('slug'), args.slug))
      .first();
    return products || null;
  },
});

export const getById = internalQuery({
  args: { storeId: v.string(), woocommerceId: v.number() },
  handler: async (ctx, args) => {
    const product = await ctx.db
      .query('products')
      .withIndex('by_woocommerceId', q =>
        q.eq('storeId', args.storeId).eq('woocommerceId', args.woocommerceId)
      )
      .first();
    return product || null;
  },
});

export const getProductDetail = query({
  args: { productId: v.string(), storeId: v.string() },
  handler: async (ctx, args) => {
    const wooId = parseInt(args.productId, 10);
    if (isNaN(wooId)) return null;

    const product = await ctx.db
      .query('products')
      .withIndex('by_woocommerceId', q =>
        q.eq('storeId', args.storeId).eq('woocommerceId', wooId),
      )
      .first();

    if (!product) return null;
    if (product.status !== 'publish') return null;

    return {
      productId: String(product.woocommerceId),
      name: product.name,
      description: product.description,
      shortDescription: product.shortDescription,
      price: product.price,
      regularPrice: product.regularPrice,
      salePrice: product.salePrice,
      onSale: product.onSale,
      stockStatus: product.stockStatus,
      permalink: product.permalink,
      images: product.images,
      variants: product.variations,
      attributes: product.attributes,
      averageRating: parseFloat(product.averageRating) || undefined,
      ratingCount: product.ratingCount ?? undefined,
    };
  },
});

export const setCatalogTooLarge = internalMutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    if (!store) return;
    await ctx.db.patch(store._id, {
      syncStatus: 'never_synced',
      updatedAt: Date.now(),
    });
  },
});
