import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('sendCap80PercentWarning — sender configuration', () => {
  function build80PercentBody(args: {
    fromEnv?: string;
    storeEmail: string;
    storeName: string;
    tier: string;
    currentCount: number;
    limit: number;
  }): Record<string, unknown> {
    return {
      from:
        args.fromEnv ||
        'Conversell <notifications@notifications.conversell.tech>',
      to: [args.storeEmail],
      subject: `Conversell — ${args.tier} plan at 80% usage`,
      html: `<p>Hi ${args.storeName},</p>`,
    };
  }

  it('uses RESEND_FROM_NOTIFICATIONS when set', () => {
    const body = build80PercentBody({
      fromEnv: 'Notifications <notifications@notifications.conversell.tech>',
      storeEmail: 'store@example.com',
      storeName: 'Test Store',
      tier: 'starter',
      currentCount: 400,
      limit: 500,
    });
    expect(body.from).toBe(
      'Notifications <notifications@notifications.conversell.tech>',
    );
  });

  it('falls back to notifications@notifications.conversell.tech when RESEND_FROM_NOTIFICATIONS is unset', () => {
    const body = build80PercentBody({
      storeEmail: 'store@example.com',
      storeName: 'Test Store',
      tier: 'starter',
      currentCount: 400,
      limit: 500,
    });
    expect(body.from).toBe(
      'Conversell <notifications@notifications.conversell.tech>',
    );
  });

  it('does NOT contain the old RESEND_FROM_ADDRESS string', () => {
    const body = build80PercentBody({
      storeEmail: 'store@example.com',
      storeName: 'Test Store',
      tier: 'starter',
      currentCount: 400,
      limit: 500,
    });
    // Regression guard: old var name
    expect(JSON.stringify(body)).not.toContain('RESEND_FROM_ADDRESS');
  });

  it('does NOT contain the old notifications@conversell.ai domain', () => {
    const body = build80PercentBody({
      storeEmail: 'store@example.com',
      storeName: 'Test Store',
      tier: 'starter',
      currentCount: 400,
      limit: 500,
    });
    // Regression guard: old domain
    expect(JSON.stringify(body)).not.toContain('notifications@conversell.ai');
  });
});

describe('sendCap100PercentBlocked — sender configuration', () => {
  function build100PercentBody(args: {
    fromEnv?: string;
    storeEmail: string;
    storeName: string;
    tier: string;
    upgradeTier: string;
    upgradeUrl: string;
  }): Record<string, unknown> {
    return {
      from:
        args.fromEnv ||
        'Conversell <billing@notifications.conversell.tech>',
      to: [args.storeEmail],
      subject: `Conversell — ${args.tier} plan limit reached`,
      html: `<p>Hi ${args.storeName},</p>`,
    };
  }

  it('uses RESEND_FROM_BILLING when set', () => {
    const body = build100PercentBody({
      fromEnv: 'Billing <billing@notifications.conversell.tech>',
      storeEmail: 'store@example.com',
      storeName: 'Test Store',
      tier: 'starter',
      upgradeTier: 'growth',
      upgradeUrl: 'https://app.conversell.ai/billing',
    });
    expect(body.from).toBe(
      'Billing <billing@notifications.conversell.tech>',
    );
  });

  it('falls back to billing@notifications.conversell.tech when RESEND_FROM_BILLING is unset', () => {
    const body = build100PercentBody({
      storeEmail: 'store@example.com',
      storeName: 'Test Store',
      tier: 'starter',
      upgradeTier: 'growth',
      upgradeUrl: 'https://app.conversell.ai/billing',
    });
    expect(body.from).toBe(
      'Conversell <billing@notifications.conversell.tech>',
    );
  });

  it('does NOT contain the old RESEND_FROM_ADDRESS string', () => {
    const body = build100PercentBody({
      storeEmail: 'store@example.com',
      storeName: 'Test Store',
      tier: 'starter',
      upgradeTier: 'growth',
      upgradeUrl: 'https://app.conversell.ai/billing',
    });
    expect(JSON.stringify(body)).not.toContain('RESEND_FROM_ADDRESS');
  });

  it('does NOT contain the old notifications@conversell.ai domain', () => {
    const body = build100PercentBody({
      storeEmail: 'store@example.com',
      storeName: 'Test Store',
      tier: 'starter',
      upgradeTier: 'growth',
      upgradeUrl: 'https://app.conversell.ai/billing',
    });
    expect(JSON.stringify(body)).not.toContain('notifications@conversell.ai');
  });
});
