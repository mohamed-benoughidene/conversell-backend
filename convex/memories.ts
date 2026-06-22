import { v } from 'convex/values';
import { internalMutation, internalQuery, mutation } from './_generated/server';

const DEFAULT_TTL = 2592000;
const MAX_TTL = 7776000;
const MAX_CONTENT_LENGTH = 1000;
const SOURCE_PATTERN = /^(turn_\d+|probe_message|inferred|manual)$/;

export const createMemory = mutation({
  args: {
    storeId: v.string(),
    sessionId: v.string(),
    visitorCookie: v.string(),
    content: v.string(),
    source: v.string(),
    ttl: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const sourceMatch = SOURCE_PATTERN.test(args.source);
    if (!sourceMatch) {
      throw new Error(`Invalid source: ${args.source}. Must match turn_\\d+|probe_message|inferred|manual`);
    }

    if (!args.content || args.content.length === 0) {
      throw new Error('content must be non-empty');
    }
    if (args.content.length > MAX_CONTENT_LENGTH) {
      throw new Error(`content must be at most ${MAX_CONTENT_LENGTH} characters`);
    }

    const ttl = args.ttl ?? DEFAULT_TTL;
    if (ttl <= 0 || ttl > MAX_TTL) {
      throw new Error(`ttl must be > 0 and <= ${MAX_TTL}`);
    }

    await ctx.db.insert('memories', {
      storeId: args.storeId,
      sessionId: args.sessionId,
      visitorCookie: args.visitorCookie,
      content: args.content,
      source: args.source,
      timestamp: Date.now(),
      ttl,
    });
  },
});

export const getMemories = internalQuery({
  args: {
    storeId: v.string(),
    visitorCookie: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const memories = await ctx.db
      .query('memories')
      .withIndex('by_storeId_visitorCookie', q =>
        q.eq('storeId', args.storeId).eq('visitorCookie', args.visitorCookie)
      )
      .take(100);
    return memories.filter(m => (m.timestamp + m.ttl * 1000) > now);
  },
});

export const getMemoriesBySession = internalQuery({
  args: {
    storeId: v.string(),
    sessionId: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const memories = await ctx.db
      .query('memories')
      .withIndex('by_storeId_sessionId', q =>
        q.eq('storeId', args.storeId).eq('sessionId', args.sessionId)
      )
      .take(100);
    return memories.filter(m => (m.timestamp + m.ttl * 1000) > now);
  },
});

export const getExpiredMemories = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const all = await ctx.db.query('memories').collect();
    return all.filter(m => (m.timestamp + m.ttl * 1000) <= now);
  },
});

export const deleteMemory = internalMutation({
  args: { memoryId: v.id('memories') },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.memoryId);
  },
});
