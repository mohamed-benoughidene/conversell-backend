import { v } from 'convex/values';
import { mutation, internalMutation, internalAction, internalQuery } from './_generated/server';
import { internal } from './_generated/api';

export const createLead = mutation({
  args: {
    storeId: v.string(),
    sessionId: v.string(),
    visitorEmail: v.string(),
    visitorMessage: v.optional(v.string()),
    source: v.union(v.literal('l2_static'), v.literal('l3_handoff')),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('leads')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    if (existing) return { leadId: existing._id };

    const session = await ctx.db
      .query('sessions')
      .withIndex('by_sessionId', q => q.eq('sessionId', args.sessionId))
      .first();
    const transcript = (session?.messages ?? []).map((m: any) => ({
      role: m.role as 'visitor' | 'agent',
      content: m.content,
      timestamp: m.timestamp,
    }));
    const leadScore = session?.leadScore?.total;

    const leadId = await ctx.db.insert('leads', {
      storeId: args.storeId,
      sessionId: args.sessionId,
      visitorEmail: args.visitorEmail,
      visitorMessage: args.visitorMessage,
      transcript,
      leadScore,
      source: args.source,
      createdAt: Date.now(),
    });

    await ctx.scheduler.runAfter(0, internal.leads.sendHandoffEmail, { leadId });

    return { leadId };
  },
});

export const sendHandoffEmail = internalAction({
  args: { leadId: v.id('leads') },
  handler: async (ctx, args) => {
    const lead = await ctx.runQuery(internal.leads.getLead, { leadId: args.leadId });
    if (!lead) return;

    const store = await ctx.runQuery(internal.stores.getForSync, { storeId: lead.storeId });
    if (!store) return;

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return;

    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.RESEND_FROM_LEADS || 'Conversell <team@notifications.conversell.tech>',
          reply_to: lead.visitorEmail,
          to: [store.ownerEmail],
          subject: `New lead from ${lead.visitorEmail}`,
          html: `<p>A visitor left their contact information via the Conversell chat widget.</p>
<p><strong>Email:</strong> ${lead.visitorEmail}</p>
<p><strong>Message:</strong> ${lead.visitorMessage || 'N/A'}</p>
<p><strong>Lead Score:</strong> ${lead.leadScore ?? 'N/A'}</p>
<p><em>Source: ${lead.source === 'l2_static' ? 'Technical issue prevented chat from working' : 'The AI couldn\'t fully answer the visitor\'s question'}</em></p>`,
        }),
      });

      if (res.ok) {
        await ctx.runMutation(internal.leads.markNotified, { leadId: args.leadId });
      }
    } catch {
      // notifiedAt stays null — dashboard surfaces un-notified leads
    }
  },
});

export const getLead = internalQuery({
  args: { leadId: v.id('leads') },
  handler: async (ctx, args) => {
    return ctx.db.get(args.leadId);
  },
});

export const markNotified = internalMutation({
  args: { leadId: v.id('leads') },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.leadId, { notifiedAt: Date.now() });
  },
});
