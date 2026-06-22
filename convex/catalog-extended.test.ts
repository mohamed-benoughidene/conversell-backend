import { describe, it, expect } from 'vitest';
import { resolveProductByName } from './catalog';

describe('resolveProductByName extended coverage', () => {
  const products = [
    { name: 'Red Running Shoes', price: '89.99', stockStatus: 'instock', categories: [{ id: 1, name: 'Shoes', slug: 'shoes' }] },
    { name: 'Blue Running Shoes', price: '99.99', stockStatus: 'instock', categories: [{ id: 1, name: 'Shoes', slug: 'shoes' }] },
    { name: 'Cotton T-Shirt', price: '19.99', stockStatus: 'instock', categories: [{ id: 2, name: 'Shirts', slug: 'shirts' }] },
  ];

  it('returns exact match before substring match', () => {
    const withExact = [
      ...products,
      { name: 'Red Running Shoes Pro', price: '129.99', stockStatus: 'instock', categories: [{ id: 1, name: 'Shoes', slug: 'shoes' }] },
    ];
    const result = resolveProductByName(withExact, 'red running shoes');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Red Running Shoes');
  });

  it('returns longest match when multiple substrings match', () => {
    const result = resolveProductByName(products, 'running');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Blue Running Shoes');
  });

  it('returns single substring match directly', () => {
    const result = resolveProductByName(products, 'cotton');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Cotton T-Shirt');
  });

  it('trims whitespace from query', () => {
    const result = resolveProductByName(products, '  cotton t-shirt  ');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Cotton T-Shirt');
  });

  it('returns null for undefined or missing product', () => {
    const result = resolveProductByName([], 'anything');
    expect(result).toBeNull();
  });

  it('returns exact match even with different case', () => {
    const result = resolveProductByName(products, 'COTTON T-SHIRT');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Cotton T-Shirt');
  });
});
