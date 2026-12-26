// Live-chart session marks check (board row `session-marks-everywhere`): renders SessionMarksPrimitive —
// the primitive TradeChart attaches — in headless Chrome on the real lightweight-charts at phone width
// (390 px), and asserts the open / noon / close lines and words land where the shared sessionMarkTimes
// puts them. Run: node scripts/check-session-marks.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { sessionMarkTimes } from "../lib/chart-svg/session-marks.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const transpile = (source) => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

const geometry = transpile(read("../lib/chart-svg/geometry.ts"));
const session = transpile(read("../lib/session.ts"));
const sessionMarks = transpile(read("../lib/chart-svg/session-marks.ts"));
const marksPainter = transpile(read("../components/SessionMarksPrimitive.ts"));
const lightweightCharts = fileURLToPath(new URL(
  "../node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js", import.meta.url,
));

const M5 = 300_000;
const FROM = Date.parse("2026-12-16T14:00:00Z"); // 08:00 CT, December
const bars = Array.from({ length: 90 }, (_, i) => ({
  time: FROM + i * M5, open: 7000 + i / 4, high: 7002 + i / 4, low: 6999 + i / 4, close: 7001 + i / 4, volume: 100 + i,
}));
const marks = sessionMarkTimes("MES", bars, M5);
assert.deepEqual(marks.map((m) => m.word), ["open", "noon", "close"]);

const folder = mkdtempSync(join(tmpdir(), "mogmine-session-marks-"));
try {
  const html = join(folder, "session-marks.html");
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><pre id="result"></pre><div id="chart"></div>
    <script src="${pathToFileURL(lightweightCharts)}"></script>
    <script>
      // Modules the painter's value imports need (its chart-svg import is type-only and transpiles away).
      // Assigned in dependency order: session-marks requires session and geometry while it loads.
      const modules = {};
      const require = (path) => modules[path];
      modules["../session.ts"] = (() => { const exports = {}; ${session}; return exports; })();
      modules["./geometry.ts"] = (() => { const exports = {}; ${geometry}; return exports; })();
      modules["../lib/chart-svg/session-marks.ts"] = (() => { const exports = {}; ${sessionMarks}; return exports; })();
      const exports = {}; ${marksPainter}</script>
    <script>
    const result = document.querySelector("#result");
    try {
      const bars = ${JSON.stringify(bars)};
      const marks = ${JSON.stringify(marks)};
      const chart = LightweightCharts.createChart(document.querySelector("#chart"), {
        width: 390, height: 400,
        layout: { background: { color: "#07080c" }, textColor: "#f4f5f7", attributionLogo: false },
        grid: { vertLines: { visible: false }, horzLines: { visible: false } },
        timeScale: { timeVisible: true },
      });
      const series = chart.addSeries(LightweightCharts.CandlestickSeries, {
        priceLineVisible: false, lastValueVisible: false,
      });
      series.setData(bars.map((b) => ({ time: b.time / 1000, open: b.open, high: b.high, low: b.low, close: b.close })));
      const primitive = new exports.SessionMarksPrimitive();
      series.attachPrimitive(primitive);
      chart.timeScale().setVisibleLogicalRange({ from: 0, to: 90 });
      const theme = { textMuted: "#8e95a9" };
      primitive.update(marks, theme, bars.map((b) => b.time));

      // Capture what the primitive actually strokes and writes.
      const proto = CanvasRenderingContext2D.prototype;
      const strokes = [];
      const texts = [];
      let currentPath = [];
      for (const m of ["beginPath", "moveTo", "lineTo"]) {
        const orig = proto[m];
        proto[m] = function (...args) {
          if (m === "beginPath") currentPath = [];
          else currentPath.push({ method: m, args });
          return orig.apply(this, args);
        };
      }
      const originalStroke = proto.stroke;
      proto.stroke = function (...args) {
        strokes.push({ path: currentPath, strokeStyle: this.strokeStyle, alpha: this.globalAlpha });
        return originalStroke.apply(this, args);
      };
      const originalFillText = proto.fillText;
      proto.fillText = function (text, ...args) {
        texts.push({ text, x: args[0], y: args[1] });
        return originalFillText.call(this, text, ...args);
      };
      chart.takeScreenshot(true);
      const scale = chart.timeScale();
      const spacing = scale.options().barSpacing;
      const expected = marks.map((m) => {
        const centre = scale.timeToCoordinate(bars[m.barIndex].time / 1000);
        return { word: m.word, x: centre - spacing / 2 + m.fraction * spacing };
      });
      result.textContent = JSON.stringify({
        zOrders: primitive.paneViews().map((view) => view.zOrder()),
        placed: primitive.placedMarks(chart.paneSize().width),
        expected,
        verticals: strokes.filter((s) => s.path.length === 2 && s.path[0].args[0] === s.path[1].args[0]),
        texts: texts.filter((t) => ["open", "noon", "close"].includes(t.text)),
        paneHeight: chart.paneSize().height,
      });
    } catch (error) {
      result.textContent = JSON.stringify({ error: String(error) });
    }
    </script>`);

  const output = execFileSync(process.env.CHROME_BIN || "google-chrome", [
    "--headless", "--disable-gpu", "--disable-background-networking", "--no-sandbox",
    "--no-first-run", "--force-device-scale-factor=1", `--user-data-dir=${join(folder, "chrome")}`,
    "--dump-dom", pathToFileURL(html).href,
  ], { encoding: "utf8", timeout: 25_000, stdio: ["ignore", "pipe", "ignore"] });

  const match = output.match(/<pre id="result">([\s\S]*?)<\/pre>/);
  assert.ok(match, "result block present");
  const found = JSON.parse(match[1].replaceAll("&quot;", '"'));
  assert.equal(found.error, undefined);
  assert.deepEqual(found.zOrders, ["bottom"]);
  assert.deepEqual(found.placed.map((m) => m.word), ["open", "noon", "close"]);
  for (const [index, mark] of found.expected.entries()) {
    assert.ok(Math.abs(found.placed[index].x - mark.x) < 0.51, `${mark.word} placed at ${found.placed[index].x}, expected ${mark.x}`);
  }
  assert.equal(found.verticals.length, 3);
  for (const line of found.verticals) assert.equal(line.alpha, 0.24);
  assert.deepEqual(found.texts.map((t) => t.text), ["open", "noon", "close"]);
  for (const text of found.texts) assert.ok(text.y > found.paneHeight - 16, "word sits at the foot of its line");
  console.log("check-session-marks: open/noon/close lines and words placed at phone width (390 px)");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
