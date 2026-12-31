import type { DataProvider } from "gloomberb/types/data-provider";
import type { InstrumentSearchResult } from "gloomberb/types/instrument";
import { canonicalExchange, canonicalTickerKey, displayTickerKey, isKnownExchangeCode, parsePublicTickerKey } from "gloomberb/utils";
import { cleanLabel, readSource, type WatchlistSource } from "./source";

const indices = new Map(Object.entries({
  "SP:SPX": "^GSPC", "TVC:SPX": "^GSPC", "SPX:SPX": "^GSPC",
  "NASDAQ:NDX": "^NDX", "TVC:NDX": "^NDX", "TVC:DJI": "^DJI", "DJ:DJI": "^DJI",
  "CBOE:VIX": "^VIX", "TVC:VIX": "^VIX", "TVC:DXY": "DX-Y.NYB",
  "NASDAQ:IXIC": "^IXIC", "TVC:IXIC": "^IXIC", "TVC:RUT": "^RUT",
  "HSI:HSI": "^HSI", "TVC:NI225": "^N225", "TVC:UKX": "^FTSE",
}));

// These are TradingView's namespaces. TSE means Tokyo here, Toronto in Gloom.
const venues = new Map(Object.entries({
  TSE: "JPX", XETR: "XETRA", BMFBOVESPA: "B3", MIL: "BIT", SWB: "STU",
}));
const digital = new Set(["BINANCE", "BITSTAMP", "COINBASE", "KRAKEN", "BITFINEX", "BYBIT", "OKX", "CRYPTO"]);
const forex = new Set(["FX", "FX_IDC", "OANDA", "FOREXCOM", "FXCM"]);
const qualified = /^([A-Z][A-Z0-9_]{0,23}):([A-Z0-9][A-Z0-9._&!-]{0,39})$/;

interface Target {
  symbol: string;
  venues: string[];
  query: string;
  note?: string;
}

function targetOf(source: string): Target | undefined {
  const parts = qualified.exec(source);
  if (!parts) return;
  const venue = parts[1]!;
  const ticker = parts[2]!;
  const index = indices.get(source);
  if (index) return { symbol: index, venues: [], query: index };
  if (digital.has(venue)) {
    const pair = /^([A-Z0-9]{2,12})(USDT|USDC|USD|EUR|GBP|JPY|BTC|ETH)$/.exec(ticker);
    if (!pair) return;
    const symbol = `${pair[1]}-${pair[2]}`;
    return { symbol, venues: ["CCC"], query: symbol, note: "Aggregate spot pair" };
  }
  if (forex.has(venue)) {
    if (!/^[A-Z]{6}$/.test(ticker) || /^(XAU|XAG|XPT|XPD)/.test(ticker)) return;
    const symbol = ticker + "=X";
    return { symbol, venues: ["CCY"], query: ticker.startsWith("USD") ? symbol.slice(3) : symbol, note: "FX reference pair" };
  }
  if (venue === "EURONEXT") {
    return { symbol: ticker, venues: ["EPA", "AMS", "EBR", "ELI"], query: ticker + ":EURONEXT" };
  }
  const exchange = venues.get(venue) ?? venue;
  if (!isKnownExchangeCode(exchange) || ticker.includes("!")) return;
  const symbol = venue === "HKEX" && /^\d+$/.test(ticker) ? ticker.padStart(4, "0") : ticker;
  // TradingView lists NYSE Arca ETFs under AMEX too. Only an unambiguous result can pass.
  const allowed = venue === "AMEX" ? ["AMEX", "ARCA"] : [canonicalExchange(exchange)];
  return { symbol, venues: allowed, query: `${symbol}:${exchange}` };
}

export interface Row {
  source: string;
  section: string;
  chart?: string;
  match?: InstrumentSearchResult;
  listing: string;
  status: string;
}

export interface Preview {
  name: string;
  url?: string;
  rows: Row[];
}

type Search = Pick<DataProvider, "searchBatch" | "search">;

async function lookup(queries: string[], provider: Search, signal: AbortSignal) {
  const found = new Map<string, InstrumentSearchResult[]>();
  for (let i = 0; i < queries.length; i += 40) {
    signal.throwIfAborted();
    const chunk = queries.slice(i, i + 40);
    if (provider.searchBatch) {
      let batch;
      try {
        batch = await provider.searchBatch(chunk, { limit: 12, signal });
      } catch {
        signal.throwIfAborted();
        // Don't multiply a failed batch into dozens of requests.
        continue;
      }
      if (batch) {
        for (const [query, hits] of batch) found.set(query, hits);
        continue;
      }
    }
    for (let j = 0; j < chunk.length; j += 4) {
      signal.throwIfAborted();
      await Promise.all(chunk.slice(j, j + 4).map(async query => {
        try {
          found.set(query, await provider.search(query, { limit: 12, preferBroker: false }));
        } catch {
          // A missing answer is distinct from a successful search with no match.
        }
      }));
    }
  }
  signal.throwIfAborted();
  return found;
}

function matchListing(target: Target, answers: InstrumentSearchResult[]) {
  const candidates = new Map<string, InstrumentSearchResult>();
  for (const hit of answers) {
    const { symbol, exchange } = parsePublicTickerKey(canonicalTickerKey(hit.symbol, hit.primaryExchange || hit.exchange));
    if (!exchange || symbol !== target.symbol) continue;
    if (target.venues.length ? !target.venues.includes(exchange) : !/index/i.test(hit.type)) continue;
    if (hit.brokerContract || /perpetual|option|future/i.test(hit.type)) continue;
    if (canonicalExchange(hit.exchange) !== exchange || (hit.primaryExchange && canonicalExchange(hit.primaryExchange) !== exchange)) continue;
    candidates.set(canonicalTickerKey(symbol, exchange), { ...hit, symbol, exchange });
  }
  return candidates;
}

export async function resolveList(list: WatchlistSource, provider: Search, signal: AbortSignal): Promise<Preview> {
  let section = "";
  const items = list.entries.flatMap(entry => {
    if (entry.startsWith("###")) {
      section = cleanLabel(entry.slice(3));
      return [];
    }
    const source = cleanLabel(entry).toUpperCase();
    const valid = entry.length <= 120 && qualified.test(entry.toUpperCase());
    const chart = valid ? "https://www.tradingview.com/chart/?symbol=" + encodeURIComponent(source) : undefined;
    return [{ source, section, chart, target: valid ? targetOf(source) : undefined }];
  });
  const queries = [...new Set(items.flatMap(item => item.target ? [item.target.query] : []))];
  const found = await lookup(queries, provider, signal);
  const seen = new Set<string>();
  const rows = items.map(({ target, ...row }): Row => {
    const skip = (status: string): Row => ({ ...row, listing: "", status });
    if (!target) return skip("Unsupported");
    const hits = found.get(target.query);
    if (!hits) return skip("Lookup failed");
    const candidates = matchListing(target, hits);
    if (candidates.size > 1) return skip("Ambiguous");
    const [match] = candidates.values();
    if (!match) return skip("No exact match");
    const key = canonicalTickerKey(match.symbol, match.exchange);
    const listing = displayTickerKey(key);
    if (seen.has(key)) return { ...row, listing, status: "Duplicate" };
    seen.add(key);
    return { ...row, match, listing, status: target.note ?? "Ready" };
  });
  return { name: list.name, url: list.url, rows };
}

export async function preview(input: string, provider: Search, signal: AbortSignal) {
  const list = await readSource(input, signal);
  return resolveList(list, provider, signal);
}
