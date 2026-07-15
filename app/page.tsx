"use client";

import { useCallback, useRef, useState } from "react";
import type { AppraiseResponse, AppraisedComic, BarcodeResponse } from "@/lib/types";

const MAX_IMAGES = 8;
const MAX_EDGE = 2000;

type Mode = "fronts" | "backs";

async function downscale(file: File): Promise<{ data: string; media_type: "image/jpeg" }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return { data: dataUrl.split(",")[1], media_type: "image/jpeg" };
}

async function decodeBarcodes(file: File): Promise<string[]> {
  const { readBarcodes } = await import("zxing-wasm/reader");
  const results = await readBarcodes(file, {
    formats: ["UPCA", "EAN13", "UPCE"],
    tryHarder: true,
    maxNumberOfSymbols: 60,
  });
  return results.filter((r) => r.isValid).map((r) => r.text);
}

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}
function moneyRange(lo: number, hi: number): string {
  const f = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  return `${f(lo)} – ${f(hi)}`;
}

function ConfidenceBadge({ label, level }: { label: string; level: "high" | "medium" | "low" }) {
  const colors = {
    high: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    medium: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    low: "bg-red-500/15 text-red-400 border-red-500/30",
  };
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${colors[level]}`}>
      {label} {level}
    </span>
  );
}

function toCsv(comics: AppraisedComic[]): string {
  const esc = (s: string | number | null) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const header = "Title,Issue,Publisher,Year,Variant,Key Notes,Condition,Value Low,Value High,Confidence,Notes,eBay Sold Link";
  const rows = comics.map((c) =>
    [c.title, c.issue, c.publisher, c.year, c.variant, c.key_issue_notes, c.condition_estimate,
     c.value_low, c.value_high, c.value_confidence, c.value_notes, c.ebay_sold_url].map(esc).join(",")
  );
  return [header, ...rows].join("\n");
}

export default function Home() {
  const [mode, setMode] = useState<Mode>("fronts");
  const [previews, setPreviews] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<AppraiseResponse | null>(null);
  const [barcodes, setBarcodes] = useState<BarcodeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const browseRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const clearResults = () => {
    setResult(null);
    setBarcodes(null);
    setError(null);
  };

  const addFiles = useCallback((list: FileList | File[]) => {
    const imgs = Array.from(list).filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return;
    setFiles((prev) => [...prev, ...imgs].slice(0, MAX_IMAGES));
    imgs.forEach((f) => {
      const reader = new FileReader();
      reader.onload = () => setPreviews((prev) => [...prev, reader.result as string].slice(0, MAX_IMAGES));
      reader.readAsDataURL(f);
    });
    clearResults();
  }, []);

  const runFronts = async () => {
    setStatus("Reading covers and estimating values… (can take a minute)");
    const images = await Promise.all(files.map(downscale));
    const res = await fetch("/api/appraise", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ images }),
    });
    const data: AppraiseResponse = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || `Request failed (${res.status})`);
    setResult(data);
  };

  const runBacks = async () => {
    setStatus("Scanning barcodes in your photos…");
    const all = (await Promise.all(files.map(decodeBarcodes))).flat();
    const unique = Array.from(new Set(all));
    if (!unique.length) {
      throw new Error(
        "No barcodes found. Get closer so each barcode is sharp and well lit — a photo of 4-9 backs at a time works best."
      );
    }
    setStatus(`Found ${unique.length} barcode${unique.length === 1 ? "" : "s"} — looking up prices…`);
    const res = await fetch("/api/barcode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upcs: unique }),
    });
    const data: BarcodeResponse = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || `Request failed (${res.status})`);
    setBarcodes(data);
  };

  const go = async () => {
    if (!files.length) return;
    setLoading(true);
    clearResults();
    try {
      if (mode === "fronts") await runFronts();
      else await runBacks();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setLoading(false);
      setStatus("");
    }
  };

  const reset = () => {
    setFiles([]);
    setPreviews([]);
    clearResults();
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    reset();
  };

  const downloadCsv = () => {
    if (!result) return;
    const blob = new Blob([toCsv(result.comics)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "longbox-appraisal.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const totalLow = result?.comics.reduce((s, c) => s + c.value_low, 0) ?? 0;
  const totalHigh = result?.comics.reduce((s, c) => s + c.value_high, 0) ?? 0;

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:py-10">
      <header className="mb-6 text-center sm:mb-8">
        <h1 className="text-3xl font-black tracking-tight sm:text-4xl">
          <span className="text-yellow-400">LONG</span>BOX
        </h1>
        <p className="mt-2 text-sm text-zinc-400 sm:text-base">
          Snap a photo of your comics. Get an ID and price for every book in the shot.
        </p>
      </header>

      {/* Mode tabs */}
      <div className="mb-5 grid grid-cols-2 gap-2 rounded-xl bg-zinc-900 p-1.5">
        <button
          onClick={() => switchMode("fronts")}
          className={`min-h-12 rounded-lg px-3 py-2.5 text-sm font-semibold transition sm:text-base ${
            mode === "fronts" ? "bg-yellow-400 text-black" : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          Fronts · Estimate
          <span className="block text-xs font-normal opacity-70">AI reads the covers</span>
        </button>
        <button
          onClick={() => switchMode("backs")}
          className={`min-h-12 rounded-lg px-3 py-2.5 text-sm font-semibold transition sm:text-base ${
            mode === "backs" ? "bg-yellow-400 text-black" : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          Backs · Exact
          <span className="block text-xs font-normal opacity-70">Bulk barcode scan</span>
        </button>
      </div>

      {/* Hidden inputs: gallery browse + direct camera capture (mobile) */}
      <input ref={browseRef} type="file" accept="image/*" multiple hidden
        onChange={(e) => e.target.files && addFiles(e.target.files)} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => e.target.files && addFiles(e.target.files)} />

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
        className={`rounded-2xl border-2 border-dashed p-5 text-center transition-colors sm:p-8
          ${dragging ? "border-yellow-400 bg-yellow-400/5" : "border-zinc-700"}`}
      >
        <p className="text-sm text-zinc-500 sm:text-base">
          {mode === "fronts"
            ? `Up to ${MAX_IMAGES} photos of covers — stacks, spreads, or longbox rows. Straight-on and well lit works best.`
            : `Up to ${MAX_IMAGES} photos of the BACKS. Lay 4-9 comics barcode-up per shot, get close, keep barcodes sharp.`}
        </p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <button
            onClick={() => cameraRef.current?.click()}
            className="min-h-12 rounded-xl bg-zinc-800 px-6 py-3 font-semibold text-white active:bg-zinc-700 sm:hidden"
          >
            📷 Take a photo
          </button>
          <button
            onClick={() => browseRef.current?.click()}
            className="min-h-12 rounded-xl border border-zinc-600 px-6 py-3 font-semibold text-zinc-200 hover:bg-zinc-800 active:bg-zinc-700"
          >
            Choose photos
          </button>
        </div>
        <p className="mt-3 hidden text-xs text-zinc-600 sm:block">…or drag &amp; drop here</p>
      </div>

      {previews.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {previews.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src={src} alt={`upload ${i + 1}`} className="h-20 rounded-lg object-cover sm:h-28" />
          ))}
        </div>
      )}

      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        <button
          onClick={go}
          disabled={!files.length || loading}
          className="min-h-12 rounded-xl bg-yellow-400 px-6 py-3 text-base font-bold text-black transition active:bg-yellow-300 hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {loading ? "Working…" : mode === "fronts" ? "Appraise my comics" : "Scan barcodes & price"}
        </button>
        {(files.length > 0 || result || barcodes) && (
          <button onClick={reset} className="min-h-12 rounded-xl border border-zinc-700 px-6 py-3 font-medium text-zinc-300 hover:bg-zinc-800 active:bg-zinc-800">
            Start over
          </button>
        )}
      </div>

      {loading && status && (
        <div className="mt-6 rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">{status}</div>
      )}

      {error && (
        <div className="mt-6 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300">{error}</div>
      )}

      {/* Fronts results */}
      {result && (
        <section className="mt-8">
          <div className="mb-5 rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
            <h2 className="text-lg font-bold sm:text-xl">
              {result.comics.length} comic{result.comics.length === 1 ? "" : "s"} identified
            </h2>
            <p className="mt-1 text-2xl font-black text-yellow-400 sm:text-3xl">
              {moneyRange(totalLow, totalHigh)}
            </p>
            {result.photo_notes && <p className="mt-2 text-sm text-zinc-400">{result.photo_notes}</p>}
            <button onClick={downloadCsv} className="mt-3 min-h-10 rounded-lg border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-800 active:bg-zinc-800">
              Export CSV
            </button>
          </div>

          <div className="space-y-3 sm:space-y-4">
            {result.comics.map((c, i) => (
              <div key={i} className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
                <h3 className="text-base font-bold sm:text-lg">
                  {c.title} <span className="text-yellow-400">#{c.issue}</span>
                </h3>
                <p className="text-sm text-zinc-400">
                  {c.publisher} · {c.year}
                  {c.variant && <> · {c.variant}</>}
                </p>
                {c.key_issue_notes && (
                  <p className="mt-1 text-sm font-medium text-amber-300">🔑 {c.key_issue_notes}</p>
                )}
                <p className="mt-2 text-xl font-black sm:text-2xl">{moneyRange(c.value_low, c.value_high)}</p>
                <div className="mt-1 flex flex-wrap gap-2">
                  <ConfidenceBadge label="ID" level={c.id_confidence} />
                  <ConfidenceBadge label="value" level={c.value_confidence} />
                </div>
                <p className="mt-3 text-sm text-zinc-400">
                  <span className="font-medium text-zinc-300">Condition:</span> {c.condition_estimate}
                </p>
                <p className="mt-1 text-sm text-zinc-400">{c.value_notes}</p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <a href={c.ebay_sold_url} target="_blank" rel="noopener noreferrer"
                    className="rounded-lg border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-center text-sm text-blue-300 active:bg-blue-500/20 hover:bg-blue-500/20">
                    Verify: eBay sold listings ↗
                  </a>
                  {c.signals.map((s, j) => (
                    <a key={j} href={s.url ?? "#"} target="_blank" rel="noopener noreferrer" title={s.detail}
                      className="rounded-lg border border-zinc-700 px-3 py-2 text-center text-sm text-zinc-300 hover:bg-zinc-800 active:bg-zinc-800">
                      {s.label}: {s.value != null ? money(s.value) : "—"} ↗
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <p className="mt-8 text-center text-xs text-zinc-600">
            Estimates are AI-generated for raw (ungraded) copies and are not a professional appraisal.
            Always verify against the eBay sold listings link before buying or selling.
          </p>
        </section>
      )}

      {/* Backs / barcode results */}
      {barcodes && (
        <section className="mt-8">
          <div className="mb-5 rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
            <h2 className="text-lg font-bold sm:text-xl">
              {barcodes.results.length} barcode{barcodes.results.length === 1 ? "" : "s"} scanned
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              Each result is the exact edition encoded in the barcode — no guesswork. Tap the sold-listings
              link to see what that exact book actually sells for.
            </p>
          </div>
          <div className="space-y-3">
            {barcodes.results.map((r) => (
              <div key={r.upc} className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
                <h3 className="text-base font-bold sm:text-lg">{r.title ?? "Unknown title"}</h3>
                <p className="text-xs text-zinc-500">
                  UPC {r.upc}
                  {r.detail && <> · {r.detail}</>}
                </p>
                {r.listings ? (
                  <p className="mt-2 text-lg font-black sm:text-xl">
                    Listed now from {money(r.listings.min)}{" "}
                    <span className="text-sm font-normal text-zinc-400">
                      (median {money(r.listings.median)}, {r.listings.count} live listings)
                    </span>
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-zinc-500">
                    Live listing prices need eBay API keys — use the links below for exact prices.
                  </p>
                )}
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <a href={r.ebay_sold_url} target="_blank" rel="noopener noreferrer"
                    className="rounded-lg border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-center text-sm text-blue-300 active:bg-blue-500/20 hover:bg-blue-500/20">
                    Exact sold prices on eBay ↗
                  </a>
                  <a href={r.ebay_active_url} target="_blank" rel="noopener noreferrer"
                    className="rounded-lg border border-zinc-700 px-3 py-2 text-center text-sm text-zinc-300 hover:bg-zinc-800 active:bg-zinc-800">
                    Current listings ↗
                  </a>
                </div>
              </div>
            ))}
          </div>
          <p className="mt-8 text-center text-xs text-zinc-600">
            Barcodes identify the exact series, issue, and printing. Note: many variant covers share the
            same UPC, and newsstand copies use different codes than direct editions.
          </p>
        </section>
      )}
    </main>
  );
}
