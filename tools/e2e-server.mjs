import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const port = Number(process.env.E2E_PORT ?? 4175);
const dataDir = mkdtempSync(join(tmpdir(), "wochenwerk-e2e-"));
const build = spawnSync(process.execPath, ["node_modules/vite/bin/vite.js", "build"], { stdio: "inherit" });
if (build.status !== 0) { rmSync(dataDir, { recursive: true, force: true }); process.exit(build.status ?? 1); }
const child = spawn(process.execPath, ["server.mjs"], { stdio: "inherit", env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, E2E_TEST_MODE: "1" } });
let stopping = false;
function stop(signal) { if (stopping) return; stopping = true; child.kill(signal); }
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
child.on("exit", code => { rmSync(dataDir, { recursive: true, force: true }); process.exitCode = code ?? 1; });
