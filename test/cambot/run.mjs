import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import esbuild from "esbuild";
const out = path.join(mkdtempSync(path.join(tmpdir(), "ttc-")), "t.mjs");
await esbuild.build({ entryPoints: ["test/cambot/session.test.ts"], bundle: true, platform: "node", format: "esm", outfile: out, alias: { obsidian: "./test/cambot/obsidian.ts" }, logLevel: "warning", banner: { js: 'import{createRequire}from"node:module";const require=createRequire(import.meta.url);' } });
process.exit(spawnSync(process.execPath, ["--test", "--test-force-exit", out], { stdio: "inherit" }).status ?? 1);
