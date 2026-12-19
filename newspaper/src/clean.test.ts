import { describe, expect, it } from "vite-plus/test";
import { cleanArticleHtml, cleanEmailHtml } from "./clean";

const BASE = "https://blog.example/posts/1";

describe("cleanArticleHtml", () => {
  it("removes media that stops a Kindle from reflowing", () => {
    const html = [
      // Daring Fireball's podcast player has no closing tag.
      '<p>Listen: <audio\n    src = "https://cdn.example/show.mp3" controls preload="none"></p>',
      '<video src="v.mp4"><source src="v.webm"><p>No video</p></video>',
      '<h2>Title<svg width="16" height="16" viewBox="0 0 24 24"><path d="M0"/></svg></h2>',
      "<math><mi>x</mi></math>",
      '<iframe src="https://youtube.example/embed"></iframe>',
      "<script>alert(1)</script><style>p{}</style><!-- note -->",
    ].join("");
    expect(cleanArticleHtml(html, BASE)).toBe("<p>Listen: </p><h2>Title</h2>");
  });

  it("removes styles and layout attributes", () => {
    const html =
      '<table style="width: 100%" class="x"><tbody><tr><td colspan="2" width="50" style="color:red">A</td></tr></tbody></table>' +
      '<div tabindex="-1" class="heading-wrapper"><h4 id="x" data-a="1">Head</h4></div>' +
      '<p style="padding-top: 1.5em" align="center">Text</p>';
    expect(cleanArticleHtml(html, BASE)).toBe(
      '<table><tbody><tr><td colspan="2">A</td></tr></tbody></table><div><h4>Head</h4></div><p>Text</p>',
    );
  });

  it("keeps the contents of unknown and inline wrapper elements", () => {
    const html =
      '<section><span class="line"><span style="color:#f00">const</span> x</span></section><custom-el>Hi</custom-el>';
    expect(cleanArticleHtml(html, BASE)).toBe("<div>const x</div>Hi");
  });

  it("removes links but keeps their text, and makes images absolute", () => {
    const html =
      '<a href="/about" target="_blank" rel="x">About</a> <a href="#top">top</a> <a href="javascript:alert(1)">bad</a>' +
      '<img src="/a.png" width="800" height="600" alt="A" class="wide">' +
      '<img src="data:image/gif;base64,R0lGOD" data-src="https://cdn.example/lazy.jpg">' +
      '<img src="data:image/png;base64,AAAA">' +
      '<picture><source srcset="b.avif"><img src="b.jpg"></picture>';
    expect(cleanArticleHtml(html, BASE)).toBe(
      "About top bad" +
        '<img src="https://blog.example/a.png" alt="A">' +
        '<img src="https://cdn.example/lazy.jpg" alt="">' +
        '<img src="https://blog.example/posts/b.jpg" alt="">',
    );
  });

  it("keeps text formatting and code", () => {
    const html =
      '<blockquote><p><strong>Bold</strong> and <em>italic</em></p></blockquote><pre><code class="lang-js">a &lt; b</code></pre><ul><li>One</li></ul>';
    expect(cleanArticleHtml(html, null)).toBe(
      "<blockquote><p><strong>Bold</strong> and <em>italic</em></p></blockquote><pre><code>a &lt; b</code></pre><ul><li>One</li></ul>",
    );
  });

  it("keeps small tables", () => {
    const html = "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>";
    expect(cleanArticleHtml(html, null)).toBe(
      "<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>",
    );
  });

  it("makes wide tables into lists", () => {
    const header =
      "<tr><th>Ruleset</th><th>Rule ID</th><th>Description</th><th>Old</th><th>New</th></tr>";
    const html =
      `<table><thead>${header}</thead><tbody>` +
      "<tr><td>Managed</td><td><code>abc</code></td><td>CVE &lt;1&gt;</td><td>Log</td><td>Block</td></tr>" +
      "<tr><td>Managed</td><td>def</td><td></td><td>N/A</td><td>Block<br>now</td></tr>" +
      "</tbody></table>";
    expect(cleanArticleHtml(html, null)).toBe(
      "<ul>" +
        "<li><strong>Ruleset:</strong> Managed; <strong>Rule ID:</strong> abc; <strong>Description:</strong> CVE &lt;1&gt;; <strong>Old:</strong> Log; <strong>New:</strong> Block</li>" +
        "<li><strong>Ruleset:</strong> Managed; <strong>Rule ID:</strong> def; <strong>Old:</strong> N/A; <strong>New:</strong> Block now</li>" +
        "</ul>",
    );
  });

  it("makes long tables without a header into lists", () => {
    const rows = Array.from({ length: 13 }, (_, i) => `<tr><td>Row ${i}</td><td>x</td></tr>`).join(
      "",
    );
    const result = cleanArticleHtml(`<table>${rows}</table>`, null);
    expect(result.startsWith("<ul><li>Row 0; x</li>")).toBe(true);
    expect(result.match(/<li>/g)).toHaveLength(13);
  });
});

describe("cleanEmailHtml", () => {
  it("removes layout tables, hidden text and tracking images", () => {
    const html =
      "<html><head><title>Issue</title><style>p{}</style></head><body>" +
      '<div style="display: none; max-height: 0">Preview text</div>' +
      '<center><table width="600"><tr><td><h1>Big news</h1></td></tr>' +
      "<tr><td><p>First</p></td><td><p>Second</p></td></tr></table></center>" +
      '<img src="https://track.example/open.gif" width="1" height="1">' +
      '<img src="https://cdn.example/photo.jpg" width="600" alt="Photo">' +
      "</body></html>";
    expect(cleanEmailHtml(html)).toBe(
      "<div><h1>Big news</h1></div><div><p>First</p></div><div><p>Second</p></div>" +
        '<img src="https://cdn.example/photo.jpg" alt="Photo">',
    );
  });
});
