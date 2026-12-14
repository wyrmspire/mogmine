// docs/44: `mog` CLI entry point. All meaning lives in lib/scenario/cli.ts;
// this only wires real files / fetch and the process exit code. The agent
// key for API mode comes from MOG_API_TOKEN, never argv.
//   npm run mog -- scenario show <export.json>
//   MOG_API_TOKEN=mmk_... npm run mog -- scenario import <export.json> --api <base>
//   MOG_API_TOKEN=mmk_... npm run mog -- scenario reveal --api <base> --scenario <id>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { runMogCli, runMogCliApi } from "../lib/scenario/cli.ts";

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const argv = process.argv.slice(2);
const result = argv.includes("--api")
  ? await runMogCliApi(argv, {
      token: process.env.MOG_API_TOKEN ?? null,
      read,
      get: async (url, token) => {
        const res = await fetch(url, {
          headers: { authorization: `Bearer ${token}` },
        });
        return { status: res.status, body: await res.json().catch(() => null) };
      },
      post: async (url, body, token) => {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: await res.json().catch(() => null) };
      },
    })
  : runMogCli(argv, {
      read,
      write: (path, text) => writeFileSync(path, text),
    });
console.log(result.stdout);
process.exit(result.exitCode);
