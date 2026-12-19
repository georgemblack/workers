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

describe("parseFeed", () => {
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

  it("returns null when there is no feed link", () => {
    expect(discoverFeedUrl("<html></html>", "https://blog.example/")).toBeNull();
  });
});
