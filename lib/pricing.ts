import type { IdentifiedComic, PriceSignal } from "./types";

function searchQuery(c: IdentifiedComic): string {
  return [c.title, `#${c.issue}`, c.variant ?? ""].join(" ").trim();
}

export function ebaySoldUrl(c: IdentifiedComic): string {
  const q = encodeURIComponent(`${searchQuery(c)} comic`);
  return `https://www.ebay.com/sch/i.html?_nkw=${q}&LH_Complete=1&LH_Sold=1&_sacat=63`;
}

let ebayToken: { token: string; expires: number } | null = null;

async function getEbayToken(): Promise<string | null> {
  const id = process.env.EBAY_CLIENT_ID;
  const secret = process.env.EBAY_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (ebayToken && ebayToken.expires > Date.now()) return ebayToken.token;
  const res = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"),
    },
    body: "grant_type=client_credentials&scope=" + encodeURIComponent("https://api.ebay.com/oauth/api_scope"),
  });
  if (!res.ok) return null;
  const data = await res.json();
  ebayToken = { token: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
  return data.access_token;
}

// eBay Browse API returns active listings (asking prices). Sold-price data
// requires the restricted Marketplace Insights API, so this is a market-ask
// signal, not a sale-price signal.
async function ebayActiveListings(c: IdentifiedComic): Promise<PriceSignal | null> {
  const token = await getEbayToken();
  if (!token) return null;
  try {
    const q = encodeURIComponent(`${searchQuery(c)} comic`);
    const res = await fetch(
      `https://api.ebay.com/buy/browse/v1/item_summary/search?q=${q}&category_ids=63&limit=25&sort=price`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const prices: number[] = (data.itemSummaries ?? [])
      .map((i: { price?: { value?: string } }) => parseFloat(i.price?.value ?? ""))
      .filter((n: number) => !isNaN(n) && n > 0);
    if (!prices.length) return null;
    prices.sort((a, b) => a - b);
    const median = prices[Math.floor(prices.length / 2)];
    return {
      source: "ebay",
      label: "eBay asking (median of active listings)",
      value: Math.round(median * 100) / 100,
      url: `https://www.ebay.com/sch/i.html?_nkw=${q}&_sacat=63`,
      detail: `${prices.length} active listings, $${prices[0]}–$${prices[prices.length - 1]}`,
    };
  } catch {
    return null;
  }
}

async function goCollect(c: IdentifiedComic): Promise<PriceSignal | null> {
  const key = process.env.GOCOLLECT_API_KEY;
  if (!key) return null;
  try {
    const q = encodeURIComponent(`${c.title} ${c.issue}`);
    const res = await fetch(
      `https://gocollect.com/api/collectibles/v1/item/search?query=${q}&cam=comics`,
      { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } }
    );
    if (!res.ok) return null;
    const items = await res.json();
    const item = Array.isArray(items) ? items[0] : items?.data?.[0];
    if (!item?.item_id) return null;
    const fmvRes = await fetch(
      `https://gocollect.com/api/insights/v1/item/${item.item_id}`,
      { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } }
    );
    if (!fmvRes.ok) return null;
    const fmv = await fmvRes.json();
    const price = fmv?.fmv?.["9.2"] ?? fmv?.fmv ?? null;
    return {
      source: "gocollect",
      label: "GoCollect FMV",
      value: typeof price === "number" ? price : null,
      url: `https://gocollect.com/comic/${item.item_id}`,
      detail: item.name ?? "matched item",
    };
  } catch {
    return null;
  }
}

export async function enrich(c: IdentifiedComic): Promise<PriceSignal[]> {
  const results = await Promise.all([ebayActiveListings(c), goCollect(c)]);
  return results.filter((s): s is PriceSignal => s !== null);
}

export function activeSources(): string[] {
  const s = ["claude-estimate", "ebay-sold-links"];
  if (process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET) s.push("ebay-api");
  if (process.env.GOCOLLECT_API_KEY) s.push("gocollect-api");
  return s;
}
