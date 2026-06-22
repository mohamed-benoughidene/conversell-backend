import { action } from './_generated/server';
import { api } from './_generated/api';

// Re-export everything that exists in lib/polar.ts
export {
  checkSubscriptionAccess,
  checkAndIncrementConversationCount,
  checkSubscriptionTier,
  setPolarCustomerId,
  handleSubscriptionCreated,
  handleSubscriptionUpdated,
  handleSubscriptionCancelled,
  handleSubscriptionRevoked,
  generateCheckoutLink,
  generateCustomerPortalUrl,
  listAllProducts,
  syncPolarProducts,
  ingestConversationEvent,
} from './lib/polar';

// Types for getProducts backward compatibility
// (not defined in lib/polar.ts, kept here until Billing.tsx is migrated)
export interface PolarPrice {
  id: string;
  amount: number;
  currency: string;
  interval: string | null;
  type: string;
}

export interface PolarProduct {
  id: string;
  name: string;
  description: string | null;
  prices: PolarPrice[];
  benefits: string[];
}

export interface GetProductsResult {
  products: PolarProduct[];
  proProductId?: string;
  error?: string;
}

// Thin wrapper — ensures products are synced from Polar into the
// component's products table, then reads from the table.
// Remove when Billing.tsx switches to api.polar.listAllProducts.
export const getProducts = action({
  args: {},
  handler: async (ctx): Promise<GetProductsResult> => {
    await ctx.runAction(api.lib.polar.syncPolarProducts);
    const result = await ctx.runQuery(api.lib.polar.listAllProducts);
    return result as unknown as GetProductsResult;
  },
});
