// The JSON API for the UI. Everything here is behind Cloudflare Access (see access.ts).

import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { deleteEmails, listEmails } from "../emails";
import { UserError, isUniqueFailure } from "../errors";
import { resolveFeed } from "../feeds";
import { publish } from "../newspaper";
import type { Feed } from "../shared/api";

type Env = { Bindings: Cloudflare.Env };

export const api = new Hono<Env>();

// Reads and checks a JSON request body, turning problems into a readable 400.
async function body<T>(c: Context<Env>, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => null);
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue.path.join(".");
    throw new UserError(field ? `${field}: ${issue.message}` : issue.message);
  }
  return result.data;
}

api.get("/feeds", async (c) => {
  const feeds = await c.env.DB.prepare(
    "SELECT * FROM feeds ORDER BY title COLLATE NOCASE, id",
  ).all<Feed>();
  return c.json({ feeds: feeds.results });
});

// Adds a feed. The URL can be the feed itself or a web page that links to it.
api.post("/feeds", async (c) => {
  const { url } = await body(c, z.object({ url: z.string().trim().min(1).max(2048) }));
  const feed = await resolveFeed(url);
  try {
    const row = await c.env.DB.prepare(
      "INSERT INTO feeds (url, title, created_at) VALUES (?, ?, ?) RETURNING *",
    )
      .bind(feed.url, feed.title, Date.now())
      .first<Feed>();
    return c.json({ feed: row }, 201);
  } catch (error) {
    if (isUniqueFailure(error)) {
      throw new UserError(`You already have "${feed.title}".`, 409);
    }
    throw error;
  }
});

function feedId(c: Context<Env>): number {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id < 1) {
    throw new UserError("Not found.", 404);
  }
  return id;
}

// Renames a feed. The title is the feed's name in the newspaper.
api.patch("/feeds/:id", async (c) => {
  const id = feedId(c);
  const { title } = await body(c, z.object({ title: z.string().trim().min(1).max(200) }));
  const row = await c.env.DB.prepare("UPDATE feeds SET title = ? WHERE id = ? RETURNING *")
    .bind(title, id)
    .first<Feed>();
  if (!row) {
    throw new UserError("Not found.", 404);
  }
  return c.json({ feed: row });
});

api.delete("/feeds/:id", async (c) => {
  const id = feedId(c);
  const result = await c.env.DB.prepare("DELETE FROM feeds WHERE id = ?").bind(id).run();
  if (result.meta.changes === 0) {
    throw new UserError("Not found.", 404);
  }
  return c.json({ ok: true });
});

// Makes and sends a newspaper now, from the last 24 hours of articles, the
// same as the evening cron job. The UI's "Send now" button uses this.
// The newsletters and articles from the inbox that wait for the next newspaper.
api.get("/emails", async (c) => c.json({ emails: await listEmails(c.env) }));

api.delete("/emails/:id", async (c) => {
  await deleteEmails(c.env, [c.req.param("id")]);
  return c.json({ ok: true });
});

api.post("/publish", async (c) => {
  try {
    return c.json(await publish(c.env, Date.now()));
  } catch (error) {
    // Show why it failed (for example, an Email Sending error code), so a
    // failed test send is easy to understand.
    console.error("publish failed", error);
    const code = error instanceof Error && "code" in error ? ` (${String(error.code)})` : "";
    const message = error instanceof Error ? error.message : String(error);
    return c.json({ error: `Couldn't send: ${message}${code}` }, 502);
  }
});
