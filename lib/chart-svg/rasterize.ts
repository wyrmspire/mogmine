// PNG rasterizer for chart SVGs (docs/35 §2, lane C2): the agent's eyes. It renders the exact SVG string the chart
// pipeline produced — same document, same geometry, `fitTo: "original"` — so a PNG inspection sees the chart the SVG
// describes. Fonts are the bundled DejaVu pair (lib/chart-svg/fonts); no system fonts are consulted, so the render is
// the same on Vercel, a dev box and in tests.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const FONT_FILES = ["DejaVuSans.ttf", "DejaVuSansMono.ttf"] as const;
let cachedPaths: string[] | null = null;

/** Absolute paths of the bundled fonts. Beside this module in the repo and in tests; under lib/chart-svg/fonts from the
 * app root in the traced server bundle (next.config.ts outputFileTracingIncludes ships them with the chart route). */
function fontPaths(): string[] {
  if (cachedPaths) return cachedPaths;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.join(here, "fonts"), path.join(process.cwd(), "lib", "chart-svg", "fonts")];
  for (const dir of candidates) {
    const paths = FONT_FILES.map((f) => path.join(dir, f));
    try {
      for (const f of paths) readFileSync(f);
      cachedPaths = paths;
      return paths;
    } catch { /* try the next candidate */ }
  }
  throw new Error("The bundled chart fonts could not be found.");
}

/** Rasterize one chart SVG to PNG bytes at the SVG's own pixel size. */
export async function rasterizeChartSvg(svg: string): Promise<Uint8Array> {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "original" },
    font: {
      fontFiles: fontPaths(),
      loadSystemFonts: false,
      defaultFontFamily: "DejaVu Sans",
      sansSerifFamily: "DejaVu Sans",
      monospaceFamily: "DejaVu Sans Mono",
    },
  });
  return resvg.render().asPng();
}
