import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";
import { ebaySoldUrl, enrich, activeSources } from "@/lib/pricing";
import type { AppraisedComic } from "@/lib/types";

export const maxDuration = 300;

// Prefer Google Gemini when its key is set (free tier, no credit card).
// Otherwise fall back to the Vercel AI Gateway (free credits, card required).
function pickModel() {
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return google(process.env.APPRAISER_MODEL || "gemini-flash-latest");
  }
  return process.env.APPRAISER_MODEL || "anthropic/claude-sonnet-4.6";
}

const comicSchema = z.object({
  title: z.string().describe("Series title, e.g. 'The Amazing Spider-Man'"),
  issue: z.string().describe("Issue number as printed, e.g. '300' or 'Annual 1'"),
  publisher: z.string(),
  year: z.string().describe("Cover year or best estimate, e.g. '1988' or '~1990s'"),
  variant: z
    .string()
    .nullable()
    .describe("Variant/printing if identifiable (newsstand, direct, 2nd print, cover B), else null"),
  key_issue_notes: z
    .string()
    .nullable()
    .describe("Why this issue matters if it's a key (first appearance, death, classic cover), else null"),
  condition_estimate: z
    .string()
    .describe("Visible condition from the photo, e.g. 'appears VF - minor spine ticks' or 'cannot assess from photo'"),
  id_confidence: z.enum(["high", "medium", "low"]),
  value_low: z.number().describe("Low end of raw (ungraded) market value in USD"),
  value_high: z.number().describe("High end of raw (ungraded) market value in USD"),
  value_confidence: z.enum(["high", "medium", "low"]),
  value_notes: z
    .string()
    .describe("Reasoning for the value: what drives it, what recent sales tend to look like, caveats"),
});

const resultSchema = z.object({
  photo_notes: z
    .string()
    .describe(
      "Brief notes about the photo(s): how many comics are visible, image quality issues, any comics too obscured to identify."
    ),
  comics: z.array(comicSchema),
});

const SYSTEM = `You are an expert comic book appraiser identifying comics from photos of collections (stacks, longboxes, spreads, shelves).

Identify EVERY comic whose cover is visible enough to identify, even partially. For each one, estimate its current raw (ungraded) market value in USD based on what typical eBay sold listings look like for that book in the visible condition.

Rules:
- Be honest about confidence. A clearly visible famous cover = high confidence. A partially obscured spine = low confidence.
- Distinguish printings/variants when visible (newsstand vs direct, 2nd print) since value differs hugely. If you can't tell, say so in value_notes and price the common version.
- Most bronze/copper/modern age non-key comics are worth $1-5 raw. Do not inflate values. Key issues are the exception.
- Values are for the RAW book in the condition visible in the photo, not graded/slabbed prices.
- If a comic is visible but unidentifiable, mention it in photo_notes rather than guessing.`;

interface ImagePayload {
  data: string;
  media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
}

export async function POST(request: Request) {
  let images: ImagePayload[];
  try {
    const body = await request.json();
    images = body.images;
    if (!Array.isArray(images) || images.length === 0 || images.length > 8) {
      return Response.json({ error: "Send 1-8 images." }, { status: 400 });
    }
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const { object } = await generateObject({
      model: pickModel(),
      schema: resultSchema,
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: [
            ...images.map((img) => ({
              type: "image" as const,
              image: img.data,
              mediaType: img.media_type,
            })),
            {
              type: "text" as const,
              text: "Identify every comic visible in these photos and appraise each one.",
            },
          ],
        },
      ],
    });

    const comics: AppraisedComic[] = await Promise.all(
      object.comics.map(async (c) => ({
        ...c,
        ebay_sold_url: ebaySoldUrl(c),
        signals: await enrich(c),
      }))
    );

    return Response.json({
      comics,
      photo_notes: object.photo_notes,
      sources_active: activeSources(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const hint = /credential|credit card|unauthorized|401|OIDC|api key/i.test(message)
      ? " — Set GOOGLE_GENERATIVE_AI_API_KEY (free key from aistudio.google.com/apikey, no card needed) in Vercel Environment Variables."
      : "";
    return Response.json({ error: `Appraisal failed: ${message}${hint}` }, { status: 502 });
  }
}
