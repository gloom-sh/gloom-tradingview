import { httpFetch } from "gloomberb/utils";

export interface WatchlistSource {
  name: string;
  entries: string[];
  url?: string;
}

const MAX_PAGE = 3 * 1024 * 1024;
const MAX_INPUT = 256 * 1024;
const MAX_ENTRIES = 2000;
const BAD_LINK = "Use a public link like https://www.tradingview.com/watchlists/123456/ or paste the text export.";
const UNAVAILABLE = "No shared watchlist found. Check that sharing is on or paste the text export.";

export function cleanLabel(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, 120);
}

// Keep only the numeric ID. Never forward tracking, credentials, a caller's host or a redirect.
export function watchlistId(value: string): string | null {
  return /^(?:https:\/\/(?:(?:www|[a-z]{2})\.)?tradingview\.com\/watchlists\/)?([1-9]\d{0,15})\/?(?:[?#]\S*)?$/i.exec(value.trim())?.[1] ?? null;
}

function checked(name: string, entries: unknown, url?: string): WatchlistSource {
  if (!Array.isArray(entries) || !entries.every(item => typeof item === "string" && item.length <= 512)) {
    throw new Error("Unreadable watchlist. Try a fresh text export.");
  }
  const rows = entries.map(item => item.trim()).filter(Boolean);
  if (rows.length > MAX_ENTRIES) throw new Error("Split the list into at most 2,000 entries per import.");
  if (!rows.some(row => !row.startsWith("###"))) throw new Error("This watchlist contains no symbols.");
  return { name: cleanLabel(name) || "TradingView", entries: rows, url };
}

export function parsePage(html: string, id: string): WatchlistSource {
  const scripts = /<script\b[^>]*\btype\s*=\s*["']application\/prs\.init-data\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const [, body] of html.matchAll(scripts)) {
    if (!body?.includes('"sharedWatchlist"')) continue;
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      continue;
    }
    const list = data?.sharedWatchlist?.list;
    if (!list || String(list.id) !== id || typeof list.name !== "string") continue;
    return checked(list.name, list.symbols, `https://www.tradingview.com/watchlists/${id}/`);
  }
  throw new Error(UNAVAILABLE);
}

async function readPage(response: Response): Promise<string> {
  if (!response.ok || !response.body) {
    if (response.status === 403) throw new Error("TradingView blocked this request. Export the watchlist as text and paste the file contents here.");
    if (response.status === 429) throw new Error("TradingView is busy. Try again later or paste the export.");
    throw new Error(UNAVAILABLE);
  }
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let size = 0;
  let page = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return page + decoder.decode();
    size += value.byteLength;
    if (size > MAX_PAGE) {
      await reader.cancel();
      throw new Error("This page is too large. Paste the text export instead.");
    }
    page += decoder.decode(value, { stream: true });
  }
}

export async function readSource(input: string, signal: AbortSignal, fetchPage = httpFetch): Promise<WatchlistSource> {
  const text = input.trim();
  if (!text || text.length > MAX_INPUT) throw new Error(BAD_LINK);
  const id = watchlistId(text);
  if (!id) {
    if (text.includes("://") || !text.includes(":")) throw new Error(BAD_LINK);
    return checked("TradingView", text.split(/[,\r\n]+/));
  }
  let response;
  try {
    response = await fetchPage(`https://www.tradingview.com/watchlists/${id}/`, {
      credentials: "omit", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    });
  } catch {
    signal.throwIfAborted();
    throw new Error("Could not reach TradingView. Try again or paste the text export.");
  }
  return parsePage(await readPage(response), id);
}
