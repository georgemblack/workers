import { unzipSync, strFromU8 } from "fflate";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  buildEdition,
  chicagoDate,
  chicagoHour,
  chicagoLongDate,
  collectStories,
  keepImage,
  storyChapter,
} from "./newspaper";
import type { Story } from "./newspaper";

afterEach(() => {
  vi.unstubAllGlobals();
});

// The long date at noon in Chicago on a given day.
function day(iso: string): string {
  return chicagoLongDate(Date.parse(`${iso}T18:00:00Z`));
}

describe("Chicago time", () => {
  it("is 5 PM at 23:00 UTC in winter and 22:00 UTC in summer", () => {
    expect(chicagoHour(Date.parse("2026-12-19T23:00:00Z"))).toBe(17);
    expect(chicagoHour(Date.parse("2026-12-19T22:00:00Z"))).toBe(16);
    expect(chicagoHour(Date.parse("2026-07-01T22:00:00Z"))).toBe(17);
    expect(chicagoHour(Date.parse("2026-07-01T23:00:00Z"))).toBe(18);
  });

  it("uses the Chicago date", () => {
    expect(chicagoDate(Date.parse("2026-12-20T03:00:00Z"))).toBe("2026-12-19");
    expect(chicagoLongDate(Date.parse("2026-12-20T03:00:00Z"))).toBe("Dec 19th, 2026");
  });

  it("uses the right ordinal for each day", () => {
    expect(day("2026-01-01")).toBe("Jan 1st, 2026");
    expect(day("2026-01-02")).toBe("Jan 2nd, 2026");
    expect(day("2026-01-03")).toBe("Jan 3rd, 2026");
    expect(day("2026-01-08")).toBe("Jan 8th, 2026");
    expect(day("2026-01-11")).toBe("Jan 11th, 2026");
    expect(day("2026-01-12")).toBe("Jan 12th, 2026");
    expect(day("2026-01-13")).toBe("Jan 13th, 2026");
    expect(day("2026-01-21")).toBe("Jan 21st, 2026");
    expect(day("2026-01-22")).toBe("Jan 22nd, 2026");
    expect(day("2026-01-23")).toBe("Jan 23rd, 2026");
    expect(day("2026-01-31")).toBe("Jan 31st, 2026");
  });
});

const NOW = Date.parse("2026-12-19T23:00:00Z");
const HOUR = 60 * 60 * 1000;

function rss(items: Array<{ title: string; hoursAgo: number }>): string {
  return `<rss><channel><title>Feed</title>${items
    .map(
      (item) =>
        `<item><title>${item.title}</title><link>https://x.example/${item.title}</link><pubDate>${new Date(
          NOW - item.hoursAgo * HOUR,
        ).toUTCString()}</pubDate><description>&lt;p&gt;${item.title}&lt;/p&gt;</description></item>`,
    )
    .join("")}</channel></rss>`;
}

describe("collectStories", () => {
  it("keeps the last 24 hours, oldest first, and skips broken feeds", async () => {
    const bodies = new Map(
      Object.entries({
        "https://a.example/feed": rss([
          { title: "new", hoursAgo: 1 },
          { title: "older", hoursAgo: 23 },
          { title: "stale", hoursAgo: 25 },
          { title: "future", hoursAgo: -2 },
        ]),
      }),
    );
    vi.stubGlobal("fetch", (input: string) =>
      Promise.resolve(
        bodies.has(input) ? new Response(bodies.get(input)) : new Response("gone", { status: 500 }),
      ),
    );
    const stories = await collectStories(
      [
        { id: 1, url: "https://a.example/feed", title: "A", created_at: 0 },
        { id: 2, url: "https://broken.example/feed", title: "Broken", created_at: 0 },
      ],
      NOW,
    );
    expect(stories.map((story) => story.title)).toEqual(["older", "new"]);
    expect(stories[0].feed).toBe("A");
  });
});

describe("storyChapter", () => {
  it("adds a byline, removes scripts and links, and makes image URLs absolute", () => {
    const chapter = storyChapter({
      feed: "Blog",
      title: "Post",
      url: "https://blog.example/posts/1",
      author: "Ada <Lovelace>",
      published: NOW,
      html: '<p>Hi<script>alert(1)</script></p><img src="/a.png"><a href="#top">top</a>',
    });
    expect(chapter.title).toBe("Post");
    expect(chapter.html).toContain("Blog · Ada &lt;Lovelace&gt; · Dec 19, 5:00 PM");
    expect(chapter.html).not.toContain("script");
    expect(chapter.html).toContain('src="https://blog.example/a.png"');
    expect(chapter.html).toContain("top");
    expect(chapter.html).not.toContain("<a");
  });
});

describe("buildEdition", () => {
  it("makes one EPUB named for the day", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("nope", { status: 404 })));
    const stories: Array<Story> = [
      { feed: "A", title: "One", url: null, author: null, published: NOW, html: "<p>One</p>" },
      { feed: "B", title: "Two", url: null, author: null, published: NOW, html: "<p>Two</p>" },
    ];
    const edition = await buildEdition(stories, NOW);
    expect(edition.title).toBe("Newspaper Dec 19th, 2026");
    expect(edition.filename).toBe("Newspaper Dec 19th, 2026.epub");
    const files = unzipSync(edition.epub);
    expect(strFromU8(files.mimetype)).toBe("application/epub+zip");
    const opf = Object.entries(files).find(([name]) => name.endsWith(".opf"));
    expect(opf && strFromU8(opf[1])).toContain("Newspaper Dec 19th, 2026");
  });
});

describe("keepImage", () => {
  const data = new Uint8Array([1, 2, 3]);
  it("keeps JPEG, PNG and GIF only", () => {
    expect(keepImage({ data, mime: "image/jpeg" })).not.toBeNull();
    expect(keepImage({ data, mime: "image/png; charset=binary" })).not.toBeNull();
    expect(keepImage({ data, mime: "image/gif" })).not.toBeNull();
    expect(keepImage({ data, mime: "image/svg+xml" })).toBeNull();
    expect(keepImage({ data, mime: "image/webp" })).toBeNull();
  });

  it("drops images that are too large", () => {
    expect(keepImage({ data: new Uint8Array(1_500_001), mime: "image/jpeg" })).toBeNull();
  });
});
