import { Hono } from "hono";
import type { Context } from "hono";
import { isAuditEventName, logEvent } from "../audit";
import {
  createClient,
  deleteClient,
  endAllSessions,
  getClient,
  hashSecret,
  listAuditEntries,
  listClients,
} from "../storage";
import { getSession } from "../session";
import { randomToken } from "../util";

// A loose check: something@something.something, with no spaces.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const admin = new Hono<{ Bindings: Cloudflare.Env }>();

admin.use("/api/admin/*", async (c: Context<{ Bindings: Cloudflare.Env }>, next) => {
  const session = await getSession(c);
  if (!session) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
});

admin.get("/api/admin/clients", async (c) => {
  const clients = await listClients(c.env.DB);
  return c.json({
    clients: clients.map((cl) => ({
      client_id: cl.client_id,
      name: cl.name,
      redirect_uris: cl.redirect_uris,
      post_logout_redirect_uris: cl.post_logout_redirect_uris,
      token_endpoint_auth_method: cl.token_endpoint_auth_method,
      email: cl.email,
      created_at: cl.created_at,
      has_secret: !!cl.client_secret_hash,
    })),
    // Pre-fills the email field when creating a client.
    default_email: c.env.USER_EMAIL,
  });
});

admin.post("/api/admin/clients", async (c) => {
  const body = await c.req.json<{
    name: string;
    redirect_uris: Array<string>;
    post_logout_redirect_uris?: Array<string>;
    token_endpoint_auth_method?: "client_secret_basic" | "client_secret_post" | "none";
    email: string;
  }>();

  if (!body.name || !Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
    return c.json({ error: "name and redirect_uris required" }, 400);
  }
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!EMAIL_PATTERN.test(email)) {
    return c.json({ error: "a valid email is required" }, 400);
  }
  for (const uri of body.redirect_uris) {
    try {
      new URL(uri);
    } catch {
      return c.json({ error: `invalid redirect_uri: ${uri}` }, 400);
    }
  }
  for (const uri of body.post_logout_redirect_uris ?? []) {
    try {
      new URL(uri);
    } catch {
      return c.json({ error: `invalid post_logout_redirect_uri: ${uri}` }, 400);
    }
  }

  const method = body.token_endpoint_auth_method ?? "client_secret_basic";
  const client_id = randomToken(16);
  let client_secret: string | null = null;
  let client_secret_hash: string | null = null;
  if (method !== "none") {
    client_secret = randomToken(32);
    client_secret_hash = await hashSecret(client_secret);
  }

  await createClient(c.env.DB, {
    client_id,
    client_secret_hash,
    name: body.name,
    redirect_uris: body.redirect_uris,
    post_logout_redirect_uris: body.post_logout_redirect_uris ?? [],
    token_endpoint_auth_method: method,
    email,
  });
  await logEvent(c, { event: "client_created", details: { client_id, name: body.name } });

  return c.json({
    client_id,
    client_secret,
    name: body.name,
    redirect_uris: body.redirect_uris,
    post_logout_redirect_uris: body.post_logout_redirect_uris ?? [],
    token_endpoint_auth_method: method,
    note: client_secret ? "Save the client_secret now — it will not be shown again." : undefined,
  });
});

admin.delete("/api/admin/clients/:id", async (c) => {
  const id = c.req.param("id");
  const client = await getClient(c.env.DB, id);
  if (!client) {
    return c.json({ ok: true });
  }
  await deleteClient(c.env.DB, id);
  await logEvent(c, { event: "client_deleted", details: { client_id: id, name: client.name } });
  return c.json({ ok: true });
});

// Signs out every device, including this one.
admin.post("/api/admin/sign-out-everywhere", async (c) => {
  await endAllSessions(c.env.DB);
  await logEvent(c, { event: "sign_out_everywhere", details: { reason: "button" } });
  return c.json({ ok: true });
});

const ACTIVITY_PAGE_SIZE = 50;

// The activity log, newest first, a page at a time. `?event=` shows one kind
// of event, and `?before=` takes the `next` value from the previous page.
admin.get("/api/admin/activity", async (c) => {
  const event = c.req.query("event") || null;
  if (event !== null && !isAuditEventName(event)) {
    return c.json({ error: "unknown_event" }, 400);
  }
  const beforeParam = c.req.query("before");
  const before = beforeParam ? Number(beforeParam) : null;
  if (before !== null && !Number.isSafeInteger(before)) {
    return c.json({ error: "invalid_before" }, 400);
  }

  // Fetch one extra entry to find out whether there's another page.
  const entries = await listAuditEntries(c.env.DB, {
    event,
    before,
    limit: ACTIVITY_PAGE_SIZE + 1,
  });
  const page = entries.slice(0, ACTIVITY_PAGE_SIZE);
  return c.json({
    entries: page,
    next: entries.length > ACTIVITY_PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
  });
});
