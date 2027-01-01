# TradingView Watchlists for Gloom

Bring a shared TradingView list into [Gloom](https://gloom.sh) with its sections, order and exchange information. Review the matches, then save a new watchlist. You can also paste the text of a private export.

## Install

With Gloom 0.21.9 or later on desktop or in the terminal, run

```sh
gloom install gloom-sh/gloom-tradingview
```

The [web app](https://term.gloom.sh/) includes this plugin. Use a text export there. TradingView can block shared links requested from a web server.

## Import a list

1. In TradingView, turn on sharing for a watchlist and copy its link. For a private list, [export it as text](https://www.tradingview.com/support/solutions/43000487233-how-to-import-or-export-a-watchlist/) and copy the file contents.
2. In Gloom, choose **Import from TradingView** in a personal watchlist’s menu or press **Ctrl+P** and run **TVW**. Choose **Paste a list** (`p`) and paste the link or text. A shared link also works directly in the command bar after `TVW`.
3. Review the rows. **Import** (`i`) asks for a name and creates a new personal watchlist with the matched listings. Open it later with **PF** followed by its name.

Try this text without a TradingView account.

```text
###Technology,NASDAQ:AAPL,NASDAQ:NVDA,###Asia,HKEX:700,TSE:7203,###Funds,AMEX:SPY
```

Select a row and press **Enter** or **g** to open its Gloom chart. Press **t** to open the original symbol on TradingView. Press **r** to refresh the preview. Saved lists are independent snapshots. A later import creates another list.

## What comes across

- An equity or ETF needs a matching symbol and venue in your Gloom data source. For example, `HKEX:700` maps to `0700:HKEX` and `TSE:7203` to `7203:JPX`.
- The first occurrence of a listing keeps its place. Repeated section names are combined. Empty sections, duplicates, ambiguous results and unsupported symbols are skipped.
- Supported indices map to their Gloom equivalents. FX reference pairs and aggregate crypto spot pairs are labelled in the preview because prices can differ from the original venue.
- Broker CFDs, continuous futures and expressions may have no match. You can still open supported TradingView chart links from the preview.

## Preview from a shell

Run `gloom fn TVW <public-watchlist-id> --json` or use the full public link in quotes. The report includes skipped rows and leaves watchlists unchanged.

## Privacy

Gloom uses only the numeric ID to request a public watchlist from www.tradingview.com. In the web app, the request goes through Gloom’s proxy. Pasted exports are parsed locally. Gloom looks up symbols using your configured market data source. Opening an external chart sends that symbol to TradingView in your browser. Saved watchlists follow your usual Gloom sync settings.

The plugin uses no TradingView login or cookies. It imports list membership only. Prices and charts in Gloom use your Gloom providers. TradingView may change its shared page format. If a link stops working, paste the text export.

This independent Gloom plugin is unaffiliated with TradingView.

## Development

Run `bun install`, `bun run typecheck` and `bun test`. In a throwaway Gloom profile, run `gloom plugin link .` and `gloom plugin doctor tradingview`.

[MIT License](LICENSE)
