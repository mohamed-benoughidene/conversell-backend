import { v } from 'convex/values';
import { internalAction } from '../_generated/server';

export const sendCap80PercentWarning = internalAction({
  args: {
    storeEmail: v.string(),
    storeName: v.string(),
    tier: v.string(),
    currentCount: v.number(),
    limit: v.number(),
  },
  handler: async (_ctx, args) => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return { id: undefined as string | undefined };

    const from = process.env.RESEND_FROM_NOTIFICATIONS || 'Conversell <notifications@notifications.conversell.tech>';

    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [args.storeEmail],
          subject: `Conversell — ${args.tier} plan at 80% usage`,
          html: `<p>Hi ${args.storeName},</p>
<p>Your Conversell chat widget has used <strong>${args.currentCount} of ${args.limit}</strong> conversations this month (80%+).</p>
<p>Once the limit is reached, the chat widget will be disabled until next month or until you upgrade.</p>
<p><a href="https://app.conversell.ai/billing">View your billing page →</a></p>
<p>— Conversell</p>`,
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

export const sendCap100PercentBlocked = internalAction({
  args: {
    storeEmail: v.string(),
    storeName: v.string(),
    tier: v.string(),
    upgradeTier: v.string(),
    upgradeUrl: v.string(),
  },
  handler: async (_ctx, args) => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return { id: undefined as string | undefined };

    const from = process.env.RESEND_FROM_BILLING || 'Conversell <billing@notifications.conversell.tech>';

    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [args.storeEmail],
          subject: `Conversell — ${args.tier} plan limit reached`,
          html: `<p>Hi ${args.storeName},</p>
<p>Your Conversell chat widget has reached its <strong>${args.tier} plan conversation limit</strong> and has been disabled.</p>
<p>Upgrade to <strong>${args.upgradeTier}</strong> to continue using the chat widget uninterrupted.</p>
<p><a href="${args.upgradeUrl}">Upgrade now →</a></p>
<p>— Conversell</p>`,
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
