// dev launcher: starts `next dev --turbopack` AND, the moment the server accepts connections,
// hits the heavy routes ONCE to trigger their compilation up-front — so the first chat message
// is instant instead of waiting ~20-35s while Next lazily compiles `/[[...slug]]` + `/api/aichat`
// on demand (the "why is it compiling after my first message?" complaint). Turbopack alone makes
// each compile ~5-10x faster; the warm-up moves that compile off the user's first message and
// onto server startup (it happens while you're logging in / navigating). Dev-only — a production
// build (`next build && next start`) precompiles everything, so neither piece runs there.
import { spawn } from "node:child_process";

const PORT = process.env.PORT || "3000";
const BASE = `http://127.0.0.1:${PORT}`;
// GET (not POST) is enough to compile a route module — /api/aichat answers 405 to GET but the
// module is built, so the user's first POST is fast. No handler side-effects run on a GET.
const ROUTES = ["/chat", "/api/aichat"];

const child = spawn("next", ["dev", "--turbopack"], { stdio: "inherit", shell: true });
child.on("exit", (code) => process.exit(code ?? 0));
// forward Ctrl-C so `next dev` shuts down cleanly
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));

async function warm() {
  const deadline = Date.now() + 180_000;
  // 1) wait for the dev server to accept connections
  let up = false;
  while (Date.now() < deadline && !up) {
    try {
      await fetch(BASE + "/", { method: "GET" });
      up = true;
    } catch {
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  if (!up) return;
  // 2) precompile the heavy routes in the background (sequential — parallel just competes for CPU)
  for (const r of ROUTES) {
    try {
      await fetch(BASE + r, { method: "GET" });
    } catch {
      /* a route that errors on GET is still compiled by the attempt — ignore */
    }
  }
  console.log(`\n[dev-warm] precompiled ${ROUTES.join(", ")} — the first chat message is now instant.\n`);
}

warm();
