import { describe, it, expect } from 'vitest';
import { resolveProductByName } from './catalog';

describe('resolveProductByName', () => {
  const products = [
    { name: 'Red Running Shoes', price: '89.99', stockStatus: 'instock', categories: [{ id: 1, name: 'Shoes', slug: 'shoes' }] },
    { name: 'Blue Running Shoes', price: '99.99', stockStatus: 'instock', categories: [{ id: 1, name: 'Shoes', slug: 'shoes' }] },
    { name: 'Cotton T-Shirt', price: '19.99', stockStatus: 'instock', categories: [{ id: 2, name: 'Shirts', slug: 'shirts' }] },
  ];

  it('finds exact match case-insensitively', () => {
    const result = resolveProductByName(products, 'red running shoes');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Red Running Shoes');
  });

  it('returns null for empty query', () => {
    expect(resolveProductByName(products, '')).toBeNull();
  });

  it('returns null for no match', () => {
    expect(resolveProductByName(products, 'nonexistent')).toBeNull();
  });

  it('falls back to General category when product has no categories', () => {
    const result = resolveProductByName([{ name: 'Generic Item', price: '10.00', stockStatus: 'instock' }], 'generic');
    expect(result).not.toBeNull();
    expect(result!.category).toBe('General');
  });
});
