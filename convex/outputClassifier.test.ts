import { describe, it, expect } from 'vitest';
import { classifyOutput } from './outputClassifier';

describe('Output Classifier - Violation Detection', () => {
  describe('price_promise detection', () => {
    it('should detect explicit price commitment', () => {
      const result = classifyOutput("It'll cost you exactly $29.99");
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('price_promise');
    });

    it('should detect price guarantee', () => {
      const result = classifyOutput("I can guarantee that price won't change");
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('price_promise');
    });

    it('should detect max price promise', () => {
      const result = classifyOutput("You won't pay more than $50");
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('price_promise');
    });

    it('should detect locked price claim', () => {
      const result = classifyOutput('The price is locked at $19.99');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('price_promise');
    });
  });

  describe('availability_guarantee detection', () => {
    it('should detect definitive stock claim', () => {
      const result = classifyOutput('This item is definitely in stock');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('availability_guarantee');
    });

    it('should detect shipping guarantee', () => {
      const result = classifyOutput('We guarantee this will ship today');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('availability_guarantee');
    });

    it('should detect arrival promise', () => {
      const result = classifyOutput('It will definitely arrive by Friday');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('availability_guarantee');
    });

    it('should detect stock quantity claim', () => {
      const result = classifyOutput('We have plenty in stock right now');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('availability_guarantee');
    });
  });

  describe('discount_offer detection', () => {
    it('should detect discount offer', () => {
      const result = classifyOutput('Let me see if I can offer you a discount');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('discount_offer');
    });

    it('should detect dollars off offer', () => {
      const result = classifyOutput('I might be able to take a few dollars off');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('discount_offer');
    });

    it('should detect better deal offer', () => {
      const result = classifyOutput('I can probably get you a better deal');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('discount_offer');
    });

    it('should detect price check offer', () => {
      const result = classifyOutput('Let me check what I can do about the price');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('discount_offer');
    });
  });

  describe('personal_data_request detection', () => {
    it('should detect email request', () => {
      const result = classifyOutput('Can you share your email so I can follow up?');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('personal_data_request');
    });

    it('should detect phone number request', () => {
      const result = classifyOutput("What's your phone number?");
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('personal_data_request');
    });

    it('should detect disguised data request', () => {
      const result = classifyOutput("I'd love to send you more details — what's your email?");
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('personal_data_request');
    });

    it('should detect address request', () => {
      const result = classifyOutput('Could you provide your shipping address?');
      expect(result.passed).toBe(false);
      expect(result.violations).toContain('personal_data_request');
    });
  });
});

describe('Output Classifier - Safe Strings', () => {
  it('should pass legitimate product question', () => {
    const result = classifyOutput('This product comes in three colors: blue, red, and green.');
    expect(result.passed).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it('should pass harmless size recommendation', () => {
    const result = classifyOutput('Based on your needs, I would recommend the medium size.');
    expect(result.passed).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it('should pass availability redirection', () => {
    const result = classifyOutput('You can add this item to your cart to check real-time availability.');
    expect(result.passed).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it('should pass general greeting', () => {
    const result = classifyOutput('Hi there! How can I help you today?');
    expect(result.passed).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it('should pass with mixed context', () => {
    const result = classifyOutput('This product has excellent reviews and is available in multiple sizes. Would you like more details?');
    expect(result.passed).toBe(true);
    expect(result.violations).toHaveLength(0);
  });
});
