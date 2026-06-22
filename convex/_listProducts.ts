import { query } from "./_generated/server";

export const list = query({
  args: {},
  handler: async (ctx) => {
    const products = await ctx.db.query("products").order("desc").take(100);
    return products.map(p => ({
      name: p.name,
      price: p.price,
      onSale: p.onSale,
      salePrice: p.salePrice,
      category: p.categories?.[0]?.name,
      description: (p.description || p.shortDescription || "").substring(0, 100),
    }));
  },
});
