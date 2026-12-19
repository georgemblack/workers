// Builds the day's newspaper: the articles from the last 24 hours of every
// feed and the emails from the inbox (see emails.ts), in one EPUB, sent to the
// Kindle by email.

import { generateEpub } from "@voidberg/quarto";
import type { Chapter, RawImage } from "@voidberg/quarto";
import { cleanArticleHtml, cleanEmailHtml } from "./clean";
import { deleteEmails, emailStories } from "./emails";
import type { Article } from "./feeds";
import { errorText, fetchFeed } from "./feeds";
import type { Feed } from "./shared/api";

const DAY_MS = 24 * 60 * 60 * 1000;
export const TIME_ZONE = "America/Chicago";
// The newspaper goes out at 5 PM in Chicago.
export const SEND_HOUR = 17;

// Limits that keep the book small enough to send. Email Service accepts 25 MiB
// for each message, and base64 makes the attachment about a third larger.
const MAX_ARTICLES = 150;
const MAX_IMAGE_BYTES = 1_500_000;
const MAX_EPUB_BYTES = 15 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 10_000;

export interface Story extends Article {
  // The feed's title, or the email's sender.
  feed: string;
  // Set when the story is an email from the inbox.
  emailId?: string;
}

export interface Edition {
  title: string;
  filename: string;
  stories: Array<Story>;
  epub: Uint8Array;
}

// The date in Chicago, as YYYY-MM-DD.
export function chicagoDate(time: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(time);
}

// The date in Chicago for people to read, such as "Dec 19th, 2026".
export function chicagoLongDate(time: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
  }).formatToParts(time);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  const day = Number(part("day"));
  return `${part("month")} ${day}${ordinal(day)}, ${part("year")}`;
}

// "st", "nd", "rd" or "th". The 11th, 12th and 13th use "th".
function ordinal(day: number): string {
  if (day % 100 >= 11 && day % 100 <= 13) {
    return "th";
  }
  return ["th", "st", "nd", "rd"][day % 10] ?? "th";
}

// The hour (0 to 23) in Chicago.
export function chicagoHour(time: number): number {
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    hour: "numeric",
    hourCycle: "h23",
  }).format(time);
  return Number(hour);
}

// Gets the articles that each feed published in the 24 hours before `now`.
// A feed that fails is logged and skipped, so one broken feed does not stop
// the newspaper. Articles without a date are skipped, because it is not
// possible to know if they are new.
export async function collectStories(feeds: Array<Feed>, now: number): Promise<Array<Story>> {
  const since = now - DAY_MS;
  const results = await Promise.allSettled(feeds.map((feed) => fetchFeed(feed.url)));
  const stories: Array<Story> = [];
  results.forEach((result, index) => {
    const feed = feeds[index];
    if (result.status === "rejected") {
      console.error("feed failed", { url: feed.url, error: errorText(result.reason) });
      return;
    }
    const fresh = result.value.articles.filter(
      (article) =>
        article.published !== null && article.published > since && article.published <= now,
    );
    // Oldest first, so each feed's section reads in order.
    fresh.sort((a, b) => (a.published ?? 0) - (b.published ?? 0));
    for (const article of fresh) {
      stories.push({ ...article, feed: feed.title });
    }
  });
  return stories.slice(0, MAX_ARTICLES);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function storyChapter(story: Story): Chapter {
  const time = story.published
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: TIME_ZONE,
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(story.published)
    : null;
  const byline = [story.feed, story.author, time].flatMap((part) =>
    part ? [escapeHtml(part)] : [],
  );
  return {
    title: story.title,
    html: [
      `<p class="byline"><em>${byline.join(" · ")}</em></p>`,
      story.emailId ? cleanEmailHtml(story.html) : cleanArticleHtml(story.html, story.url),
    ].join("\n"),
  };
}

// Downloads an image for the book. Images that are too large or slow are left out.
// Many image servers send WebP or AVIF only if the request accepts it, so ask
// for the formats a Kindle can show.
async function fetchImage(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, {
    ...init,
    headers: { accept: "image/jpeg, image/png, image/gif" },
    signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
  });
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_IMAGE_BYTES) {
    await response.body?.cancel();
    return new Response(null, { status: 413 });
  }
  return response;
}

