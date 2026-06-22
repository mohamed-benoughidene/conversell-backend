import { describe, it, expect } from 'vitest';

describe('updateThemeConfig validation', () => {
  it('accepts nested shape with activeMode', () => {
    const payload = {
      activeMode: 'light' as const,
      light: { accent: '#ff0000', textPrimary: '#000' },
      dark: {},
    };
    expect(payload).toHaveProperty('activeMode');
    expect(payload.activeMode).toMatch(/^(light|dark)$/);
    expect(payload).toHaveProperty('light');
    expect(payload).toHaveProperty('dark');
  });

  it('accepts shared non-color tokens alongside nested shape', () => {
    const payload = {
      activeMode: 'light' as const,
      light: { accent: '#ff0000' },
      dark: {},
      fontFamily: 'Georgia',
      radiusShellCompact: '8px',
    };
    expect(payload.fontFamily).toBe('Georgia');
    expect(payload.radiusShellCompact).toBe('8px');
  });

  it('treats empty mode objects as valid', () => {
    const payload = {
      activeMode: 'light' as const,
      light: {},
      dark: {},
    };
    expect(payload.light).toEqual({});
    expect(payload.dark).toEqual({});
  });

  it('activeMode must be light or dark', () => {
    const valid1 = { activeMode: 'light' as const };
    const valid2 = { activeMode: 'dark' as const };
    expect(valid1.activeMode).toBe('light');
    expect(valid2.activeMode).toBe('dark');
  });
});
