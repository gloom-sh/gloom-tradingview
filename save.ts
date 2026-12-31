import type { GloomPluginContext } from "gloomberb/types/plugin";
import type { Watchlist, TickerRecord } from "gloomberb/types/ticker";
import type { AppAction } from "gloomberb/react";
import { upsertTickerFromSearchResult } from "gloomberb/tickers";
import { canonicalTickerKey } from "gloomberb/utils";
import type { Row } from "./listings";
import { cleanLabel } from "./source";

type Host = Pick<GloomPluginContext, "getConfig" | "getTicker" | "configState" | "tickerRepository" | "emit">;

export function newName(suggestion: string, existing: Watchlist[]) {
  const names = new Set(existing.map(list => list.name.trim().toLowerCase()));
  const base = cleanLabel(suggestion).slice(0, 100) || "TradingView";
  let name = base;
  for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = `${base} (${suffix})`;
  return name;
}

function grouped(saved: Map<string, string>) {
  const sections = new Map<string, string[]>();
  for (const [key, section] of saved) {
    if (!section) continue;
    const members = sections.get(section) ?? [];
    members.push(key);
    sections.set(section, members);
  }
  return {
    order: [...saved.keys()],
    groups: [...sections].map(([name, symbols]) => ({ name, symbols })),
  };
}

function sameListing(ticker: TickerRecord, match: NonNullable<Row["match"]>) {
  const { ticker: symbol, exchange } = ticker.metadata;
  return canonicalTickerKey(symbol, exchange) === canonicalTickerKey(match.symbol, match.exchange);
}

export async function saveWatchlist(host: Host, dispatch: (action: AppAction) => void, title: string, rows: Row[]) {
  const name = cleanLabel(title);
  const { watchlists } = host.getConfig();
  if (!name || name !== title.trim() || newName(name, watchlists) !== name) {
    throw new Error("Choose a unique watchlist name with up to 100 characters.");
  }
  if (!rows.some(row => row.match)) throw new Error("No listings to import.");
  const id = "tv-" + crypto.randomUUID();
  const saved = new Map<string, string>();
  const failed = new Set<Row>();
  const update = async (lists: Watchlist[]) => {
    dispatch({ type: "SET_CONFIG", config: { ...host.getConfig(), watchlists: lists } });
    if (!host.getConfig().watchlists.some(list => list.id === id)) throw new Error("Could not create the watchlist.");
    // The host saves the current config with the plugin's last import. Do this before
    // writing any membership so a partial import can always be found in Watchlists.
    await host.configState.set("lastImport", { id, count: saved.size });
  };
  await update([...watchlists, { id, name }]);
  for (const row of rows) {
    if (!row.match) continue;
    const list = host.getConfig().watchlists.find(list => list.id === id);
    if (!list || list.teamId) throw new Error("The destination watchlist changed. Import stopped.");
    try {
      const { ticker, created } = await upsertTickerFromSearchResult(host.tickerRepository, row.match);
      const key = ticker.metadata.ticker;
      const current = host.getTicker(key) ?? ticker;
      if (!sameListing(current, row.match) || !sameListing(ticker, row.match)) {
        failed.add(row);
        continue;
      }
      const metadata = current.metadata;
      const next = { metadata: { ...metadata, watchlists: [...new Set([...metadata.watchlists, id])] } };
      await host.tickerRepository.saveTicker(next);
      dispatch({ type: "UPDATE_TICKER", ticker: next });
      if (created) host.emit("ticker:added", { symbol: key, ticker: next });
      saved.set(key, row.section);
    } catch {
      failed.add(row);
    }
  }
  const latest = host.getConfig().watchlists;
  if (!latest.some(list => list.id === id && !list.teamId)) throw new Error("The destination watchlist changed.");
  const nextLists = saved.size
    ? latest.map(list => list.id === id ? { ...list, ...grouped(saved) } : list)
    : latest.filter(list => list.id !== id);
  if (saved.size) await update(nextLists);
  else {
    dispatch({ type: "SET_CONFIG", config: { ...host.getConfig(), watchlists: nextLists } });
    await host.configState.delete("lastImport");
    throw new Error("No listings were saved. Check for listing conflicts or a storage error.");
  }
  return { id, name, count: saved.size, failed };
}
