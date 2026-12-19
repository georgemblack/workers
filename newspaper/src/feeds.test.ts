import { describe, expect, it } from "vite-plus/test";
import { discoverFeedUrl, parseFeed } from "./feeds";

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Example Blog</title>
    <atom:link href="https://example.com/feed.xml" rel="self" type="application/rss+xml"/>
    <link>https://example.com/</link>
    <item>
      <title>Full post</title>
      <link>https://example.com/full</link>
      <dc:creator>Ada</dc:creator>
      <pubDate>Fri, 18 Dec 2026 15:00:00 GMT</pubDate>
      <description>Short summary</description>
      <content:encoded><![CDATA[<p>The <b>whole</b> post.</p>]]></content:encoded>
    </item>
    <item>
      <title>Escaped summary</title>
      <guid>https://example.com/escaped</guid>
      <pubDate>Thu, 17 Dec 2026 09:30:00 -0500</pubDate>
      <description>&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;</description>
    </item>
    <item>
      <title>Plain text</title>
      <description>First paragraph.

Second &amp; last.</description>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">Atom Site</title>
  <entry>
    <title type="html">Atom &amp;amp; entry</title>
    <link rel="replies" href="https://atom.example/comments"/>
    <link rel="alternate" href="https://atom.example/post"/>
    <author><name>Grace</name></author>
    <published>2026-12-18T20:00:00Z</published>
    <updated>2026-12-18T21:00:00Z</updated>
    <summary>Summary only</summary>
    <content type="html">&lt;p&gt;Atom body&lt;/p&gt;</content>
  </entry>
</feed>`;

const RDF = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel><title>RDF Feed</title></channel>
  <item>
    <title>RDF item</title>
    <link>https://rdf.example/1</link>
    <dc:date>2026-12-18T12:00:00Z</dc:date>
    <description>RDF text</description>
  </item>
</rdf:RDF>`;

const JSON_FEED_1_1 = JSON.stringify({
  version: "https://jsonfeed.org/version/1.1",
  title: "JSON Blog",
  items: [
    {
      id: "1",
      url: "https://json.example/1",
      title: "HTML post",
      content_html: "<p>Rich <em>body</em></p>",
      content_text: "Rich body",
      date_published: "2026-12-18T10:00:00-06:00",
      authors: [{ name: "Ada" }],
    },
    {
      id: "https://json.example/2",
      content_text:
        "A short post without a title, which gets the start of its text instead.\n\nSecond.",
      date_modified: "2026-12-18T12:00:00Z",
    },
    { id: "3", external_url: "https://elsewhere.example/", title: 42, summary: "Linked" },
  ],
});

const JSON_FEED_1_0 = JSON.stringify({
  version: "https://jsonfeed.org/version/1",
  title: "Old JSON",
  author: { name: "Feed author" },
  items: [
    {
      id: "a",
      url: "https://old.example/a",
      title: "Old",
      content_html: "<p>x</p>",
      author: { name: "Grace" },
    },
  ],
});

describe("parseFeed", () => {
  it("reads JSON Feed 1.1", () => {
    const feed = parseFeed(JSON_FEED_1_1);
    expect(feed?.title).toBe("JSON Blog");
    const [rich, untitled, linked] = feed?.articles ?? [];
    expect(rich).toEqual({
      title: "HTML post",
      url: "https://json.example/1",
      author: "Ada",
      published: Date.parse("2026-12-18T16:00:00Z"),
      html: "<p>Rich <em>body</em></p>",
    });
    expect(untitled.title).toBe("A short post without a title, which gets the start of its…");
    expect(untitled.url).toBe("https://json.example/2");
    expect(untitled.published).toBe(Date.parse("2026-12-18T12:00:00Z"));
    expect(untitled.html).toBe(
      "<p>A short post without a title, which gets the start of its text instead.</p>\n<p>Second.</p>",
    );
    // A title of the wrong type is ignored, not fatal.
    expect(linked).toMatchObject({
      title: "Linked",
      url: "https://elsewhere.example/",
      published: null,
    });
  });

  it("reads JSON Feed 1.0 authors", () => {
    expect(parseFeed(JSON_FEED_1_0)?.articles[0].author).toBe("Grace");
  });

  it("returns null for JSON that isn't a feed", () => {
    expect(parseFeed('{"hello": "world"}')).toBeNull();
    expect(parseFeed("{not json")).toBeNull();
  });

  it("reads RSS 2.0 and prefers full content", () => {
    const feed = parseFeed(RSS);
    expect(feed?.title).toBe("Example Blog");
    expect(feed?.articles).toHaveLength(3);
    const [full, escaped, plain] = feed?.articles ?? [];
    expect(full).toMatchObject({
      title: "Full post",
      url: "https://example.com/full",
      author: "Ada",
      published: Date.parse("2026-12-18T15:00:00Z"),
      html: "<p>The <b>whole</b> post.</p>",
    });
    expect(escaped.url).toBe("https://example.com/escaped");
    expect(escaped.published).toBe(Date.parse("2026-12-17T14:30:00Z"));
    expect(escaped.html).toContain("<p>Hello &amp; welcome</p>");
    expect(plain.published).toBeNull();
    expect(plain.html).toBe("<p>First paragraph.</p>\n<p>Second &amp; last.</p>");
  });

  it("reads Atom and uses the alternate link", () => {
    const [entry] = parseFeed(ATOM)?.articles ?? [];
    expect(parseFeed(ATOM)?.title).toBe("Atom Site");
    expect(entry).toMatchObject({
      url: "https://atom.example/post",
      author: "Grace",
      published: Date.parse("2026-12-18T20:00:00Z"),
      html: "<p>Atom body</p>",
    });
  });

  it("reads RSS 1.0 (RDF)", () => {
    const feed = parseFeed(RDF);
    expect(feed?.title).toBe("RDF Feed");
    expect(feed?.articles[0]).toMatchObject({
      url: "https://rdf.example/1",
      published: Date.parse("2026-12-18T12:00:00Z"),
    });
  });

  it("returns null for a web page", () => {
    expect(parseFeed("<!doctype html><html><body>hi</body></html>")).toBeNull();
  });
});

describe("discoverFeedUrl", () => {
  it("finds the feed a page links to", () => {
    const html = `<html><head>
      <link rel="stylesheet" href="/style.css">
      <link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml">
    </head></html>`;
    expect(discoverFeedUrl(html, "https://blog.example/posts/")).toBe(
      "https://blog.example/feed.xml",
    );
  });

  it("finds a JSON Feed link", () => {
    const html = `<link rel="alternate" type="application/feed+json" href="https://blog.example/feed.json">`;
    expect(discoverFeedUrl(html, "https://blog.example/")).toBe("https://blog.example/feed.json");
  });

  it("returns null when there is no feed link", () => {
    expect(discoverFeedUrl("<html></html>", "https://blog.example/")).toBeNull();
  });
});
