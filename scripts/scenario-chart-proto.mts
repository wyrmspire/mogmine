import {readFileSync,writeFileSync} from "node:fs";
import {parseChartDocument} from "/home/chriswstubbs/mogmine/lib/chart-svg/document.ts";
import {renderChartSvg} from "/home/chriswstubbs/mogmine/lib/chart-svg/render.ts";
const {doc,candles}=JSON.parse(readFileSync("/tmp/scenario-proto.json","utf8"));
const iso=s=>new Date(s*1000).toISOString();
doc.from=iso(doc.from); doc.to=iso(doc.to); doc.layers.positions[0].entry_at=iso(doc.layers.positions[0].entry_at);
const p=parseChartDocument(doc);
if(!p.ok){console.error("PARSE FAIL",p.error);process.exit(1)}
const svg=renderChartSvg(p.value,candles);
writeFileSync("/tmp/scenario-proto.svg",svg);
console.log("SVG bytes",svg.length, svg.slice(0,120));
