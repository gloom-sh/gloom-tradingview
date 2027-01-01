import type { CommandBarResultDef, GloomPlugin, GloomPluginContext, HeadlessPaneDefinition } from "gloomberb/types/plugin";
import { preview } from "./listings";
import { WatchlistPane } from "./pane";
import { watchlistId } from "./source";

let host: GloomPluginContext | undefined;

function linkResult(query: string): CommandBarResultDef[] {
  const id = watchlistId(query);
  if (!host || !id || !query.trim().toLowerCase().startsWith("https://")) return [];
  return [{
    id: "tradingview-" + id,
    label: "Preview TradingView watchlist",
    detail: "Check listings and sections before importing.",
    execute: () => host?.createPaneFromTemplate("tradingview-pane", { arg: id, forceNewPane: true }),
  }];
}

const report: HeadlessPaneDefinition<"rows"> = {
  shape: "rows", options: [],
  argument: { kind: "free-text", placeholder: "watchlist URL or ID", description: "A public TradingView watchlist URL or ID." },
  describe: () => "TradingView watchlist preview",
  async load(args, context) {
    const id = watchlistId(args.rawArgument ?? "");
    if (!id) throw new Error("Supply a public TradingView watchlist URL or ID.");
    const list = await preview(id, context.marketData, context.signal);
    return {
      title: list.name,
      freshness: { source: "TradingView", status: "not-a-feed", basis: "Shared watchlist" },
      metadata: { name: list.name, url: list.url, ready: list.rows.filter(row => row.match).length },
      columns: [
        { key: "section", header: "Section" }, { key: "source", header: "TradingView" },
        { key: "listing", header: "Gloom" }, { key: "name", header: "Name" }, { key: "status", header: "Import" },
      ],
      rows: list.rows.map(({ section, source, listing, match, status, chart }) => ({ section, source, listing, name: match?.name, status, chart })),
    };
  },
};

const plugin: GloomPlugin = {
  id: "tradingview",
  name: "TradingView Watchlists",
  version: "1.0.1",
  description: "Import shared TradingView watchlists and text exports.",
  homepage: "https://github.com/gloom-sh/gloom-tradingview",
  toggleable: true,
  targets: ["cli", "tui", "desktop", "web"],
  hosts: ["www.tradingview.com"],
  setup(ctx) {
    host = ctx;
    ctx.registerCommandBarSearchProvider({
      id: "tradingview-link", category: "Watchlists", minQueryLength: 28,
      match: linkResult, provide: async () => [],
    });
  },
  dispose() { host = undefined; },
  panes: [{
    id: "tradingview",
    name: "TradingView Watchlists",
    icon: "W",
    component: props => <WatchlistPane {...props} host={host} />,
    defaultPosition: "right",
    defaultMode: "floating",
    defaultFloatingSize: { width: 96, height: 26 },
    personalData: "personal",
    portableShare: { private: { params: true, state: true } },
    tableExport: true,
  }],
  paneTemplates: [{
    id: "tradingview-pane",
    paneId: "tradingview",
    label: "TradingView Watchlists",
    description: "Preview a public TradingView link or paste an export, then save a new watchlist.",
    keywords: ["watchlist", "import", "TradingView", "TVW", "shared list"],
    shortcut: { prefix: "TVW", argKind: "text", argOptional: true, openWithoutArg: true,
      argPlaceholder: "public watchlist URL or ID", argOnlySelects: true },
    headless: report,
    createInstance: (_, options) => {
      const arg = options?.arg?.trim();
      return { placement: "floating", params: arg ? { watchlistId: watchlistId(arg) ?? "invalid" } : undefined };
    },
  }],
};

export default plugin;
