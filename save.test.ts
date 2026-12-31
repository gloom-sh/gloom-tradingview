import { expect, test } from "bun:test";
import { createDefaultConfig } from "gloomberb/types/config";
import type { AppAction } from "gloomberb/react";
import type { TickerRecord } from "gloomberb/types/ticker";
import { resolveList } from "./listings";
import { newName, saveWatchlist } from "./save";

function profile() {
  let config = createDefaultConfig("");
  const first = { id: "ideas", name: "Ideas" };
  config.watchlists = [first];
  const existing: TickerRecord = { metadata: {
    ticker: "AAPL", name: "Apple", exchange: "NASDAQ", currency: "USD",
    positions: [{ portfolio: "retirement", shares: 5, broker: "manual" }],
    portfolios: ["retirement"], watchlists: ["ideas"], tags: ["mine"], custom: { thesis: "Keep" },
  } };
  const stored = new Map([["AAPL", structuredClone(existing)]]);
  const values = new Map<string, unknown>();
  const host: Parameters<typeof saveWatchlist>[0] = {
    getConfig: () => config,
    getTicker: key => stored.get(key) ?? null,
    emit: () => {},
    configState: {
      get: <T>(key: string) => (values.get(key) as T) ?? null,
      set: async (key, value) => { values.set(key, value); },
      delete: async key => { values.delete(key); },
      keys: () => [...values.keys()],
    },
    tickerRepository: {
      loadAllTickers: async () => [...stored.values()],
      loadTicker: async key => stored.get(key) ?? null,
      createTicker: async metadata => { stored.set(metadata.ticker, { metadata }); return { metadata }; },
      saveTicker: async (ticker: TickerRecord) => {
        if (ticker.metadata.ticker === "FAIL") throw new Error("Storage error");
        stored.set(ticker.metadata.ticker, ticker);
      },
      deleteTicker: async () => { throw new Error("Unexpected deletion"); },
    },
  };
  function dispatch(action: AppAction) {
    if (action.type === "SET_CONFIG") config = action.config;
  }
  return { host, dispatch, first, existing, stored };
}

const listings = async (entries: string[]) => (await resolveList({ name: "Ideas", entries }, {
  search: async query => {
    const [symbol, exchange] = query.split(":");
    return [{ symbol: symbol!, name: symbol!, type: "Common Stock", exchange: exchange!, providerId: "catalog" }];
  },
}, new AbortController().signal)).rows;

test("saves only matched rows in source order, leaving the existing watchlist and holdings intact", async () => {
  const { host, dispatch, first, existing, stored } = profile();
  const rows = await listings(["NYSE:IBM", "###Ideas", "NASDAQ:AAPL", "###Asia", "HKEX:700", "NASDAQ:AAPL", "NYSE:FAIL"]);
  const name = newName("Ideas", host.getConfig().watchlists);
  expect(name).toBe("Ideas (2)");
  const result = await saveWatchlist(host, dispatch, name, rows);
  expect(result.count).toBe(3);
  expect([...result.failed].map(item => item.source)).toEqual(["NYSE:FAIL"]);
  expect(host.getConfig().watchlists).toEqual([first, {
    name, id: result.id, order: ["IBM", "AAPL", "0700"],
    groups: [{ name: "Ideas", symbols: ["AAPL"] }, { name: "Asia", symbols: ["0700"] }],
  }]);
  expect(stored.get("AAPL")?.metadata).toMatchObject({ ...existing.metadata, watchlists: ["ideas", result.id] });
});

test("refuses duplicate names and never leaves an empty watchlist after a failed import", async () => {
  const { host, dispatch, first } = profile();
  const rows = await listings(["NYSE:FAIL"]);
  await expect(saveWatchlist(host, dispatch, "ideas", rows)).rejects.toThrow("unique");
  await expect(saveWatchlist(host, dispatch, "Broken", rows)).rejects.toThrow("No listings");
  expect(host.getConfig().watchlists).toEqual([first]);
});
