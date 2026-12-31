import { test, expect } from "bun:test";
import type { InstrumentSearchResult } from "gloomberb/types/instrument";
import { resolveList } from "./listings";

const signal = new AbortController().signal;
function hit(symbol: string, exchange: string, type = "Common Stock"): InstrumentSearchResult {
  return { symbol, exchange, name: symbol, type, providerId: "catalog" };
}

test("honours the venue, preserves sections and order, and resolves each query once", async () => {
  const entries = ["###Asia", "TSE:7203", "HKEX:700", "###US", "AMEX:SPY", "NASDAQ:AAPL", "###HK", "HKEX:0700"];
  let queries: string[] = [];
  const { rows } = await resolveList({ name: "Ideas", entries }, {
    search: async () => { throw new Error("Unexpected individual search"); },
    searchBatch: async keys => {
      queries = keys;
      return new Map([
        ["7203:JPX", [hit("7203", "TSX"), hit("7203", "JPX")]],
        ["0700:HKEX", [hit("0700", "XHKG")]],
        ["SPY:AMEX", [hit("SPY", "ARCA", "ETF")]],
        ["AAPL:NASDAQ", [hit("AAPL", "BMV"), hit("AAPL", "NASDAQ")]],
      ]);
    },
  }, signal);
  expect(queries).toEqual(["7203:JPX", "0700:HKEX", "SPY:AMEX", "AAPL:NASDAQ"]);
  expect(rows.map(row => row.listing)).toEqual(["7203:JPX", "0700:HKEX", "SPY:ARCA", "AAPL:NASDAQ", "0700:HKEX"]);
  expect(rows.map(row => row.section)).toEqual(["Asia", "Asia", "US", "US", "HK"]);
  expect(rows[4]?.match).toBeUndefined();
  expect(rows[4]?.status).toBe("Duplicate");
  expect(rows[1]?.chart).toBe("https://www.tradingview.com/chart/?symbol=HKEX%3A700");
});

test("does not guess on a venue mismatch, ambiguous result, derivative, or search failure", async () => {
  const entries = ["NASDAQ:B", "AMEX:C", "NASDAQ:D", "NASDAQ:FAIL", "CME_MINI:ES1!", "BINANCE:BTCUSDT.P",
    "NASDAQ:ABC+NYSE:A", "CAPITALCOM:TSLA", "NASDAQ:BAD", "NASDAQ:CHANGED"];
  const { rows } = await resolveList({ name: "", entries }, { search: async query => {
    if (query === "B:NASDAQ") return [hit("B", "BSE"), hit("BB", "NASDAQ")];
    if (query === "C:AMEX") return [hit("C", "ARCA"), hit("C", "AMEX")];
    if (query === "D:NASDAQ") return [hit("D", "NASDAQ", "PERPETUAL")];
    if (query === "BAD:NASDAQ") return [hit("BAD:XNYS", "NASDAQ")];
    if (query === "CHANGED:NASDAQ") return [{ ...hit("CHANGED", "NASDAQ"), primaryExchange: "NYSE" }];
    throw new Error("Offline");
  } }, signal);
  expect(rows.map(row => row.status)).toEqual(["No exact match", "Ambiguous", "No exact match", "Lookup failed",
    "Unsupported", "Unsupported", "Unsupported", "Unsupported", "No exact match", "No exact match"]);
  expect(rows.some(row => row.match)).toBe(false);
  expect(rows[6]?.chart).toBeUndefined();
});

test("marks aggregate and reference series and keeps spot quote currencies distinct", async () => {
  const entries = ["SP:SPX", "FX:USDJPY", "BITSTAMP:BTCUSD", "BINANCE:BTCUSDT"];
  const { rows } = await resolveList({ name: "", entries }, { search: async query => {
    if (query === "^GSPC") return [hit("^GSPC", "SNP", "Index")];
    if (query === "JPY=X") return [hit("USDJPY=X", "CCY", "Currency")];
    return [hit("BTC-USD", "CCC", "Crypto")];
  } }, signal);
  expect(rows.map(row => row.status)).toEqual(["Ready", "FX reference pair", "Aggregate spot pair", "No exact match"]);
});

test("aborting a large list stops the next batch", async () => {
  const controller = new AbortController();
  let calls = 0;
  await expect(resolveList({ name: "", entries: Array.from({ length: 90 }, (_, i) => "NYSE:A" + i) }, {
    search: async () => [],
    searchBatch: async () => { calls++; controller.abort(); return new Map(); },
  }, controller.signal)).rejects.toThrow();
  expect(calls).toBe(1);
});
