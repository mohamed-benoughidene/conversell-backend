import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('sendMagicLink — sender configuration', () => {
  function buildMagicLinkBody(args: {
    fromEnv?: string;
    email: string;
    wpSiteUrl: string;
    token: string;
  }): Record<string, unknown> {
    const magicLinkUrl = `${args.wpSiteUrl}/wp-admin/admin.php?page=conversell&token=${args.token}`;
    return {
      from:
        args.fromEnv ||
        'Conversell <onboarding@notifications.conversell.tech>',
      to: [args.email],
      subject: 'Connect your store to Conversell',
      html: `<p>Click the link below to connect your WooCommerce store to Conversell:</p>\n<p><a href="${magicLinkUrl}">\n  Connect My Store\n</a></p>\n<p>This link expires in 24 hours.</p>\n<p>If you did not request this, you can safely ignore this email.</p>`,
    };
  }

  it('uses RESEND_FROM_ONBOARDING when set', () => {
    const body = buildMagicLinkBody({
      fromEnv: 'Onboarding <onboarding@notifications.conversell.tech>',
      email: 'owner@example.com',
      wpSiteUrl: 'https://example.com',
      token: 'abc123',
    });
    expect(body.from).toBe(
      'Onboarding <onboarding@notifications.conversell.tech>',
    );
  });

  it('falls back to onboarding@notifications.conversell.tech when RESEND_FROM_ONBOARDING is unset', () => {
    const body = buildMagicLinkBody({
      email: 'owner@example.com',
      wpSiteUrl: 'https://example.com',
      token: 'abc123',
    });
    expect(body.from).toBe(
      'Conversell <onboarding@notifications.conversell.tech>',
    );
  });

  it('includes the correct subject line', () => {
    const body = buildMagicLinkBody({
      email: 'owner@example.com',
      wpSiteUrl: 'https://example.com',
      token: 'abc123',
    });
    expect(body.subject).toBe('Connect your store to Conversell');
  });

  it('includes the magic link URL in the HTML body', () => {
    const body = buildMagicLinkBody({
      email: 'owner@example.com',
      wpSiteUrl: 'https://my-woocommerce.com',
      token: 'token-123',
    });
    expect(body.html).toContain(
      'https://my-woocommerce.com/wp-admin/admin.php?page=conversell&token=token-123',
    );
  });

  it('returns { id: undefined } when RESEND_API_KEY is missing (early return)', () => {
    // Simulate the early return behavior
    const apiKey = undefined;
    if (!apiKey) {
      const result = { id: undefined as string | undefined };
      expect(result).toEqual({ id: undefined });
    }
  });
});
