import { Hono } from "hono";
import type { Context } from "hono";
import { isAuditEventName, logEvent } from "../audit";
import { DEFAULT_SIGNING_ALG, loadKeyring } from "../keys";
import type { Keyring } from "../keys";
import {
  createClient,
  deleteClient,
  endAllSessions,
  getClient,
  hashSecret,
  listAuditEntries,
  listClients,
  updateClient,
} from "../storage";
import type { Client, ClientChanges } from "../storage";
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

// The editable fields of a client, as sent by the admin page when creating or
// editing one. `signing_alg` is null (or missing) for the default.
interface ClientFields {
  name?: unknown;
  email?: unknown;
  redirect_uris?: unknown;
  post_logout_redirect_uris?: unknown;
  signing_alg?: unknown;
}

// Checks the fields sent from the admin page. The signing algorithm must be one
// the keyring can sign with right now. `emailOptional` lets an older client
// without its own email keep using the default one.
function parseClientFields(
  body: ClientFields,
  keyring: Keyring,
  { emailOptional = false } = {},
): { ok: true; fields: ClientChanges } | { ok: false; error: string } {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || !isStringArray(body.redirect_uris) || body.redirect_uris.length === 0) {
    return { ok: false, error: "name and redirect_uris required" };
  }
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!(emailOptional && email === "") && !EMAIL_PATTERN.test(email)) {
    return { ok: false, error: "a valid email is required" };
  }
  const logoutUris = body.post_logout_redirect_uris ?? [];
  if (!isStringArray(logoutUris)) {
    return { ok: false, error: "post_logout_redirect_uris must be a list" };
  }
  for (const uri of body.redirect_uris) {
    if (!URL.canParse(uri)) {
      return { ok: false, error: `invalid redirect_uri: ${uri}` };
    }
  }
  for (const uri of logoutUris) {
    if (!URL.canParse(uri)) {
      return { ok: false, error: `invalid post_logout_redirect_uri: ${uri}` };
    }
  }
  const alg = body.signing_alg ?? null;
  if (alg !== null && !keyring.signingAlgs().some((a) => a === alg)) {
    return { ok: false, error: `unsupported signing_alg: ${String(alg)}` };
  }
  return {
    ok: true,
    fields: {
      name,
      email: email || null,
      redirect_uris: body.redirect_uris,
      post_logout_redirect_uris: logoutUris,
      signing_alg: typeof alg === "string" ? alg : null,
    },
  };
}

const CLIENT_CHANGE_FIELDS: Array<keyof ClientChanges> = [
  "name",
  "email",
  "redirect_uris",
  "post_logout_redirect_uris",
  "signing_alg",
];

function isStringArray(value: unknown): value is Array<string> {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

admin.get("/api/admin/clients", async (c) => {
  const clients = await listClients(c.env.DB);
  const keyring = await loadKeyring(c.env);
  return c.json({
    clients: clients.map((cl) => ({
      client_id: cl.client_id,
      name: cl.name,
      redirect_uris: cl.redirect_uris,
      post_logout_redirect_uris: cl.post_logout_redirect_uris,
      token_endpoint_auth_method: cl.token_endpoint_auth_method,
      email: cl.email,
      signing_alg: cl.signing_alg,
      created_at: cl.created_at,
      has_secret: !!cl.client_secret_hash,
    })),
    // Pre-fills the email field when creating a client.
    default_email: c.env.USER_EMAIL,
    // The algorithms a client can be set to, and the one used when it isn't.
    signing_algs: keyring.signingAlgs(),
    default_signing_alg: DEFAULT_SIGNING_ALG,
  });
});

admin.post("/api/admin/clients", async (c) => {
  const body = await c.req.json<
    ClientFields & {
      token_endpoint_auth_method?: Client["token_endpoint_auth_method"];
    }
  >();
  const parsed = parseClientFields(body, await loadKeyring(c.env));
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }
  const fields = { ...parsed.fields, email: parsed.fields.email ?? "" };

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
    ...fields,
    token_endpoint_auth_method: method,
  });
  await logEvent(c, { event: "client_created", details: { client_id, name: fields.name } });

  return c.json({
    client_id,
    client_secret,
    ...fields,
    token_endpoint_auth_method: method,
    note: client_secret ? "Save the client_secret now — it will not be shown again." : undefined,
  });
});

// Changes a client's name, email, redirect URIs or signing algorithm. Every
// editable field is sent, not just the ones that changed.
admin.patch("/api/admin/clients/:id", async (c) => {
  const id = c.req.param("id");
  const client = await getClient(c.env.DB, id);
  if (!client) {
    return c.json({ error: "not_found" }, 404);
  }
  const parsed = parseClientFields(await c.req.json<ClientFields>(), await loadKeyring(c.env), {
    emailOptional: client.email === null,
  });
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }
  const fields = parsed.fields;

  // The activity log records which fields changed, not their values.
  const changed = CLIENT_CHANGE_FIELDS.filter(
    (key) => JSON.stringify(fields[key]) !== JSON.stringify(client[key]),
  );
  if (changed.length > 0) {
    await updateClient(c.env.DB, id, fields);
    await logEvent(c, {
      event: "client_updated",
      details: { client_id: id, name: fields.name, changed },
    });
  }
  return c.json({ ok: true });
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
