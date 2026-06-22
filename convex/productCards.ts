import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { internal } from './_generated/api';

import type { ActionCtx } from './_generated/server';

export interface ProductRef {
  id: string;
  name: string;
}

export interface ProductCard {
  productId: string;
  name: string;
  price: string;
  salePrice?: string;
  image: string;
  permalink: string;
  stockStatus: string;
  averageRating?: number;
  ratingCount?: number;
  variants: { label: string; options: string[] }[];
  attributes: Record<string, string>;
}

const MAX_PRODUCT_CARDS = 5;
const MAX_HEADER_BYTES = 8000;

function groupVariantsByDimension(variations: { attributes: { name: string; option: string }[] }[]): { label: string; options: string[] }[] {
  const byDimension = new Map<string, Set<string>>();
  for (const v of variations ?? []) {
    for (const a of v.attributes) {
      if (!byDimension.has(a.name)) byDimension.set(a.name, new Set());
      byDimension.get(a.name)!.add(a.option);
    }
  }
  return Array.from(byDimension.entries()).map(([label, options]) => ({
    label,
    options: Array.from(options),
  }));
}

export async function resolveProductRefs(
  refs: ProductRef[],
  storeId: string,
  ctx: ActionCtx,
  currencySymbol?: string,
): Promise<{ cards: ProductCard[]; fallbackToIdFetch: boolean; fallbackProductIds?: string[] }> {
  const pubProducts = await ctx.runQuery(internal.products.getPublishedByStore, { storeId });

  const matched: any[] = Array.from(
    new Map(
      refs
        .map(ref => pubProducts.find((p: any) =>
          (String(p.woocommerceId) === ref.id && p.woocommerceId !== 0) ||
          p.name.toLowerCase() === ref.name.toLowerCase()
        ))
        .filter((p): p is NonNullable<typeof p> => p != null && p.price !== '0' && p.price !== '0.00')
        .map(p => [String(p.woocommerceId), p]),
    ).values(),
  ).slice(0, MAX_PRODUCT_CARDS);

  function toCard(p: any, stripVariants = false, stripAttrs = false, sym = '$'): ProductCard {
    const fmt = (v: string) => v ? `${sym}${v}` : v;
    return {
      productId: String(p.woocommerceId),
      name: p.name,
      price: fmt(p.price),
      salePrice: p.salePrice ? fmt(p.salePrice) : undefined,
      image: p.images?.[0]?.src ?? '',
      permalink: p.permalink,
      stockStatus: p.stockStatus,
      averageRating: parseFloat(p.averageRating) || undefined,
      ratingCount: p.ratingCount,
      variants: stripVariants ? [] : groupVariantsByDimension(p.variations ?? []),
      attributes: stripAttrs ? {} : Object.fromEntries(
        (p.attributes ?? [])
          .filter((a: any) => a.visible)
          .map((a: any) => [a.name, (a.options ?? []).join(', ')]),
      ),
    };
  }

  const allCards: ProductCard[] = matched.map(p => toCard(p, false, false, currencySymbol));
  const encode = (v: string) => new TextEncoder().encode(v).length;
  const fits = (arr: ProductCard[]) => encode(JSON.stringify(arr)) <= MAX_HEADER_BYTES;

  if (fits(allCards)) {
    return { cards: allCards, fallbackToIdFetch: false };
  }

  const fallbackProductIds = allCards.map(c => c.productId);

  // Progressively strip: try capped, try stripped, try 1 card stripped
  const capped = allCards.slice(0, 3);
  if (fits(capped)) {
    return { cards: capped, fallbackToIdFetch: false };
  }

  const stripped = capped.map(p => toCard(p, true, true, currencySymbol));
  if (fits(stripped)) {
    return { cards: stripped, fallbackToIdFetch: false };
  }

  const single = [toCard(matched[0], true, true, currencySymbol)];
  if (fits(single)) {
    return { cards: single, fallbackToIdFetch: false };
  }

  return { cards: [], fallbackToIdFetch: true, fallbackProductIds };
}

export const recordInteraction = mutation({
  args: {
    sessionId: v.string(),
    storeId: v.string(),
    productWooId: v.string(),
    productName: v.string(),
    action: v.union(
      v.literal('card_impression'),
      v.literal('card_tap'),
      v.literal('view_product_click'),
      v.literal('carousel_scroll'),
      v.literal('comparison_pair_switch'),
      v.literal('overlay_open'),
      v.literal('overlay_close'),
    ),
    timestamp: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert('productCardInteractions', args);
  },
});

export const getProductCardsByIds = query({
  args: {
    storeId: v.string(),
    productIds: v.array(v.string()),
    currencySymbol: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const cards: ProductCard[] = [];
    const sym = args.currencySymbol || '$';
    const fmt = (v: string) => v ? `${sym}${v}` : v;
    for (const id of args.productIds) {
      const wooId = parseInt(id, 10);
      if (isNaN(wooId)) continue;
      const product = await ctx.db
        .query('products')
        .withIndex('by_woocommerceId', q =>
          q.eq('storeId', args.storeId).eq('woocommerceId', wooId),
        )
        .first();
      if (!product || product.status !== 'publish') continue;
      if (product.price === '0' || product.price === '0.00') continue;
      cards.push({
        productId: String(product.woocommerceId),
        name: product.name,
        price: fmt(product.price),
        salePrice: product.salePrice ? fmt(product.salePrice) : undefined,
        image: product.images?.[0]?.src ?? '',
        permalink: product.permalink,
        stockStatus: product.stockStatus,
        averageRating: parseFloat(product.averageRating) || undefined,
        ratingCount: product.ratingCount,
        variants: [],
        attributes: {},
      });
    }
    return cards;
  },
});
