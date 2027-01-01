import { expect, test } from "bun:test";
import { parsePage, readSource, watchlistId } from "./source";

const signal = new AbortController().signal;
const page = (id: number, symbols: unknown) => `<script type="application/prs.init-data+json">
  {"mainMenu":{"symbols":["NASDAQ:UNRELATED"]}}</script>
  <script type="application/prs.init-data+json">${JSON.stringify({
    sharedWatchlist: { list: { id, name: "  Growth & income  ", symbols } },
  })}</script>`;

test("reads only the requested shared list, even when the page includes other symbols", async () => {
  const result = await readSource("https://de.tradingview.com/watchlists/123/?utm_source=foo#bar", signal, async (url, init) => {
    expect(url).toBe("https://www.tradingview.com/watchlists/123/");
    expect(init?.credentials).toBe("omit");
    expect(init?.redirect).toBe("error");
    return new Response(page(123, ["###US, banks", "NYSE:JPM"]));
  });
  expect(result.name).toBe("Growth & income");
  expect(result.entries).toEqual(["###US, banks", "NYSE:JPM"]);
  expect(result.url).toBe("https://www.tradingview.com/watchlists/123/");
});

test("refuses private, mismatched, malformed, empty and oversized lists", () => {
  for (const html of ["<html>Log in</html>", page(42, ["NASDAQ:AAPL"]), page(1, ["###Empty"]),
    page(1, [null]), page(1, Array(2001).fill("NASDAQ:AAPL"))]) {
    expect(() => parsePage(html, "1")).toThrow();
  }
});

test("looks up only numeric IDs on the canonical origin", async () => {
  expect(watchlistId("123")).toBe("123");
  for (const url of ["https://tradingview.com.evil.org/watchlists/123", "https://www.tradingview.com@evil.org/watchlists/123",
    "http://localhost/123", "https://www.tradingview.com/chart/123/", "https://tradingview.com/watchlists/123/../2/"]) {
    expect(watchlistId(url)).toBeNull();
    await expect(readSource(url, signal)).rejects.toThrow("public link");
  }
  await expect(readSource("123", signal, async () => new Response(null, { status: 429 }))).rejects.toThrow("busy");
});

test("offers the export when TradingView refuses a shared link", async () => {
  const blocked = async () => new Response("Access denied", { status: 403 });
  await expect(readSource("123", signal, blocked)).rejects.toThrow("Export the watchlist as text");
  await expect(readSource("123", signal, async () => new Response(null, { status: 404 }))).rejects.toThrow("sharing is on");
});

test("parses local exports with BOM, CRLF and trailing separators without calling TradingView", async () => {
  const result = await readSource("\uFEFF###Europe, LSE:VOD,\r\n###Asia,HKEX:700,", signal,
    async () => { throw new Error("unexpected fetch"); });
  expect(result.entries).toEqual(["###Europe", "LSE:VOD", "###Asia", "HKEX:700"]);
  expect(result.url).toBeUndefined();
});
