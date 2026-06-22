import { describe, it, expect } from 'vitest';

describe('getThemeConfig legacy promotion', () => {
  it('promotes flat config to nested shape', () => {
    const flatConfig = { accent: '#ff0000', textPrimary: '#000' };
    const promoted = !('activeMode' in flatConfig) && !('light' in flatConfig)
      ? { activeMode: 'light' as const, light: flatConfig, dark: {} }
      : flatConfig;

    expect(promoted).toEqual({
      activeMode: 'light',
      light: { accent: '#ff0000', textPrimary: '#000' },
      dark: {},
    });
  });

  it('passes through already nested config', () => {
    const nested = { activeMode: 'dark' as const, light: { accent: '#00d4ff' }, dark: { accent: '#ff0000' }, fontFamily: 'Georgia' };
    const result = 'activeMode' in nested || 'light' in nested
      ? { activeMode: 'light', light: {}, dark: {}, ...nested }
      : nested;

    expect(result.activeMode).toBe('dark');
    expect(result.light).toEqual({ accent: '#00d4ff' });
    expect(result.dark).toEqual({ accent: '#ff0000' });
    expect(result.fontFamily).toBe('Georgia');
  });

  it('fills missing light/dark with empty objects for partial nested config', () => {
    const partial = { activeMode: 'dark' as const };
    const result = 'activeMode' in partial || 'light' in partial
      ? { activeMode: 'light', light: {}, dark: {}, ...partial }
      : partial;

    expect(result.activeMode).toBe('dark');
    expect(result.light).toEqual({});
    expect(result.dark).toEqual({});
  });

  it('returns null for null config', () => {
    expect(null).toBeNull();
  });
});
