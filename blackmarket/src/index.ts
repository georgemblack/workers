import { Hono } from "hono";
import { requireAccess } from "./access";
import { UserError } from "./errors";
import { api } from "./routes/api";
import { runScheduled } from "./scheduler";

const app = new Hono<{ Bindings: Cloudflare.Env }>();

// Security headers for API responses. The UI's files get the same headers from
// ui/public/_headers, since they're served without the worker.
app.use("*", async (c, next) => {
  await next();
  c.res.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  );
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  c.res.headers.set("Cache-Control", "no-store");
});

app.use("/api/*", requireAccess);
app.route("/api", api);
app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));

app.onError((err, c) => {
  if (err instanceof UserError) {
    return c.json({ error: err.message }, err.status);
  }
  console.error("unhandled", err);
  return c.json({ error: "Something went wrong. Try again." }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    await runScheduled(env.DB, controller.scheduledTime);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
