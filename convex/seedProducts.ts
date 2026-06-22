import { mutation } from "./_generated/server";
import { v } from "convex/values";

export const seed = mutation({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const products = [
      {name:"Dat Divi Engine Life Crop-top (3-Tone)",price:"12.99",categories:[{id:33,name:"Shirts",slug:"shirts-women"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Divi Simplified Crop-top",price:"12.99",categories:[{id:33,name:"Shirts",slug:"shirts-women"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Divi Ninja Tee",price:"12.99",categories:[{id:33,name:"Shirts",slug:"shirts-women"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Purple Divi Engine Text Zipper Hoodie",price:"27.99",categories:[{id:32,name:"Hoodies",slug:"hoodies-women"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Divi Engine Logo Zipper Hoodie",price:"29.99",categories:[{id:32,name:"Hoodies",slug:"hoodies-women"}],stockStatus:"instock",storeId:args.storeId},
      {name:"WooCommerce Gimme the Money Zipper Hoodie",price:"27.99",categories:[{id:32,name:"Hoodies",slug:"hoodies-women"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Mens Divi Hoodie",price:"34.99",categories:[{id:20,name:"Hoodies",slug:"hoodies"},{id:18,name:"Men",slug:"men"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Mens WordPress Hoodie",price:"34.99",categories:[{id:20,name:"Hoodies",slug:"hoodies"},{id:18,name:"Men",slug:"men"}],stockStatus:"instock",storeId:args.storeId},
      {name:"WordPress Tee",price:"12.99",categories:[{id:18,name:"Men",slug:"men"},{id:19,name:"Shirts",slug:"shirts"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Divi Tee",price:"12.99",categories:[{id:18,name:"Men",slug:"men"},{id:19,name:"Shirts",slug:"shirts"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Divi Engine Tee",price:"14.99",categories:[{id:18,name:"Men",slug:"men"},{id:19,name:"Shirts",slug:"shirts"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Lanyard",price:"7.99",categories:[{id:17,name:"Accessories",slug:"accessories"}],stockStatus:"instock",storeId:args.storeId,onSale:true,salePrice:"7.99"},
      {name:"Brand Buttons",price:"9.99",categories:[{id:17,name:"Accessories",slug:"accessories"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Divi Engine String Bag (Small Logos)",price:"19.99",categories:[{id:17,name:"Accessories",slug:"accessories"}],stockStatus:"instock",storeId:args.storeId},
      {name:"Divi Engine String Bag (Big Logo)",price:"19.99",categories:[{id:17,name:"Accessories",slug:"accessories"}],stockStatus:"instock",storeId:args.storeId},
    ];
    const base = {
      woocommerceId: 0, slug: '', permalink: '', type: 'simple', status: 'publish',
      description: '', shortDescription: '', sku: '', regularPrice: '0',
      salePrice: undefined, onSale: false, purchasable: true, manageStock: false,
      tags: [] as never[], images: [] as never[], attributes: [] as never[], variations: [] as never[],
      totalSales: 0, averageRating: '0', ratingCount: 0, featured: false,
      upsellIds: [] as number[], crossSellIds: [] as number[],
      dateCreated: '', dateModified: '', lastSyncedAt: Date.now(),
      stockQuantity: undefined,
    };
    for (const p of products) {
      await ctx.db.insert("products", { ...base, ...p });
    }
    return "seeded " + products.length;
  },
});
