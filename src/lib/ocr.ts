// Client-side receipt parser & OCR runner for GCash, Maya, and Bank receipts
// Designed to work reliably on Vercel — all OCR runs in the user's browser via WebAssembly

export type ParsedReceipt = {
  success: boolean;
  amount: number | null;
  referenceNumber: string | null;
  /** ISO date in YYYY-MM-DD format (matches the portal date input and the API) */
  date: string | null;
  customerName: string | null;
  rawText?: string;
  error?: string;
};

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const MONTH_NAME =
  "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";

// Currency prefix: ₱, PHP, or P directly before a number (e.g. "P500.00")
const CURRENCY = "(?:₱|PHP\\s*|[Pp](?=\\s*\\d))";

// Amount number: handles 1,000.00 / 1 000.00 / 500.00 / 500
const AMOUNT_NUM = "(\\d{1,3}(?:[ ,]\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseAmountValue(raw: string): number | null {
  const cleaned = raw.replace(/[ ,]/g, "");
  const value = parseFloat(cleaned);
  if (!Number.isFinite(value) || value <= 0 || value > 10_000_000) return null;
  return value;
}

/**
 * Clean OCR text before parsing: normalise whitespace, remove zero-width chars,
 * and unify peso sign variants OCR produces in place of "₱".
 */
function normalizeOcrText(rawText: string): string {
  return rawText
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "");
}

function extractAmount(text: string): number | null {
  // Priority labels from GCash receipts (new and old layouts).
  // "Total Amount Sent" is the final amount; "Amount Sent" / "You sent" / "Amount" come next.
  const labels: RegExp[] = [
    /Total\s*Amount\s*(?:Sent|Paid|Transferred)?/i,
    /Amount\s*(?:Sent|Paid|Transferred)/i,
    /You\s+sent/i,
    /Amount/i,
  ];

  for (const label of labels) {
    const labelMatch = label.exec(text);
    if (!labelMatch) continue;
    const start = labelMatch.index + labelMatch[0].length;
    // Look at the label line and the next short piece of text for the value.
    const after = text.slice(start, start + 45);
    const valueMatch = after.match(
      new RegExp(`^[^0-9]{0,15}?(?:${CURRENCY}\\s*)?${AMOUNT_NUM}`)
    );
    if (valueMatch) {
      const value = parseAmountValue(valueMatch[1]);
      if (value !== null) return value;
    }
  }

  // Fallback: first peso-marked amount on the receipt.
  const currencyMatch = text.match(new RegExp(`${CURRENCY}\\s*${AMOUNT_NUM}`));
  if (currencyMatch) {
    const value = parseAmountValue(currencyMatch[1]);
    if (value !== null) return value;
  }

  return null;
}

/** Keep only the longest reference-like digit chunk and fix common OCR letter swaps. */
function cleanRefCandidate(text: string): string {
  const chunks = text.match(/[0-9OoIl|][0-9OoIl|\s,.\-]*[0-9OoIl|]/g) ?? [];
  let best = "";
  for (const chunk of chunks) {
    const digits = chunk
      .replace(/[Oo]/g, "0")
      .replace(/[Il|]/g, "1")
      .replace(/\D/g, "");
    if (digits.length > best.length) best = digits;
  }
  return best;
}

