// Cleans the HTML of a feed article so that a Kindle can show it as a
// reflowable book.
//
// Amazon changes an EPUB to a fixed layout (error E016, "similar to PDF") if
// it finds things that can't reflow: audio, video, SVG, math and complex
// layout. Web articles have many of these, so this keeps only a small set of
// text elements and attributes, and removes all the rest. Links are removed
// too (their text stays), because nobody follows them on the Kindle.
//
// Emails (newsletters) use tables for their layout. For an email, all tables
// are removed and their text stays, so it reads as one column.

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
  "title",
  "track",
  "video",
]);

// Elements to keep. Other elements (span, section, picture, custom elements
// and so on) are removed, but their contents stay.
const KEEP = new Set([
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
  ["img", ["src", "alt"]],
  ["td", ["colspan", "rowspan"]],
  ["th", ["colspan", "rowspan"]],
  ["ol", ["start"]],
]);

interface Options {
  // The URL that relative links start from. Null if there is none.
  base: string | null;
  // True for an email, where tables are only layout.
  email: boolean;
}

// Content that a reader can't see, such as the preview text at the top of an
// email. Do this before the style attribute is removed.
function isHidden(element: Element): boolean {
  if (element.attrs.some((attr) => attr.name === "hidden")) {
    return true;
  }
  const style = (attribute(element, "style") ?? "").toLowerCase().replaceAll(/\s/g, "");
  return (
    style.includes("display:none") ||
    style.includes("visibility:hidden") ||
    style.includes("mso-hide:all")
  );
}

// Emails use very small images to record that the email was opened.
function isTrackingPixel(element: Element): boolean {
  const size = (name: string) => {
    const value = attribute(element, name);
    return value === undefined ? null : Number.parseInt(value, 10);
  };
  const width = size("width");
  const height = size("height");
  return (width !== null && width <= 2) || (height !== null && height <= 2);
}

// The parts of a layout table. In an email, a cell becomes a <div> so that its
// text keeps its own block, and the other parts are removed.
const LAYOUT_UNWRAP = new Set(["table", "tbody", "thead", "tfoot", "tr", "caption", "center"]);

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
function cleanElement(element: Element, options: Options): Array<ChildNode> {
  const tag = element.tagName;
  if (REMOVE.has(tag) || isHidden(element)) {
    return [];
  }
  if (tag === "img" && isTrackingPixel(element)) {
    return [];
  }
  element.childNodes = cleanNodes(element.childNodes, options, element);
  if (options.email && LAYOUT_UNWRAP.has(tag)) {
    return element.childNodes;
  }
  if (tag === "table") {
    return cleanTable(element);
  }
  if (TO_DIV.has(tag) || (options.email && (tag === "td" || tag === "th"))) {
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
    const src = absolute(source, options.base);
    if (!src) {
      return [];
    }
    element.attrs = [
      { name: "src", value: src },
      { name: "alt", value: attribute(element, "alt") ?? "" },
    ];
    return [element];
  }

  element.attrs = kept;
  return [element];
}

// Tables larger than this become lists. Amazon changes a book with large or
// complex tables to a fixed layout (error E016).
const MAX_TABLE_COLUMNS = 4;
const MAX_TABLE_ROWS = 12;

function children(element: Element): Array<Element> {
  return element.childNodes.filter((node): node is Element => "tagName" in node);
}

function textOf(node: ChildNode): string {
  if (node.nodeName === "#text" && "value" in node) {
    return node.value;
  }
  // A <br> in a cell separates lines, so keep a space there.
  if ("tagName" in node && node.tagName === "br") {
    return " ";
  }
  return "childNodes" in node ? node.childNodes.map(textOf).join("") : "";
}

function cellText(cell: Element): string {
  return textOf(cell).replaceAll(/\s+/g, " ").trim();
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// Keeps a small table as it is. A large table becomes a list with one item
// for each row, such as "Rule: Block; Action: Log".
function cleanTable(table: Element): Array<ChildNode> {
  const rows: Array<Element> = [];
  for (const child of children(table)) {
    if (child.tagName === "tr") {
      rows.push(child);
    } else if (["thead", "tbody", "tfoot"].includes(child.tagName)) {
      rows.push(...children(child).filter((row) => row.tagName === "tr"));
    }
  }
  const cells = rows.map((row) =>
    children(row).filter((cell) => ["td", "th"].includes(cell.tagName)),
  );
  const columns = Math.max(0, ...cells.map((row) => row.length));
  if (columns <= MAX_TABLE_COLUMNS && rows.length <= MAX_TABLE_ROWS) {
    table.attrs = [];
    return [table];
  }

  // The first row is the header if all of its cells are <th>.
  const first = cells[0] ?? [];
  const hasHeader = first.length > 0 && first.every((cell) => cell.tagName === "th");
  const headers = hasHeader ? first.map(cellText) : [];
  const items = (hasHeader ? cells.slice(1) : cells)
    .map((row) =>
      row
        .map((cell, index) => {
          const value = escapeHtml(cellText(cell));
          const header = headers[index];
          return header ? `<strong>${escapeHtml(header)}:</strong> ${value}` : value;
        })
        .filter((part) => !part.endsWith(":</strong> ") && part !== "")
        .join("; "),
    )
    .filter((item) => item !== "")
    .map((item) => `<li>${item}</li>`)
    .join("");
  return items ? parseFragment(`<ul>${items}</ul>`).childNodes : [];
}

function cleanNodes(
  nodes: Array<ChildNode>,
  options: Options,
  parent: Element | null,
): Array<ChildNode> {
  const result: Array<ChildNode> = [];
  for (const node of nodes) {
    if (node.nodeName === "#comment") {
      continue;
    }
    if ("tagName" in node) {
      for (const replacement of cleanElement(node, options)) {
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

// Returns clean HTML for the article. Relative image URLs are made absolute
// with `base`, the article's own URL.
export function cleanArticleHtml(html: string, base: string | null): string {
  const fragment = parseFragment(html);
  fragment.childNodes = cleanNodes(fragment.childNodes, { base, email: false }, null);
  return serialize(fragment);
}

// Returns clean HTML for an email, such as a newsletter.
export function cleanEmailHtml(html: string): string {
  const fragment = parseFragment(html);
  fragment.childNodes = cleanNodes(fragment.childNodes, { base: null, email: true }, null);
  return serialize(fragment);
}
