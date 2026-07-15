export interface IdentifiedComic {
  title: string;
  issue: string;
  publisher: string;
  year: string;
  variant: string | null;
  key_issue_notes: string | null;
  condition_estimate: string;
  id_confidence: "high" | "medium" | "low";
  value_low: number;
  value_high: number;
  value_confidence: "high" | "medium" | "low";
  value_notes: string;
}

export interface PriceSignal {
  source: "ebay" | "gocollect";
  label: string;
  value: number | null;
  url: string | null;
  detail: string;
}

export interface AppraisedComic extends IdentifiedComic {
  ebay_sold_url: string;
  signals: PriceSignal[];
}

export interface BarcodeListingStats {
  count: number;
  min: number;
  median: number;
  url: string;
}

export interface BarcodeResult {
  upc: string;
  title: string | null;
  detail: string | null;
  listings: BarcodeListingStats | null;
  ebay_sold_url: string;
  ebay_active_url: string;
}

export interface BarcodeResponse {
  results: BarcodeResult[];
  sources_active: string[];
  error?: string;
}

export interface AppraiseResponse {
  comics: AppraisedComic[];
  photo_notes: string;
  sources_active: string[];
  error?: string;
}