function extractReferenceNumber(text: string): string | null {
  // Labels OCR produces: "Ref No.", "Ref. No.", "Reference No.", "Ref #", "Transaction Ref"
  const refLabel = /\bref(?:erence)?(?:\s*\.?\s*(?:no\.?|number|num\.?|#))?\b/gi;
  let match: RegExpExecArray | null;
  while ((match = refLabel.exec(text)) !== null) {
    const start = match.index + match[0].length;
    const windowLines = text.slice(start, start + 90).split("\n");
    const candidateText = windowLines.slice(0, 2).join("\n");
    const digits = cleanRefCandidate(candidateText);
    if (digits.length >= 8) {
      // GCash references are 13 digits. If extra digits got captured, keep the first 13.
      return digits.length > 13 ? digits.slice(0, 13) : digits;
    }
  }

  // Fallback: a standalone 13-digit reference, contiguous or in groups.
  const direct = text.match(/\b\d{13}\b/);
  if (direct) return direct[0];

  const spaced = text.match(
    /\b\d{4}[\s-]\d{3}[\s-]\d{6}\b|\b\d{3}[\s-]\d{3}[\s-]\d{3}[\s-]\d{4}\b/
  );
  if (spaced) {
    const digits = spaced[0].replace(/\D/g, "");
    if (digits.length >= 8) return digits.slice(0, 13);
  }

  return null;
}

function extractDate(text: string): string | null {
  // 1. Month first: "Dec 22, 2026" / "December 22 2026" / "Dec 22nd, 2026"
  const monthFirst = new RegExp(
    `\\b${MONTH_NAME}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?[,\\s-]+(\\d{4})\\b`,
    "i"
  );
  const mf = monthFirst.exec(text);
  if (mf) {
    const month = MONTHS[mf[1].toLowerCase()];
    const iso = toIsoDate(parseInt(mf[3], 10), month, parseInt(mf[2], 10));
    if (iso) return iso;
  }

  // 2. Day first: "22 Dec 2026" / "22 December 2026"
  const dayFirst = new RegExp(
    `\\b(\\d{1,2})[\\s-]+${MONTH_NAME}[,\\s-]+(\\d{4})\\b`,
    "i"
  );
  const df = dayFirst.exec(text);
  if (df) {
    const month = MONTHS[df[2].toLowerCase()];
    const iso = toIsoDate(parseInt(df[3], 10), month, parseInt(df[1], 10));
    if (iso) return iso;
  }

  // 3. ISO style: "2026-12-22"
  const isoMatch = text.match(/\b(20\d{2})[\/.-](\d{1,2})[\/.-](\d{1,2})\b/);
  if (isoMatch) {
    const iso = toIsoDate(
      parseInt(isoMatch[1], 10),
      parseInt(isoMatch[2], 10),
      parseInt(isoMatch[3], 10)
    );
    if (iso) return iso;
  }

  // 4. Numeric: "12/22/2026" or "22/12/2026" (try MM/DD/YYYY first, then DD/MM/YYYY)
  const numeric = text.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})\b/);
  if (numeric) {
    let year = parseInt(numeric[3], 10);
    if (year < 100) year += 2000;
    const a = parseInt(numeric[1], 10);
    const b = parseInt(numeric[2], 10);
    return toIsoDate(year, a, b) ?? toIsoDate(year, b, a);
  }

  return null;
}

