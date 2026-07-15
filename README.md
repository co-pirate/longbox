# Longbox 📦

**Open-source comic book photo appraiser.** Snap a photo of a stack of comics and get an identification and market value for every book in the shot — like CLZ Comics, but you never type anything.

Two modes:

| Mode | How it works | Accuracy |
|---|---|---|
| **Fronts · Estimate** | AI vision (Claude) reads the covers, identifies series/issue/variant, and estimates raw market value with confidence ratings | Ballpark — great for triaging a collection fast |
| **Backs · Exact** | Client-side bulk barcode scanning (zxing-wasm) decodes every UPC in the photo, identifying the *exact* edition, then pulls live prices and links to real eBay sold listings | Exact identification; verify prices via the sold-listings links |

## Features

- Bulk: multiple comics per photo, up to 8 photos per run
- Mobile-first — take photos straight from your phone camera
- Key-issue detection ("first appearance of…") and condition notes from the photo
- One-tap "eBay sold listings" verification link for every book
- CSV export
- Optional integrations that light up automatically when env keys are present (see below)
- No database, no accounts — photos are processed and discarded

## Getting started

```bash
npm install
cp .env.example .env.local   # add your Anthropic API key
npm run dev
```

## Environment variables

Fronts mode needs one (free) AI provider:

- **Google Gemini (recommended — 100% free, no card):** grab a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and set `GOOGLE_GENERATIVE_AI_API_KEY`. Uses `gemini-2.5-flash` by default.
- **Vercel AI Gateway (Claude, free monthly credits but requires a card on file):** used automatically when no Gemini key is set; auth is automatic on Vercel deployments (OIDC).

| Variable | Required | What it enables |
|---|---|---|
| `GOOGLE_GENERATIVE_AI_API_KEY` | recommended | Free Gemini vision appraisals (no credit card) |
| `AI_GATEWAY_API_KEY` | only off-Vercel | AI Gateway auth for local/non-Vercel environments |
| `APPRAISER_MODEL` | optional | Override the vision model (Gemini model id, or gateway slug like `anthropic/claude-sonnet-4.6`) |
| `EBAY_CLIENT_ID` / `EBAY_CLIENT_SECRET` | optional | Live eBay listing prices (Browse API) for both modes ([eBay developer program](https://developer.ebay.com)) |
| `GOCOLLECT_API_KEY` | optional | GoCollect FMV data on Fronts results |

Backs mode works with **zero keys** — barcode decoding runs in your browser and title lookup uses UPCitemdb's free tier.

## Deploy

One-click deploy to [Vercel](https://vercel.com): import the repo, add `ANTHROPIC_API_KEY` under Settings → Environment Variables, done.

## Accuracy notes (read this)

- Fronts-mode values are AI estimates for **raw (ungraded)** copies, tuned to be conservative. They are not a professional appraisal.
- Truly authoritative sold-price data (GoCollect, CovrPrice, eBay Marketplace Insights) is licensed/restricted — that's why every result includes a direct eBay **sold listings** link so you can verify in one tap.
- Barcodes identify the exact series/issue/printing, but many variant covers share a UPC.

## Stack

Next.js 16 (App Router) · Tailwind CSS 4 · Anthropic API (Claude vision + structured outputs) · zxing-wasm

## License

MIT
