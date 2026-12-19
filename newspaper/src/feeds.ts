// Fetches and reads RSS 2.0, RSS 1.0 (RDF), Atom and JSON Feed (1.0 and 1.1) feeds.

import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { UserError } from "./errors";

export interface Article {
  title: string;
  // The link to the original article, if the feed gives one.
  url: string | null;
  author: string | null;
  // UTC milliseconds. Null when the feed gives no date that can be read.
  published: number | null;
  // HTML. The full article when the feed has it, otherwise the summary.
  html: string;
}

export interface ParsedFeed {
  title: string;
  articles: Array<Article>;
}

const FETCH_TIMEOUT_MS = 15_000;
const HEADERS = {
  "user-agent": "newspaper/1.0 (+https://workers.cloudflare.com)",
  accept:
    "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, application/json, text/html;q=0.8",
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  // "content:encoded" becomes "encoded", "dc:date" becomes "date", and so on.
  removeNSPrefix: true,
  // Keep every value as text. Do not change "2026" into a number.
  parseTagValue: false,
  parseAttributeValue: false,
  // Decode &lt;p&gt; into <p>, so escaped HTML in a feed becomes HTML.
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => ["item", "entry", "link"].includes(name),
});

// A value from the XML parser: text, an element (attributes are "@_name" and
// the text is "#text"), or a list of repeated elements.
type XmlNode =
  | string
  | number
  | boolean
  | null
  | undefined
  | Array<XmlNode>
  | { [key: string]: XmlNode };

// Gets the text of a parsed XML value. A value can be a string, or an object
// with attributes and the text in "#text".
function text(value: XmlNode): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (Array.isArray(value)) {
    return value.map(text).find((item) => item !== "") ?? "";
  }
  if (typeof value === "object" && value !== null && "#text" in value) {
    return text(value["#text"]);
  }
  return "";
}

function field(record: XmlNode, name: string): XmlNode {
  if (typeof record !== "object" || record === null) {
    return undefined;
  }
  return Object.entries(record).find(([key]) => key === name)?.[1];
}

