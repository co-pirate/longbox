import type { BarcodeResult, BarcodeListingStats } from "@/lib/types";

export const maxDuration = 120;

function soldUrl(upc: string): string {
  return `https://www.ebay.com/sch/i.html?_nkw=${upc}&LH_Complete=1&LH_Sold=1`;
}
function activeUrl(upc: string): string {
  return `https://www.ebay.com/sch/i.html?_nkw=${upc}`;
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

async function ebayByGtin(upc: string): Promise<BarcodeListingStats | null> {
  const token = await getEbayToken();
  if (!token) return null;
  try {
    const res = await fetch(
      `https://api.ebay.com/buy/browse/v1/item_summary/search?gtin=${upc}&limit=50`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const prices: number[] = (data.itemSummaries ?? [])
      .map((i: { price?: { value?: string } }) => parseFloat(i.price?.value ?? ""))
      .filter((n: number) => !isNaN(n) && n > 0);
    if (!prices.length) return null;
    prices.sort((a, b) => a - b);
    return {
      count: prices.length,
      min: prices[0],
      median: prices[Math.floor(prices.length / 2)],
      url: activeUrl(upc),
    };
  } catch {
    return null;
  }
}

// Free trial endpoint, ~100 lookups/day, no key required.
async function upcItemDb(upc: string): Promise<{ title: string | null; detail: string | null }> {
  try {
    const res = await fetch(`https://api.upcitemdb.com/prod/trial/lookup?upc=${upc}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { title: null, detail: null };
    const data = await res.json();
    const item = data?.items?.[0];
    if (!item) return { title: null, detail: null };
    return { title: item.title ?? null, detail: item.brand ?? null };
  } catch {
    return { title: null, detail: null };
  }
}

export async function POST(request: Request) {
  let upcs: string[];
  try {
    const body = await request.json();
    upcs = Array.from(
      new Set(
        (body.upcs as string[]).map((u) => String(u).replace(/\D/g, "")).filter((u) => u.length >= 8)
      )
    ).slice(0, 50);
    if (!upcs.length) return Response.json({ error: "No valid barcodes provided." }, { status: 400 });
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const results: BarcodeResult[] = await Promise.all(
    upcs.map(async (upc) => {
      const [meta, listings] = await Promise.all([upcItemDb(upc), ebayByGtin(upc)]);
      return {
        upc,
        title: meta.title,
        detail: meta.detail,
        listings,
        ebay_sold_url: soldUrl(upc),
        ebay_active_url: activeUrl(upc),
      };
    })
  );

  const sources = ["upcitemdb", "ebay-links"];
  if (process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET) sources.push("ebay-api");
  return Response.json({ results, sources_active: sources });
}
