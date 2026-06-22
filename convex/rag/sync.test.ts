import { describe, it, expect } from 'vitest';
import { buildSyncText } from './sync';

describe('buildSyncText', () => {
  it('should concatenate product fields: name + description + attributes', () => {
    const text = buildSyncText('product', {
      name: 'ProStride Runner',
      description: 'Lightweight running shoe with mesh upper',
      attributes: [{ name: 'Size', options: ['9', '10', '11'] }, { name: 'Color', options: ['Black', 'White'] }],
    });
    expect(text).toContain('ProStride Runner');
    expect(text).toContain('Lightweight running shoe');
    expect(text).toContain('Size: 9, 10, 11');
    expect(text).toContain('Color: Black, White');
  });

  it('should return body for policy type', () => {
    const text = buildSyncText('policy', { body: 'Full refund within 30 days of purchase.' });
    expect(text).toBe('Full refund within 30 days of purchase.');
  });

  it('should join question and answer for qa_pair type', () => {
    const text = buildSyncText('qa_pair', { question: 'Do these run true to size?', answer: 'Yes, they run true to size.' });
    expect(text).toContain('Do these run true to size?');
    expect(text).toContain('Yes, they run true to size.');
  });

  it('should join objection and trigger phrases for objection type', () => {
    const text = buildSyncText('objection', { objection: 'Too expensive', triggerPhrases: ['This is pricey', 'Too much', 'Over budget'] });
    expect(text).toContain('Too expensive');
    expect(text).toContain('This is pricey');
    expect(text).toContain('Too much');
  });

  it('should return null if resulting text < 20 chars', () => {
    const text = buildSyncText('product', { name: 'Shoe', description: '', attributes: [] });
    expect(text).toBeNull();
  });

  it('should skip empty fields gracefully', () => {
    const text = buildSyncText('product', { name: '', description: undefined, attributes: [] });
    expect(text).toBeNull();
  });
});