function extractCustomerName(text: string): string | null {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const isBadName = (s: string) =>
    !s ||
    s.length < 2 ||
    /^[+0-9\s()-]+$/.test(s) ||
    /^(amount|total|ref|reference|gcash|maya|send|sent|received|date|time|fee|balance)/i.test(s);

  const cleanName = (s: string) => s.replace(/[e*.*•]{3,}/g, "•••").trim();

  // Layout 1: label line followed by the name ("Send to", "Sent to", "Express Send")
  const labelIdx = lines.findIndex((l) =>
    /^(?:send\s*to|sent\s*to|express\s*send|recipient|to)\b/i.test(l)
  );
  if (labelIdx !== -1) {
    for (let i = labelIdx + 1; i < Math.min(lines.length, labelIdx + 4); i++) {
      const candidate = cleanName(lines[i]);
      if (!isBadName(candidate)) return candidate;
    }
  }

  // Layout 2: inline "You sent ₱500.00 to Juan Dela Cruz"
  const inline = text.match(/You\s+sent\s+[^\n]*?\bto\s+([A-Za-z][A-Za-z .'-]{1,60})/i);
  if (inline) {
    const candidate = cleanName(inline[1]);
    if (!isBadName(candidate)) return candidate;
  }

  // Layout 3: "Express Send" line followed by the name on the next line
  const expressIdx = lines.findIndex((l) => /Express\s*Send/i.test(l));
  if (expressIdx !== -1 && lines[expressIdx + 1]) {
    const candidate = cleanName(lines[expressIdx + 1]);
    if (!isBadName(candidate)) return candidate;
  }

  return null;
}

/**
 * Pure regex parser to extract GCash / Maya receipt fields from raw OCR text.
 * Handles current GCash layouts: "Amount / Total Amount Sent", "You sent",
 * "Ref No." / "Reference No.", and dates in month-name or numeric format.
 */
export function parseReceiptText(rawText: string): ParsedReceipt {
  const text = normalizeOcrText(rawText || "");

  if (!text.trim()) {
    return {
      success: false,
      amount: null,
      referenceNumber: null,
      date: null,
      customerName: null,
      rawText,
      error: "OCR returned empty text. The image may be too blurry or not a receipt.",
    };
  }

  const amount = extractAmount(text);
  const referenceNumber = extractReferenceNumber(text);
  const date = extractDate(text);
  const customerName = extractCustomerName(text);

  return {
    success: !!(amount || referenceNumber),
    amount,
    referenceNumber,
    date,
    customerName,
    rawText,
  };
}

/**
 * Prepare a receipt screenshot for Tesseract: upscale small images and boost
 * contrast to grayscale. Screenshots are often ~1080px wide, and Tesseract
 * reads text better at a larger size with a clean background.
 * Falls back to the original file if canvas processing fails.
 */
async function preprocessReceiptImage(file: File): Promise<Blob | File> {
  if (typeof document === "undefined" || typeof createImageBitmap === "undefined") {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = bitmap.width < 1400 ? Math.min(2, 2000 / bitmap.width) : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      bitmap.close();
      return file;
    }

    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      // Darken dark text and lighten light backgrounds slightly.
      const value = gray < 110 ? Math.max(0, gray - 25) : gray > 170 ? Math.min(255, gray + 20) : gray;
      data[i] = data[i + 1] = data[i + 2] = value;
    }
    ctx.putImageData(imageData, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png")
    );
    return blob ?? file;
  } catch {
    return file;
  }
}

/**
 * Browser-only client OCR using tesseract.js v7 with explicit CDN paths.
 *
 * Why explicit CDN paths?
 * ─────────────────────
 * On Vercel (and other static-hosting / edge platforms), the Next.js bundler
 * does NOT include tesseract.js's WASM core or trained-data files in the
 * client bundle. By default tesseract.js tries to resolve paths relative to
 * the page origin, which fails on Vercel because those files don't exist
 * in the deployment.
 *
 * By pointing workerPath, corePath, and langPath to jsDelivr CDN, the browser
 * downloads the WASM engine and language data directly — works everywhere.
 */
export async function scanReceiptClient(
  file: File,
  timeoutMs = 15000
): Promise<ParsedReceipt> {
  let worker: any = null;

  const runOcr = async (): Promise<ParsedReceipt> => {
    // Dynamic import to avoid SSR issues
    const { createWorker } = await import("tesseract.js");

    console.log("[OCR] Creating tesseract.js worker with CDN paths...");

    worker = await createWorker("eng", 1, {
      workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/worker.min.js",
      corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0",
      langPath: "https://tessdata.projectnaptha.com/4.0.0",
      gzip: true,
    });

    console.log("[OCR] Worker created, preparing image and starting recognition...");
    const prepared = await preprocessReceiptImage(file);
    const ret = await worker.recognize(prepared);
    const rawText = ret.data?.text || "";
    console.log("[OCR] Recognition complete, text length:", rawText.length);

    if (!rawText.trim()) {
      return {
        success: false,
        amount: null,
        referenceNumber: null,
        date: null,
        customerName: null,
        rawText: "",
        error: "OCR returned empty text. The image may be too blurry or not a receipt.",
      };
    }

    const parsed = parseReceiptText(rawText);
    return parsed;
  };

  const timeoutPromise = new Promise<ParsedReceipt>((_, reject) => {
    setTimeout(() => {
      reject(new Error("OCR scan timed out after " + (timeoutMs / 1000) + "s. Please fill in details manually."));
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([runOcr(), timeoutPromise]);
    return result;
  } catch (err: any) {
    console.error("[OCR] Client error:", err?.message || err);
    return {
      success: false,
      amount: null,
      referenceNumber: null,
      date: null,
      customerName: null,
      error: err?.message || "OCR failed. Please fill in details manually.",
    };
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch (e) {
        // ignore
      }
    }
  }
}

/**
 * Universal scan function — browser-only OCR.
 *
 * On Vercel, server-side Tesseract.js does NOT work (WASM binaries aren't
 * bundled into serverless functions, and the 10s timeout is too tight).
 * So this function uses ONLY client-side browser OCR.
 *
 * Never throws; always returns a safe ParsedReceipt so the UI NEVER hangs.
 */
export async function scanReceiptSafe(file: File): Promise<ParsedReceipt> {
  if (typeof window !== "undefined") {
    try {
      const clientResult = await scanReceiptClient(file, 15000);
      if (clientResult.success) {
        return clientResult;
      }
      // If OCR ran but didn't extract fields, still return the result
      // so the user sees a helpful message
      return clientResult;
    } catch (clientErr: any) {
      console.warn("[OCR Safe] Client OCR failed:", clientErr?.message || clientErr);
    }
  }

  // Final safe fallback
  return {
    success: false,
    amount: null,
    referenceNumber: null,
    date: null,
    customerName: null,
    error: "Could not auto-read receipt. Please fill in details manually.",
  };
}
