// Starts the API, serving ui/dist, on a throwaway database and assets folder.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const api = resolve(import.meta.dirname, "../../api");
const ui = resolve(import.meta.dirname, "../dist");
if (!existsSync(join(ui, "index.html"))) {
  console.error("ui/dist is missing: run `npm run build` first.");
  process.exit(1);
}

const venv = [".venv/bin/python", ".venv/Scripts/python.exe"].map((p) => join(api, p)).find((p) => existsSync(p));
const python = process.env.E2E_PYTHON || venv || "python";
const work = mkdtempSync(join(tmpdir(), "stowge-e2e-"));

const server = spawn(
  python,
  ["-m", "uvicorn", "stowge.main:app", "--host", "127.0.0.1", "--port", process.env.E2E_PORT || "18130", "--no-access-log"],
  {
    cwd: api,
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: "",
      DATABASE_DIR: join(work, "data"),
      ASSETS_DIR: join(work, "assets"),
      UI_DIR: ui,
      IMAGE_URL_SECRET: "browser-tests-only-not-a-real-secret-0123456789",
      SESSION_COOKIE_SECURE: "false",
    },
  },
);

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill("SIGTERM"));
server.on("exit", (code) => {
  rmSync(work, { recursive: true, force: true });
  process.exit(code ?? 0);
});
