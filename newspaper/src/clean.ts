// Cleans the HTML of a feed article so that a Kindle can show it as a
// reflowable book.
//
// Amazon changes an EPUB to a fixed layout (error E016, "similar to PDF") if
// it finds things that can't reflow: audio, video, SVG, math and complex
// layout. Web articles have many of these, so this keeps only a small set of
// text elements and attributes, and removes all the rest.

import { parseFragment, serialize } from "parse5";
import type { DefaultTreeAdapterMap } from "parse5";

type ChildNode = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];

// Elements to remove with all of their contents.
const REMOVE = new Set([
  "audio",
  "button",
  "canvas",
  "embed",
  "form",
  "iframe",
  "input",
  "link",
  "map",
  "math",
  "meta",
  "nav",
  "noscript",
  "object",
  "script",
  "select",
  "source",
  "style",
  "svg",
  "template",
  "textarea",
  "track",
  "video",
]);

// Elements to keep. Other elements (span, section, picture, custom elements
// and so on) are removed, but their contents stay.
const KEEP = new Set([
  "a",
  "abbr",
  "b",
  "blockquote",
  "br",
  "caption",
  "cite",
  "code",
  "dd",
  "del",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "mark",
  "ol",
  "p",
  "pre",
  "q",
  "s",
  "samp",
  "small",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
]);

// Block elements that become a <div>, so the text keeps its paragraphs.
const TO_DIV = new Set([
  "article",
  "aside",
  "details",
  "footer",
  "header",
  "main",
  "section",
  "summary",
]);

// The only attributes that stay, for each element. All others (style, class,
// width, height, data-*, and so on) are removed.
const ATTRIBUTES = new Map([
  ["a", ["href"]],
  ["img", ["src", "alt"]],
  ["td", ["colspan", "rowspan"]],
  ["th", ["colspan", "rowspan"]],
  ["ol", ["start"]],
]);

function absolute(value: string, base: string | null): string | null {
  try {
    const url = base ? new URL(value, base) : new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function attribute(element: Element, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

// Cleans one element. Returns the nodes to put in its place: the element, its
// children only, or nothing.
function cleanElement(element: Element, base: string | null): Array<ChildNode> {
  const tag = element.tagName;
  if (REMOVE.has(tag)) {
    return [];
  }
  element.childNodes = cleanNodes(element.childNodes, base, element);
  if (TO_DIV.has(tag)) {
    element.tagName = "div";
    element.nodeName = "div";
  } else if (!KEEP.has(element.tagName)) {
    return element.childNodes;
  }

  const allowed = ATTRIBUTES.get(element.tagName) ?? [];
  const kept = element.attrs.filter((attr) => allowed.includes(attr.name));

  if (element.tagName === "img") {
    // Pages that load images late put the real URL in data-src.
    const source = attribute(element, "data-src") ?? attribute(element, "src") ?? "";
    const src = absolute(source, base);
    if (!src) {
      return [];
    }
    element.attrs = [
      { name: "src", value: src },
      { name: "alt", value: attribute(element, "alt") ?? "" },
    ];
    return [element];
  }

  if (element.tagName === "a") {
    const href = attribute(element, "href") ?? "";
    // Links within the original page don't work in the book.
    const target = href.startsWith("#") ? null : absolute(href, base);
    element.attrs = target ? [{ name: "href", value: target }] : [];
    return [element];
  }

  element.attrs = kept;
  return [element];
}

function cleanNodes(
  nodes: Array<ChildNode>,
  base: string | null,
  parent: Element | null,
): Array<ChildNode> {
  const result: Array<ChildNode> = [];
  for (const node of nodes) {
    if (node.nodeName === "#comment") {
      continue;
    }
    if ("tagName" in node) {
      for (const replacement of cleanElement(node, base)) {
        if (parent) {
          replacement.parentNode = parent;
        }
        result.push(replacement);
      }
    } else {
      result.push(node);
    }
  }
  return result;
}

// Returns clean HTML for the article. Relative links and image URLs are made
// absolute with `base`, the article's own URL.
export function cleanArticleHtml(html: string, base: string | null): string {
  const fragment = parseFragment(html);
  fragment.childNodes = cleanNodes(fragment.childNodes, base, null);
  return serialize(fragment);
}
