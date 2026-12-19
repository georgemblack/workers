import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import worker, { NewspaperService } from "./index";
import { testDb } from "./test-db";

const FEED = `<rss><channel><title>Example Blog</title><item><title>Hi</title></item></channel></rss>`;
const PAGE = `<html><head><link rel="alternate" type="application/atom+xml" href="/atom.xml"></head></html>`;

let env: Cloudflare.Env;
let sendCalls = 0;

// Email Sending fails the way it does for a sender that isn't allowed.
const fakeEmail = {
  send: () => {
    sendCalls++;
    return Promise.reject(
      Object.assign(new Error("Sender not allowed"), { code: "E_SENDER_NOT_VERIFIED" }),
    );
  },
};

function call(
  path: string,
  init?: RequestInit,
  overrides: Record<string, string | undefined> = {},
) {
  const request = new Request(`https://newspaper.example${path}`, init);
  return worker.fetch(request, { ...env, ...overrides });
}

function post(url: string) {
  return call("/api/feeds", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

beforeEach(() => {
  // The tests use only the bindings the API reads.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions
  env = { DB: testDb(), EMAIL: fakeEmail, LOCAL_DEV: "true" } as unknown as Cloudflare.Env;
  sendCalls = 0;
  vi.stubGlobal("fetch", (input: string) => {
    const bodies = new Map(
      Object.entries({
        "https://blog.example/feed.xml": FEED,
        "https://site.example/": PAGE,
        "https://site.example/atom.xml": `<feed xmlns="http://www.w3.org/2005/Atom"><title>Site</title></feed>`,
      }),
    );
    return Promise.resolve(
      bodies.has(input)
        ? new Response(bodies.get(input))
        : new Response("missing", { status: 404 }),
    );
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("feeds API", () => {
  it("adds, lists and removes feeds", async () => {
    const added = await post("https://blog.example/feed.xml");
    expect(added.status).toBe(201);
    expect(await added.json()).toMatchObject({ feed: { id: 1, title: "Example Blog" } });

    // A website without a scheme: the worker finds the feed the page links to.
    const discovered = await post("site.example");
    expect(await discovered.json()).toMatchObject({
      feed: { url: "https://site.example/atom.xml", title: "Site" },
    });

    const list = await call("/api/feeds");
    const body: unknown = await list.json();
    expect(body).toMatchObject({ feeds: [{ title: "Example Blog" }, { title: "Site" }] });

    const rename = (id: number, title: string) =>
      call(`/api/feeds/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title }),
      });
    expect(await (await rename(1, "  My blog  ")).json()).toMatchObject({
      feed: { id: 1, title: "My blog" },
    });
    expect((await rename(1, "  ")).status).toBe(400);
    expect((await rename(99, "x")).status).toBe(404);

    expect((await call("/api/feeds/1", { method: "DELETE" })).status).toBe(200);
    expect((await call("/api/feeds/1", { method: "DELETE" })).status).toBe(404);
  });

  it("refuses duplicates and things that aren't feeds", async () => {
    await post("https://blog.example/feed.xml");
    const duplicate = await post("https://blog.example/feed.xml");
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: 'You already have "Example Blog".' });

    const missing = await post("https://nothing.example/");
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "Couldn't load that URL (HTTP 404)." });
  });
});

describe("send now", () => {
  it("says there is nothing to send without new articles", async () => {
    await post("https://blog.example/feed.xml");
    const response = await call("/api/publish", { method: "POST" });
    expect(await response.json()).toEqual({ articles: 0, sent: false });
  });

  it("shows why sending failed", async () => {
    const fresh = `<rss><channel><title>Fresh</title><item><title>New</title><pubDate>${new Date().toUTCString()}</pubDate><description>Hi</description></item></channel></rss>`;
    vi.stubGlobal("fetch", (input: string) =>
      Promise.resolve(
        input === "https://fresh.example/feed"
          ? new Response(fresh)
          : new Response("", { status: 404 }),
      ),
    );
    await post("https://fresh.example/feed");
    const response = await call(
      "/api/publish",
      { method: "POST" },
      {
        SEND_ENABLED: "true",
        SENDER_EMAIL: "a@example.com",
        KINDLE_EMAIL: "b@example.com",
      },
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "Couldn't send: Sender not allowed (E_SENDER_NOT_VERIFIED)",
    });
    expect(sendCalls).toBe(1);
  });
});

// The RPC entrypoint, as the mailman worker sees it. It doesn't use its context.
function service() {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return new NewspaperService({} as ExecutionContext, env);
}

function addEmail(id: string, html = "<p>Body</p>") {
  return service().addEmail({
    id,
    sender: "The Dispatch",
    subject: `Issue ${id}`,
    html,
    text: "",
    receivedAt: Date.parse("2026-12-19T12:00:00Z"),
  });
}

describe("emails from mailman", () => {
  it("stores each email one time and lists it", async () => {
    expect(await addEmail("m1")).toBe(true);
    expect(await addEmail("m1")).toBe(false);
    const response = await call("/api/emails");
    expect(await response.json()).toEqual({
      emails: [
        {
          id: "m1",
          sender: "The Dispatch",
          subject: "Issue m1",
          received_at: Date.parse("2026-12-19T12:00:00Z"),
        },
      ],
    });
  });

  it("refuses emails that are not complete", async () => {
    await expect(service().addEmail({ id: "m1" })).rejects.toThrow();
  });

  it("uses the plain text when there is no HTML", async () => {
    await service().addEmail({
      id: "m2",
      sender: "",
      subject: "",
      html: "",
      text: "One\n\nTwo",
      receivedAt: 1,
    });
    const row = await env.DB.prepare("SELECT * FROM emails").first();
    expect(row).toMatchObject({
      sender: "Email",
      subject: "Untitled",
      html: "<p>One</p>\n<p>Two</p>",
    });
  });

  it("removes an email from the UI", async () => {
    await addEmail("m1");
    expect((await call("/api/emails/m1", { method: "DELETE" })).status).toBe(200);
    expect(await (await call("/api/emails")).json()).toEqual({ emails: [] });
  });

  it("puts emails in the newspaper, then deletes them", async () => {
    await addEmail("m1");
    const sent: Array<{ subject: string }> = [];
    const request = new Request("https://newspaper.example/api/publish", { method: "POST" });
    const response = await worker.fetch(request, {
      ...env,
      EMAIL: {
        send: (message: { subject: string }) => {
          sent.push(message);
          return Promise.resolve({ messageId: "x" });
        },
      },
      SEND_ENABLED: "true",
      SENDER_EMAIL: "a@example.com",
      KINDLE_EMAIL: "b@example.com",
    });
    expect(await response.json()).toEqual({ articles: 1, sent: true });
    expect(sent).toHaveLength(1);
    expect(await (await call("/api/emails")).json()).toEqual({ emails: [] });
  });

  it("keeps emails when the newspaper isn't sent", async () => {
    await addEmail("m1");
    const response = await call("/api/publish", { method: "POST" }, { SEND_ENABLED: "false" });
    expect(await response.json()).toEqual({ articles: 1, sent: false });
    expect(await (await call("/api/emails")).json()).toMatchObject({ emails: [{ id: "m1" }] });
  });
});

describe("Access check", () => {
  it("refuses requests until the Access app exists", async () => {
    const response = await call("/api/feeds", undefined, { LOCAL_DEV: undefined });
    expect(response.status).toBe(503);
  });

  it("refuses requests without a valid Access token", async () => {
    const overrides = { LOCAL_DEV: undefined, ACCESS_AUD: "aud" };
    expect((await call("/api/feeds", undefined, overrides)).status).toBe(403);
    const forged = await call(
      "/api/feeds",
      { headers: { "cf-access-jwt-assertion": "not.a.jwt" } },
      overrides,
    );
    expect(forged.status).toBe(403);
  });
});
