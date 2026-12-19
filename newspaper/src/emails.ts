// Newsletters and articles from the inbox. The mailman worker finds them and
// sends them here (see NewspaperService in index.ts). Each one goes into the
// next newspaper, and then it is deleted.

import { z } from "zod";
import { cleanEmailHtml } from "./clean";
import { toHtml } from "./feeds";
import type { Story } from "./newspaper";
import type { PendingEmail } from "./shared/api";

// D1 rows can be 2 MB at most. Larger emails are cleaned before they are
// stored, which removes most of their layout.
const MAX_HTML_LENGTH = 1_500_000;

export const IncomingEmail = z.object({
  // The Fastmail email ID. Mailman can send the same email again after an
  // error, and this ID makes sure it is stored only one time.
  id: z.string().min(1).max(200),
  sender: z.string().trim().max(200),
  subject: z.string().trim().max(500),
  html: z.string(),
  text: z.string(),
  // UTC milliseconds.
  receivedAt: z.number().int().positive(),
});

export type IncomingEmail = z.infer<typeof IncomingEmail>;

interface EmailRow extends PendingEmail {
  html: string;
}

// Stores an email for the next newspaper. Returns false if it was already
// stored.
export async function storeEmail(env: Cloudflare.Env, input: unknown): Promise<boolean> {
  const email = IncomingEmail.parse(input);
  let html = email.html.trim() || toHtml(email.text);
  if (html.length > MAX_HTML_LENGTH) {
    html = cleanEmailHtml(html);
  }
  if (html.length > MAX_HTML_LENGTH) {
    throw new Error(`email is too large to store (${html.length} characters)`);
  }
  const result = await env.DB.prepare(
    "INSERT INTO emails (id, sender, subject, html, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
  )
    .bind(email.id, email.sender || "Email", email.subject || "Untitled", html, email.receivedAt)
    .run();
  const stored = result.meta.changes > 0;
  console.log("email received", { id: email.id, sender: email.sender, stored });
  return stored;
}

// The emails that wait for the next newspaper, without their HTML.
export async function listEmails(env: Cloudflare.Env): Promise<Array<PendingEmail>> {
  const rows = await env.DB.prepare(
    "SELECT id, sender, subject, received_at FROM emails ORDER BY received_at, id",
  ).all<PendingEmail>();
  return rows.results;
}

// The emails that wait for the next newspaper, as stories. Each sender's
// emails are together, oldest first.
export async function emailStories(env: Cloudflare.Env): Promise<Array<Story>> {
  const rows = await env.DB.prepare(
    "SELECT * FROM emails ORDER BY sender COLLATE NOCASE, received_at, id",
  ).all<EmailRow>();
  return rows.results.map((row) => ({
    feed: row.sender,
    title: row.subject,
    url: null,
    author: null,
    published: row.received_at,
    html: row.html,
    emailId: row.id,
  }));
}

export async function deleteEmails(env: Cloudflare.Env, ids: Array<string>): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await env.DB.prepare("DELETE FROM emails WHERE id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(ids))
    .run();
}