function list(value: XmlNode): Array<XmlNode> {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function parseDate(value: string): number | null {
  if (!value) {
    return null;
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

// Atom gives links as <link rel="alternate" href="...">. RSS gives the URL as
// the text of <link>. Some RSS feeds also have <atom:link rel="self">.
function articleLink(item: XmlNode): string | null {
  for (const link of list(field(item, "link"))) {
    const href = text(field(link, "@_href"));
    const rel = text(field(link, "@_rel"));
    if (href && (rel === "" || rel === "alternate")) {
      return href;
    }
    const value = text(link);
    if (value) {
      return value;
    }
  }
  const guid = field(item, "guid");
  const permalink = text(field(guid, "@_isPermaLink"));
  const id = text(guid);
  return permalink !== "false" && /^https?:\/\//.test(id) ? id : null;
}

function authorOf(item: XmlNode): string | null {
  const name =
    text(field(field(item, "author"), "name")) ||
    text(field(item, "creator")) ||
    text(field(item, "author"));
  return name || null;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// Makes plain text into HTML paragraphs. Text that is already HTML stays the same.
export function toHtml(body: string): string {
  if (/<[a-z][\s\S]*>/i.test(body)) {
    return body;
  }
  return body
    .split(/\n\s*\n/)
    .filter((paragraph) => paragraph.trim() !== "")
    .map((paragraph) => `<p>${escapeHtml(paragraph.trim())}</p>`)
    .join("\n");
}

function toArticle(item: XmlNode): Article {
  // Use the full content first, then the summary. Some feeds put plain text
  // in the description, which toHtml makes into paragraphs.
  const html = toHtml(
    text(field(item, "encoded")) ||
      text(field(item, "content")) ||
      text(field(item, "description")) ||
      text(field(item, "summary")),
  );
  return {
    title: text(field(item, "title")) || "Untitled",
    url: articleLink(item),
    author: authorOf(item),
    published: parseDate(
      text(field(item, "published")) ||
        text(field(item, "pubDate")) ||
        text(field(item, "date")) ||
        text(field(item, "updated")),
    ),
    html,
  };
}

// JSON Feed (https://www.jsonfeed.org). Each field that has the wrong type is
// ignored, not rejected, so one bad field doesn't lose the whole feed.
function lenient<T extends z.ZodType>(schema: T) {
  // This is zod's catch (a fallback value), not a Promise's catch.
  return schema.optional().catch(undefined);
}
const optionalText = lenient(z.string());
const jsonAuthor = lenient(z.object({ name: optionalText }));
const jsonFeed = z.object({
  version: z.string().startsWith("https://jsonfeed.org/version/"),
  title: optionalText,
  items: lenient(
    z.array(
      z.object({
        id: z.unknown(),
        url: optionalText,
        external_url: optionalText,
        title: optionalText,
        content_html: optionalText,
        content_text: optionalText,
        summary: optionalText,
        date_published: optionalText,
        date_modified: optionalText,
        // Version 1.1 has "authors". Version 1.0 has "author".
        authors: lenient(z.array(jsonAuthor)),
        author: jsonAuthor,
      }),
    ),
  ),
});

// Items without a title (short posts, for example) get the start of their text.
function snippet(body: string): string {
  const plain = body
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (plain.length <= 60) {
    return plain;
  }
  // Cut at the last whole word.
  const cut = plain.slice(0, 61);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).trimEnd()}…`;
}

// Reads a JSON Feed. Returns null if the text is not one.
function parseJsonFeed(body: string): ParsedFeed | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const result = jsonFeed.safeParse(raw);
  if (!result.success) {
    return null;
  }
  const feed = result.data;
  return {
    title: feed.title?.trim() ?? "",
    articles: (feed.items ?? []).map((item) => {
      const html = toHtml(
        item.content_html?.trim() || item.content_text?.trim() || item.summary?.trim() || "",
      );
      const id = typeof item.id === "string" ? item.id : "";
      const author =
        item.authors?.find((entry) => entry?.name)?.name?.trim() || item.author?.name?.trim();
      return {
        title: item.title?.trim() || snippet(html) || "Untitled",
        url: item.url || item.external_url || (/^https?:\/\//.test(id) ? id : null),
        author: author || null,
        published: parseDate(item.date_published ?? item.date_modified ?? ""),
        html,
      };
    }),
  };
}

// Reads a feed. Returns null if the text is not an RSS, Atom or JSON feed.
export function parseFeed(body: string): ParsedFeed | null {
  if (body.trimStart().startsWith("{")) {
    return parseJsonFeed(body);
  }
  return parseXmlFeed(body);
}

function parseXmlFeed(xml: string): ParsedFeed | null {
  let doc: XmlNode;
  try {
    const parsed: unknown = parser.parse(xml);
    // The parser only makes strings, objects and arrays, which is an XmlNode.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    doc = parsed as XmlNode;
  } catch {
    return null;
  }
  const rss = field(field(doc, "rss"), "channel");
  if (rss) {
    return {
      title: text(field(rss, "title")),
      articles: list(field(rss, "item")).map(toArticle),
    };
  }
  const rdf = field(doc, "RDF");
  if (rdf) {
    return {
      title: text(field(field(rdf, "channel"), "title")),
      articles: list(field(rdf, "item")).map(toArticle),
    };
  }
  const atom = field(doc, "feed");
  if (atom) {
    return {
      title: text(field(atom, "title")),
      articles: list(field(atom, "entry")).map(toArticle),
    };
  }
  return null;
}

// Finds the feed that a web page links to with
// <link rel="alternate" type="application/rss+xml" href="...">. RSS, Atom
// and JSON Feed links are all accepted.
export function discoverFeedUrl(html: string, pageUrl: string): string | null {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/type\s*=\s*["']?application\/((rss|atom)\+xml|feed\+json)/i.test(tag)) {
      continue;
    }
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (href) {
      try {
        return new URL(href.replaceAll("&amp;", "&"), pageUrl).toString();
      } catch {
        continue;
      }
    }
  }
  return null;
}

async function download(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: HEADERS,
    redirect: "follow",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}

export async function fetchFeed(url: string): Promise<ParsedFeed> {
  const feed = parseFeed(await download(url));
  if (!feed) {
    throw new Error("not an RSS, Atom or JSON feed");
  }
  return feed;
}

// Checks a URL that you add in the UI. If it is a web page and not a feed,
// it uses the feed that the page links to. Returns the feed's URL and title.
export async function resolveFeed(input: string): Promise<{ url: string; title: string }> {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    throw new UserError("That isn't a valid URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UserError("Use an http or https URL.");
  }

  let body: string;
  try {
    body = await download(url.toString());
  } catch (error) {
    throw new UserError(`Couldn't load that URL (${errorText(error)}).`);
  }

  const feed = parseFeed(body);
  if (feed) {
    return { url: url.toString(), title: feed.title || url.hostname };
  }

  const discovered = discoverFeedUrl(body, url.toString());
  if (!discovered) {
    throw new UserError("Couldn't find an RSS, Atom or JSON feed at that URL.");
  }
  try {
    const linked = await fetchFeed(discovered);
    return { url: discovered, title: linked.title || url.hostname };
  } catch (error) {
    throw new UserError(`The page links to a feed, but it didn't load (${errorText(error)}).`);
  }
}

export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.name === "TimeoutError" ? "timed out" : error.message;
  }
  return String(error);
}
