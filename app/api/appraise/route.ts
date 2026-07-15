import Anthropic from "@anthropic-ai/sdk";
import { ebaySoldUrl, enrich, activeSources } from "@/lib/pricing";
import type { AppraisedComic, IdentifiedComic } from "@/lib/types";

export const maxDuration = 300;

const SCHEMA = {
  type: "object",
  properties: {
    photo_notes: {
      type: "string",
      description:
        "Brief notes about the photo(s): how many comics are visible, image quality issues, any comics too obscured to identify.",
    },
    comics: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string", description: "Series title, e.g. 'The Amazing Spider-Man'" },
          issue: { type: "string", description: "Issue number as printed, e.g. '300' or 'Annual 1'" },
          publisher: { type: "string" },
          year: { type: "string", description: "Cover year or best estimate, e.g. '1988' or '~1990s'" },
          variant: {
            type: ["string", "null"],
            description: "Variant/printing if identifiable (newsstand, direct, 2nd print, cover B), else null",
          },
          key_issue_notes: {
            type: ["string", "null"],
            description: "Why this issue matters if it's a key (first appearance, death, classic cover), else null",
          },
          condition_estimate: {
            type: "string",
            description: "Visible condition from the photo, e.g. 'appears VF - minor spine ticks visible' or 'cannot assess from photo'",
          },
          id_confidence: { type: "string", enum: ["high", "medium", "low"] },
          value_low: { type: "number", description: "Low end of raw (ungraded) market value in USD" },
          value_high: { type: "number", description: "High end of raw (ungraded) market value in USD" },
          value_confidence: { type: "string", enum: ["high", "medium", "low"] },
          value_notes: {
            type: "string",
            description: "Reasoning for the value: what drives it, what recent sales tend to look like, caveats",
          },
        },
        required: [
          "title", "issue", "publisher", "year", "variant", "key_issue_notes",
          "condition_estimate", "id_confidence", "value_low", "value_high",
          "value_confidence", "value_notes",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["photo_notes", "comics"],
  additionalProperties: false,
} as const;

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
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: "Server is missing ANTHROPIC_API_KEY. Add it in Vercel → Settings → Environment Variables." },
      { status: 500 }
    );
  }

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

  const client = new Anthropic();

  try {
    const response = await client.messages.create({
      model: "claude-opus-4-8",
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
      messages: [
        {
          role: "user",
          content: [
            ...images.map((img) => ({
              type: "image" as const,
              source: { type: "base64" as const, media_type: img.media_type, data: img.data },
            })),
            {
              type: "text" as const,
              text: "Identify every comic visible in these photos and appraise each one.",
            },
          ],
        },
      ],
    });

    if (response.stop_reason === "refusal") {
      return Response.json({ error: "The model declined to process this image." }, { status: 422 });
    }

    const textBlock = response.content.find((b) => b.type === "text");
    if (!textBlock || textBlock.type !== "text") {
      return Response.json({ error: "No result returned from the model." }, { status: 502 });
    }
    const parsed = JSON.parse(textBlock.text) as { photo_notes: string; comics: IdentifiedComic[] };

    const comics: AppraisedComic[] = await Promise.all(
      parsed.comics.map(async (c) => ({
        ...c,
        ebay_sold_url: ebaySoldUrl(c),
        signals: await enrich(c),
      }))
    );

    return Response.json({
      comics,
      photo_notes: parsed.photo_notes,
      sources_active: activeSources(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return Response.json({ error: `Appraisal failed: ${message}` }, { status: 502 });
  }
}
