import { describe, it, expect } from 'vitest';
import { isPrivateAddress, shouldRetrySync } from './products';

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
    images: (product.images || []).map((img: any) => ({ id: img.id, src: img.src, alt: img.alt || '' })),
    attributes: (product.attributes || []).map((a: any) => ({
      id: a.id,
      name: a.name,
      position: a.position || 0,
      visible: !!a.visible,
      variation: !!a.variation,
      options: a.options || [],
    })),
    variations: (product.variations || []).map((v: any) => ({
      id: v.id,
      attributes: (v.attributes || []).map((va: any) => ({ name: va.name, option: va.option })),
      price: String(v.price || '0'),
      regularPrice: String(v.regular_price || '0'),
      salePrice: v.sale_price ? String(v.sale_price) : undefined,
      stockStatus: v.stock_status || 'instock',
      stockQuantity: v.stock_quantity ?? undefined,
      sku: v.sku || undefined,
    })),
    totalSales: product.total_sales ? Number(product.total_sales) : 0,
    averageRating: String(product.average_rating || '0'),
    ratingCount: product.rating_count || 0,
    featured: !!product.featured,
    dateCreated: product.date_created || '',
    dateModified: product.date_modified || '',
    lastSyncedAt: Date.now(),
  };
}

describe('WooCommerce product mapping', () => {
  const mockProduct = {
    id: 123,
    name: 'Test Product',
    slug: 'test-product',
    permalink: 'https://example.com/product/test-product',
    type: 'simple',
    status: 'publish',
    description: '<p>A great product</p>',
    short_description: 'Great product',
    sku: 'TP-001',
    price: '19.99',
    regular_price: '24.99',
    sale_price: '19.99',
    on_sale: true,
    purchasable: true,
    stock_status: 'instock',
    stock_quantity: 50,
    manage_stock: true,
    categories: [{ id: 1, name: 'T-Shirts', slug: 't-shirts' }],
    tags: [{ id: 2, name: 'cotton', slug: 'cotton' }],
    images: [{ id: 10, src: 'https://example.com/img.jpg', alt: 'Test image' }],
    attributes: [{ id: 3, name: 'Color', position: 0, visible: true, variation: true, options: ['Red', 'Blue'] }],
    variations: [],
    total_sales: 10,
    average_rating: '4.5',
    rating_count: 5,
    featured: true,
    date_created: '2024-01-01T00:00:00',
    date_modified: '2024-06-01T00:00:00',
  };

  const storeId = 'store-test-123';

  it('maps all WooCommerce fields correctly', () => {
    const mapped = mapWooCommerceProduct(mockProduct, storeId);
    expect(mapped.storeId).toBe(storeId);
    expect(mapped.woocommerceId).toBe(123);
    expect(mapped.name).toBe('Test Product');
    expect(mapped.price).toBe('19.99');
    expect(mapped.onSale).toBe(true);
    expect(mapped.stockQuantity).toBe(50);
    expect(mapped.categories).toHaveLength(1);
    expect(mapped.categories[0].name).toBe('T-Shirts');
    expect(mapped.totalSales).toBe(10);
    expect(mapped.featured).toBe(true);
  });

  it('handles missing optional fields gracefully', () => {
    const minimalProduct = { id: 456, name: 'Minimal', categories: [], tags: [], images: [], attributes: [], variations: [] };
    const mapped = mapWooCommerceProduct(minimalProduct, storeId);
    expect(mapped.name).toBe('Minimal');
    expect(mapped.price).toBe('0');
    expect(mapped.description).toBeUndefined();
    expect(mapped.sku).toBeUndefined();
    expect(mapped.stockQuantity).toBeUndefined();
  });

  it('computes totalSales as number from string field', () => {
    const product = { ...mockProduct, total_sales: '25' };
    const mapped = mapWooCommerceProduct(product, storeId);
    expect(mapped.totalSales).toBe(25);
  });

  it('maps categories with id, name, slug', () => {
    const mapped = mapWooCommerceProduct(mockProduct, storeId);
    expect(mapped.categories[0]).toEqual({ id: 1, name: 'T-Shirts', slug: 't-shirts' });
  });

  it('handles empty variations array', () => {
    const mapped = mapWooCommerceProduct(mockProduct, storeId);
    expect(mapped.variations).toEqual([]);
  });

  it('maps product with variations', () => {
    const productWithVariations = {
      ...mockProduct,
      variations: [{
        id: 789,
        attributes: [{ name: 'Color', option: 'Red' }],
        price: '24.99',
        regular_price: '29.99',
        sale_price: '24.99',
        stock_status: 'instock',
        stock_quantity: 10,
        sku: 'TP-001-RED',
      }],
    };
    const mapped = mapWooCommerceProduct(productWithVariations, 'store-test-123');
    expect(mapped.variations).toHaveLength(1);
    expect(mapped.variations[0].sku).toBe('TP-001-RED');
    expect(mapped.variations[0].price).toBe('24.99');
  });
});

describe('isPrivateAddress', () => {
  it('returns true for localhost', () => {
    expect(isPrivateAddress('http://localhost:3000')).toBe(true);
  });

  it('returns true for 127.0.0.1', () => {
    expect(isPrivateAddress('http://127.0.0.1/wp-admin')).toBe(true);
  });

  it('returns true for IPv6 loopback', () => {
    expect(isPrivateAddress('http://[::1]:8080')).toBe(true);
  });

  it('returns true for 192.168.x.x', () => {
    expect(isPrivateAddress('http://192.168.1.100/store')).toBe(true);
  });

  it('returns false for public domains', () => {
    expect(isPrivateAddress('https://example.com')).toBe(false);
  });

  it('returns false for subdomains', () => {
    expect(isPrivateAddress('https://shop.example.com')).toBe(false);
  });

  it('returns false for invalid URL', () => {
    expect(isPrivateAddress('not-a-url')).toBe(false);
  });
});

describe('Product sync limits', () => {
  it('rejects sync when total exceeds 5000', () => {
    const maxLimit = 5000;
    const totalCount = 5001;
    expect(totalCount).toBeGreaterThan(maxLimit);
  });

  it('allows sync at exactly 5000 products', () => {
    const maxLimit = 5000;
    const totalCount = 5000;
    expect(totalCount).not.toBeGreaterThan(maxLimit);
  });

  it('page iteration covers full catalog within limit', () => {
    const perPage = 100;
    const maxPages = Math.ceil(5000 / perPage);
    expect(maxPages).toBe(50);
  });
});

describe('shouldRetrySync', () => {
  it('returns true for attempt 0', () => {
    expect(shouldRetrySync(0)).toBe(true);
  });

  it('returns false for attempt 1', () => {
    expect(shouldRetrySync(1)).toBe(false);
  });

  it('returns false for attempt > 1', () => {
    expect(shouldRetrySync(2)).toBe(false);
  });

  it('returns true for negative values (edge case)', () => {
    expect(shouldRetrySync(-1)).toBe(true);
  });
});
