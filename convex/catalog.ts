import type { ActionCtx } from './_generated/server';
import { internal } from './_generated/api';
import { currencyCodeToSymbol } from './lib/currency';

export interface ProductContext {
  storeName: string;
  product: {
    name: string;
    price: string;
    description?: string;
    categories: { id: number; name: string; slug: string }[];
    attributes: { id: number; name: string; options: string[] }[];
    stockStatus: string;
  } | null;
}

export async function resolveProductContext(ctx: ActionCtx, storeId: string, url: string, storeName: string): Promise<ProductContext> {
  const slugMatch = url.match(/\/product\/([^/]+)/);
  if (!slugMatch) {
    return { storeName, product: null };
  }

  const slug = slugMatch[1];
  const product = await ctx.runQuery(internal.products.getBySlug, { storeId, slug });
  if (!product) {
    return { storeName, product: null };
  }

  return {
    storeName,
    product: {
      name: product.name,
      price: product.price,
      description: product.description,
      categories: product.categories,
      attributes: product.attributes,
      stockStatus: product.stockStatus,
    },
  };
}

export async function buildCatalogContext(ctx: ActionCtx, storeId: string): Promise<string> {
  const products = await ctx.runQuery(internal.products.getPublishedByStore, { storeId });
  if (!products || products.length === 0) return '';

  const grouped: Record<string, typeof products> = {};
  for (const product of products) {
    const catName = product.categories?.[0]?.name || 'General';
    if (!grouped[catName]) grouped[catName] = [];
    if (grouped[catName].length < 50) grouped[catName].push(product);
  }

  const store = await ctx.runQuery(internal.stores.getForSync, { storeId });
  const currencySymbol = store?.currency ? currencyCodeToSymbol(store.currency) : '$';

  let catalog = 'AVAILABLE PRODUCTS:\n';
  for (const [category, items] of Object.entries(grouped)) {
    catalog += `\n**${category}**\n`;
    for (const p of items) {
      const stock = p.stockStatus === 'instock' ? 'In Stock' : p.stockStatus;
      const sizeAttr = (p.attributes || []).find((a: { name: string }) => a.name === 'Size');
      const sizes = sizeAttr ? sizeAttr.options.join(', ') : null;
      catalog += `- ${p.name} (${currencySymbol}${p.price}, ${stock})${sizes ? ` — Sizes: ${sizes}` : ''}\n`;
    }
  }
  return catalog;
}

export function resolveProductByName(
  products: Array<{ name: string; price: string; stockStatus: string; categories?: Array<{ id: number; name: string; slug: string }> }>,
  query: string,
): { name: string; price: string; stockStatus: string; category: string } | null {
  const lower = query.toLowerCase().trim();
  if (!lower) return null;

  const exact = products.find(p => p.name.toLowerCase() === lower);
  if (exact) return { name: exact.name, price: exact.price, stockStatus: exact.stockStatus, category: exact.categories?.[0]?.name || 'General' };

  const substring = products.filter(p => p.name.toLowerCase().includes(lower));
  if (substring.length === 0) return null;
  if (substring.length === 1) return { name: substring[0].name, price: substring[0].price, stockStatus: substring[0].stockStatus, category: substring[0].categories?.[0]?.name || 'General' };

  const longest = substring.reduce((a, b) => a.name.length >= b.name.length ? a : b);
  return { name: longest.name, price: longest.price, stockStatus: longest.stockStatus, category: longest.categories?.[0]?.name || 'General' };
}