// The image types that stay in the book. Amazon changes a book that has SVG
// images to a fixed layout (error E016), and WebP is not dependable on a
// Kindle, so only JPEG, PNG and GIF stay.
const KINDLE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif"]);

export function keepImage(image: RawImage): RawImage | null {
  if (!KINDLE_IMAGE_TYPES.has(image.mime.split(";")[0].trim().toLowerCase())) {
    return null;
  }
  return image.data.byteLength > MAX_IMAGE_BYTES ? null : image;
}

export async function buildEdition(stories: Array<Story>, now: number): Promise<Edition> {
  const date = chicagoDate(now);
  const title = `Newspaper ${chicagoLongDate(now)}`;
  const options = {
    title,
    author: "Newspaper",
    date: new Date(now).toISOString(),
    // A new id each day, so the Kindle keeps each edition as a separate book.
    id: `urn:newspaper:${date}`,
    tocTitle: "Contents",
    chapters: stories.map(storyChapter),
    fetch: fetchImage,
    transformImage: keepImage,
  };
  let epub = await generateEpub(options);
  // A day with many pictures can make the book too large to send. Then send it
  // without pictures.
  if (epub.byteLength > MAX_EPUB_BYTES) {
    console.warn("epub too large, removing images", { bytes: epub.byteLength });
    epub = await generateEpub({ ...options, downloadImages: false });
  }
  return { title, filename: `${title}.epub`, stories, epub };
}

// Returns the message ID, or null if sending is off (see SEND_ENABLED).
export async function sendEdition(env: Cloudflare.Env, edition: Edition): Promise<string | null> {
  // The config's type is the literal "false", so widen it before comparing.
  const enabled: string = env.SEND_ENABLED;
  if (enabled !== "true") {
    console.log("sending is off, not sending", {
      title: edition.title,
      from: env.SENDER_EMAIL,
      articles: edition.stories.length,
      bytes: edition.epub.byteLength,
    });
    return null;
  }
  const feeds = new Set(edition.stories.map((story) => story.feed));
  const result = await env.EMAIL.send({
    from: { email: env.SENDER_EMAIL, name: "Newspaper" },
    to: env.KINDLE_EMAIL,
    subject: edition.title,
    text: `${edition.stories.length} articles from ${feeds.size} feeds.`,
    attachments: [
      {
        content: edition.epub,
        filename: edition.filename,
        type: "application/epub+zip",
        disposition: "attachment",
      },
    ],
  });
  return result.messageId;
}

// Makes and sends the newspaper. Does nothing if there are no new articles.
// After the newspaper is sent, the emails that were in it are deleted.
export async function publish(
  env: Cloudflare.Env,
  now: number,
): Promise<{ articles: number; sent: boolean }> {
  const feeds = await env.DB.prepare(
    "SELECT * FROM feeds ORDER BY title COLLATE NOCASE, id",
  ).all<Feed>();
  const [feedStories, inbox] = await Promise.all([
    collectStories(feeds.results, now),
    emailStories(env),
  ]);
  const stories = [...feedStories, ...inbox];
  if (stories.length === 0) {
    console.log("no new articles, nothing to send", { feeds: feeds.results.length });
    return { articles: 0, sent: false };
  }
  const edition = await buildEdition(stories, now);
  const messageId = await sendEdition(env, edition);
  if (messageId === null) {
    return { articles: stories.length, sent: false };
  }
  // Only the emails that were in this newspaper. Emails that came in while it
  // was being made stay for the next one.
  await deleteEmails(
    env,
    inbox.flatMap((story) => (story.emailId ? [story.emailId] : [])),
  );
  console.log("newspaper sent", {
    title: edition.title,
    articles: stories.length,
    emails: inbox.length,
    bytes: edition.epub.byteLength,
    messageId,
  });
  return { articles: stories.length, sent: true };
}
