import crypto from 'node:crypto';

export interface ShopifyProductVariant {
  id: number;
  title: string;
  price: string;
  sku: string;
  inventory_quantity: number;
}

export interface ShopifyProductImage {
  id: number;
  src: string;
}

export interface ShopifyProductPayload {
  id: number;
  title: string;
  handle: string;
  body_html?: string;
  product_type?: string;
  variants: ShopifyProductVariant[];
  images: ShopifyProductImage[];
  status?: string;
}

export class ShopifyAdapter {
  /**
   * Verify Shopify Webhook HMAC header
   */
  static verifyWebhookHmac(rawBody: string | Buffer, hmacHeader: string, apiSecret: string): boolean {
    if (!hmacHeader || !apiSecret) return false;
    const bodyStr = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
    const generatedHash = crypto
      .createHmac('sha256', apiSecret)
      .update(bodyStr, 'utf8')
      .digest('base64');

    try {
      return crypto.timingSafeEqual(
        Buffer.from(generatedHash, 'utf8'),
        Buffer.from(hmacHeader, 'utf8')
      );
    } catch {
      return false;
    }
  }

  /**
   * Normalize Shopify product payload to internal product format
   */
  static normalizeShopifyProduct(shopifyProduct: ShopifyProductPayload) {
    const primaryVariant = shopifyProduct.variants?.[0];
    const price = primaryVariant ? parseFloat(primaryVariant.price) || 0.0 : 0.0;
    const inventory = shopifyProduct.variants?.reduce(
      (sum, v) => sum + (v.inventory_quantity || 0),
      0
    ) || 0;

    const imageUrls = (shopifyProduct.images || []).map((img) => img.src);
    const cleanDescription = (shopifyProduct.body_html || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      externalId: String(shopifyProduct.id),
      externalProvider: 'shopify' as const,
      title: shopifyProduct.title,
      handle: shopifyProduct.handle || shopifyProduct.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      description: cleanDescription,
      category: shopifyProduct.product_type || 'Uncategorized',
      price,
      currency: 'USD',
      availabilityStatus: inventory > 0 ? ('in_stock' as const) : ('out_of_stock' as const),
      imageUrls,
      inventoryQuantity: inventory,
      metadata: {
        shopifyId: shopifyProduct.id,
        variantCount: shopifyProduct.variants?.length || 0,
        status: shopifyProduct.status || 'active',
      },
    };
  }
}
