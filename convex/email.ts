import { v } from 'convex/values';
import { internalAction } from './_generated/server';

// TODO(spec-001): wire into onboarding flow

export const sendMagicLink = internalAction({
  args: {
    email: v.string(),
    storeId: v.string(),
    token: v.string(),
    wpSiteUrl: v.string(),
  },
  handler: async (_ctx, args) => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return { id: undefined as string | undefined };

    const from = process.env.RESEND_FROM_ONBOARDING || 'Conversell <onboarding@notifications.conversell.tech>';

    try {
      const magicLinkUrl = `${args.wpSiteUrl}/wp-admin/admin.php?page=conversell&token=${args.token}`;

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [args.email],
          subject: 'Connect your store to Conversell',
          html: `<p>Click the link below to connect your WooCommerce store to Conversell:</p>
<p><a href="${magicLinkUrl}">
  Connect My Store
</a></p>
<p>This link expires in 24 hours.</p>
<p>If you did not request this, you can safely ignore this email.</p>`,
        }),
      });

      const body = await res.json();
      if (res.ok) {
        return { id: body.id as string | undefined };
      }
      return { id: undefined as string | undefined };
    } catch {
      return { id: undefined as string | undefined };
    }
  },
});
