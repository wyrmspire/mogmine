# MogCraft tunnel — iterate on real visual software (2026-12-13)

Chris: "thats why we need the tunnel because were building this advanced visual
software and then were not really learning... if were building something and
we iterate on it". The Scenario Lab space duplicated chart rendering; that
stops. One canonical visual kernel, iterated where it lives.

## Inventory (verified 2026-12-13)
- MogMine lib/chart-svg: pure deterministic SVG renderer (document validator,
  render/layers/geometry/theme/indicators), Chris grammar, levels/shelves/
  positions/annotations, VWAP+EMA, volume, price/time axes, telemetry/manifest,
  resvg rasterize. Behind authenticated POST /api/v1/charts/render (agent token,
  read scope; bars from archived loader, never caller-supplied OHLC).
- components/TradeChart.tsx (lightweight-charts) = interactive journal chart.
- ShowMob (Vite/React): artifact language, widgets, revisions, feedback;
  public JSON publishing UNSUITABLE for private trading artifacts.
- Scenario Lab space: duplicate renderer, thin-slice only, retire as kernel.

## Options
1. Shared package: extract pure chart-svg subset (document/render/layers/
   geometry/theme/indicators + chart-paint/format/volume/session-indicators)
   consumed by Mine, ShowMob/MogCraft, spaces. Cleanest long-term; extraction
   work + versioning discipline.
2. Embedded authenticated workspace (CHOSEN for iteration): Scenario Lab
   route inside MogMine Next app behind existing Supabase auth; dev server on
   VM agentforge2027 bound to Tailscale only (100.74.113.103), Chris reaches
   it over tailnet; production ships via Vercel when ready. No new public
   surface, real code path, hot iteration.
3. Public tunnel (ngrok/Cloudflare) to VM dev server: REJECTED. Exposes
   journal-adjacent app + dev server publicly; auth mistakes become breaches.
   Tailscale is the tunnel, and it is private by construction.

## Prototype proof (2026-12-13)
scripts/scenario-chart-proto.mts feeds picker specimen p01a scenario candles +
entry/stop/target + ONH/PDH levels into parseChartDocument/renderChartSvg
in-process: 23,256-byte SVG, eyeballed PNG via resvg — candles, position box,
levels, VWAP, EMA200, volume pane, price/time axes all MogMine-rendered.
Gaps to add IN chart-svg (not duplicate): forming-bar hollow style, level
known-at origin, weekly VWAP layer, drag handles (interactive layer over SVG).

## Rules
Private auth always; no public JSON for scenarios/responses; exposed-tail
refused; answer-before-reveal server-enforced; space stays read-only legacy
once Mine route lands.
