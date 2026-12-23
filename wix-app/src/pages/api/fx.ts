import type { APIRoute } from "astro";
import { elevatedData, jsonResponse } from "../../lib/wix-server";

export const GET: APIRoute = async () => {
  try {
    const res = await elevatedData.query("BrandzyFxRates").limit(20).find();
    const items = res.items || [];
    if (items.length > 0) {
      return jsonResponse({
        source: "wix-data",
        rates: items.map((r: any) => ({
          pair: r.pair,
          baseCurrency: r.baseCurrency,
          quoteCurrency: r.quoteCurrency,
          rate: r.rate,
          source: r.source,
          fetchedAt: r.fetchedAt,
        })),
      });
    }
  } catch {
    // fall through to reference rates
  }

  return jsonResponse({
    source: "reference-default",
    rates: [
      { pair: "USD_INR", baseCurrency: "USD", quoteCurrency: "INR", rate: 84.5 },
      { pair: "INR_USD", baseCurrency: "INR", quoteCurrency: "USD", rate: 0.011834 },
    ],
    note: "Reference conversion rate; populate BrandzyFxRates for operator-pinned FX rates.",
  });
};
