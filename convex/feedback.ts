import { v } from 'convex/values';
import { mutation } from './_generated/server';

export const sendFeedback = mutation({
  args: {
    storeId: v.string(),
    type: v.union(v.literal('bug'), v.literal('feature')),
    title: v.string(),
    description: v.string(),
  },
  handler: async (ctx, args) => {
    if (!args.title || args.title.trim().length < 3) {
      throw new Error('Title must be at least 3 characters');
    }
    if (!args.description || args.description.trim().length < 10) {
      throw new Error('Description must be at least 10 characters');
    }

    const store = await ctx.db
      .query('stores')
      .withIndex('by_storeId', q => q.eq('storeId', args.storeId))
      .first();
    const ownerEmail = store?.ownerEmail;

    await ctx.db.insert('feedback', {
      storeId: args.storeId,
      type: args.type,
      title: args.title.trim(),
      description: args.description.trim(),
      email: ownerEmail,
      createdAt: Date.now(),
    });

    return { success: true };
  },
});
