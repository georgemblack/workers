import { WorkerEntrypoint } from "cloudflare:workers";
import { Hono } from "hono";
import { requireAccess } from "./access";
import { storeEmail } from "./emails";
import { UserError } from "./errors";
import { SEND_HOUR, chicagoHour, publish } from "./newspaper";
import { api } from "./routes/api";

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
  // Cron schedules use UTC, so the trigger runs at 22:00 and 23:00 UTC. Only
  // the run at 5 PM in Chicago (22:00 in summer, 23:00 in winter) sends.
  async scheduled(controller, env) {
    if (chicagoHour(controller.scheduledTime) !== SEND_HOUR) {
      return;
    }
    await publish(env, controller.scheduledTime);
  },
} satisfies ExportedHandler<Cloudflare.Env>;

// The RPC entrypoint that the mailman worker calls with a service binding. It
// is not on the internet, so Access does not protect it.
export class NewspaperService extends WorkerEntrypoint<Cloudflare.Env> {
  // Stores a newsletter or article from the inbox for the next newspaper.
  // Returns false if that email was already stored.
  async addEmail(email: unknown): Promise<boolean> {
    return storeEmail(this.env, email);
  }
}
