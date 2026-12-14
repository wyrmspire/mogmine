// docs/44: `mog` CLI entry point. All meaning lives in lib/scenario/cli.ts;
// this only wires real files and the process exit code.
//   npm run mog -- scenario show <export.json>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { runMogCli } from "../lib/scenario/cli.ts";

const result = runMogCli(process.argv.slice(2), {
  read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
  write: (path, text) => writeFileSync(path, text),
});
console.log(result.stdout);
process.exit(result.exitCode);
