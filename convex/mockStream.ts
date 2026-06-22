import { mutation } from './_generated/server';
import { v } from 'convex/values';

export const mockStream = mutation({
  args: {
    tokens: v.array(v.string()),
    delayMs: v.optional(v.number()),
  },
  handler: async (_ctx, args) => {
    const delay = args.delayMs ?? 50;
    for (const _token of args.tokens) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return { complete: true, tokenCount: args.tokens.length };
  },
});
