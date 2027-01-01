import { useEffect, useRef, useState } from "react";
import { Box, Text, useRendererHost } from "gloomberb/ui";
import { Button, DataTableView, listingCell, PaneStatusBody, TextPromptDialog, usePaneRefreshKey, usePaneStatusFooter,
  type DataTableColumn, type PaneHint } from "gloomberb/components";
import { useDialog } from "gloomberb/dialog";
import { useAppDispatch, useAssetData, usePaneInstance, usePluginAppActions, useShortcut, useThemeColors } from "gloomberb/react";
import type { GloomPluginContext, PaneProps } from "gloomberb/types/plugin";
import { getCurrentPluginTarget, isPlainKey, MISSING_VALUE, truncateWithEllipsis } from "gloomberb/utils";
import { preview, type Preview, type Row } from "./listings";
import { newName, saveWatchlist } from "./save";

const message = (error: unknown) => error instanceof Error ? error.message : "Could not load this watchlist.";

export function WatchlistPane({ focused, width, host }: PaneProps & { host?: GloomPluginContext }) {
  const colors = useThemeColors();
  const dialog = useDialog();
  const renderer = useRendererHost();
  const web = getCurrentPluginTarget() === "web";
  const dispatch = useAppDispatch();
  const market = useAssetData();
  const { createPaneFromTemplate, notify } = usePluginAppActions();
  const initial = usePaneInstance()?.params?.watchlistId ?? "";
  const [input, setInput] = useState(initial);
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<Preview>();
  const [error, setError] = useState<string | null>(null);
  const [selected, select] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof saveWatchlist>>>();
  const dialogOpen = useRef(false);
  const busy = useRef(false);
  const loading = !!input && !list && !error;
  const row = list?.rows[selected];
  const ready = list?.rows.filter(item => item.match).length ?? 0;
  const skipped = (list?.rows.length ?? 0) - ready;

  useEffect(() => { setInput(initial); }, [initial]);
  useEffect(() => {
    setList(undefined);
    setSaved(undefined);
    setError(null);
    select(0);
    if (!input) return;
    if (!market) { setError("Connect a Gloom market data source to check listings."); return; }
    const controller = new AbortController();
    preview(input, market, controller.signal).then(result => {
      if (!controller.signal.aborted) setList(result);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(message(reason));
    });
    return () => controller.abort();
  }, [input, revision, market]);

  const refresh = () => setRevision(value => value + 1);
  usePaneRefreshKey(refresh, { focused, enabled: !!input && !saving && !loading });
  const showError = (reason: unknown) => notify({ type: "error", body: message(reason), desktop: "never" });
  const prompt = async (save: boolean) => {
    if (busy.current || dialogOpen.current) return;
    dialogOpen.current = true;
    try {
      if (!save) {
        const text = await dialog.prompt<string>({
          content: props => <TextPromptDialog {...props} title="Preview a watchlist" multiline rows={4}
            body={[web ? "Paste the contents of a TradingView .txt export. TradingView may block shared links in the web app."
              : "Paste a public TradingView link or the contents of an exported .txt file."]}
            placeholder={web ? "NASDAQ:AAPL,NASDAQ:NVDA" : "https://www.tradingview.com/watchlists/…"} confirmLabel="Preview" />,
        });
        if (text?.trim()) { setInput(text.trim()); refresh(); }
        return;
      }
      if (!list || !ready || saved) return;
      if (!host) throw new Error("Restart Gloom to finish activating the plugin.");
      const name = await dialog.prompt<string>({
        content: props => <TextPromptDialog {...props} title="Create a watchlist" label="Name"
          initialValue={newName(list.name, host.getConfig().watchlists)}
          body={[`${ready} to import · ${skipped} skipped`, "This saves a separate copy with the matched listings."]}
          confirmLabel="Create" />,
      });
      if (!name) return;
      busy.current = true;
      setSaving(true);
      const result = await saveWatchlist(host, dispatch, name, list.rows);
      setSaved(result);
      if (!result.failed.size) openList(result.id);
    } finally {
      setSaving(false);
      busy.current = false;
      dialogOpen.current = false;
    }
  };
  const paste = () => { prompt(false).catch(showError); };
  const save = () => { prompt(true).catch(showError); };
  const openList = (watchlistId: string) => createPaneFromTemplate("new-watchlist-pane", { values: { watchlistId }, forceNewPane: true });
  const graph = (item: Row) => {
    if (item.match) createPaneFromTemplate("graph-price-pane", { arg: item.listing, symbols: [item.listing], forceNewPane: true });
  };
  const external = () => { if (row?.chart) renderer.openExternal(row.chart).catch(showError); };

  const hints: PaneHint[] = [
    { id: "paste", key: "p", label: "aste", onPress: paste },
    ...(saved ? [{ id: "open", key: "o", label: "pen list", onPress: () => openList(saved.id) }]
      : ready ? [{ id: "import", key: "i", label: "mport", onPress: save }] : []),
    ...(row?.match ? [{ id: "chart", key: "g", label: "raph", words: "Gloom chart", onPress: () => graph(row) }] : []),
    ...(row?.chart ? [{ id: "external", key: "t", label: "radingView", words: "TradingView chart", onPress: external }] : []),
  ];
  useShortcut(event => {
    if (event.defaultPrevented || event.targetEditable || dialogOpen.current) return;
    const hint = hints.find(action => isPlainKey(event, action.key));
    if (!hint) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    hint.onPress?.();
  }, { enabled: focused && !saving });
  usePaneStatusFooter({ registrationId: "tradingview", hints: saving ? [] : hints, loading,
    info: list ? [{ id: "source", parts: [{ text: list.url ? "TradingView" : "Text export" }] }] : [] });

  if (!list) return <PaneStatusBody loading={loading} loadingLabel="Checking listings…" error={error} empty
    errorTitle="Could not preview the list" emptyTitle="Bring over a watchlist"
    emptyMessage={web ? "Export your watchlist as text in TradingView, then paste the file contents here."
      : "Paste a public TradingView link or the text from an exported list."}
    actions={<Button variant="primary" label="Paste a list" shortcut="p" onPress={paste} />} />;

  const counts = saved ? `${saved.count} saved · ${list.rows.length - saved.count} skipped` : `${ready} ready · ${skipped} skipped`;
  const wide = width >= 92;
  const columns: DataTableColumn[] = [
    ...(list.rows.some(item => item.section) ? [{ id: "section", label: "Section", width: wide ? 18 : 12, flexGrow: wide ? 0 : 1, fitFloor: 8, align: "left" as const }] : []),
    { id: "source", label: "TradingView", width: wide ? 22 : 17, align: "left" },
    { id: "listing", label: "Gloom", width: 17, align: "left" },
    ...(wide ? [{ id: "name", label: "Name", width: 22, flexGrow: 1, align: "left" as const }] : []),
    { id: "status", label: "Import", width: 19, align: "left" },
  ];
  return <Box flexDirection="column" flexGrow={1} minHeight={0}>
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" paddingX={1} flexShrink={0}>
      <Text fg={colors.textBright}>{truncateWithEllipsis(saved?.name ?? list.name, Math.max(8, width - counts.length - 18))}</Text>
      <Text fg={colors.textDim}>{counts}</Text>
      {saved ? <Button label="Open list" onPress={() => openList(saved.id)} /> :
        <Button label="Import" variant="primary" disabled={!ready || saving} pending={saving} onPress={save} />}
    </Box>
    <DataTableView<Row> focused={focused && !saving} items={list.rows} columns={columns} sortable={false} sortColumnId="" sortDirection="asc" emptyStateTitle="No symbols."
      getItemKey={(_, index) => String(index)}
      selection={{ kind: "index", selectedIndex: selected, onChange: select }}
      onActivate={graph}
      renderCell={(item, column, _, state) => {
        if (column.id === "listing") return listingCell(item.listing, colors, state.selected);
        const failed = saved?.failed.has(item);
        const status = failed ? "Save failed" : saved && item.match ? "Saved" : item.status;
        const value = column.id === "status" ? status : column.id === "name" ? item.match?.name
          : item[column.id as "source" | "section" | "listing"];
        const color = state.selected ? colors.selectedText : column.id === "status" && (failed || !item.match) ? colors.warning
          : column.id === "section" ? colors.textDim : colors.text;
        return { text: value || MISSING_VALUE, color };
      }} />
  </Box>;
}
