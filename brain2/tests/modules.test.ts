import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { z } from "zod";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { Store } from "../src/store";
import type { SQL } from "../src/store";
import { createRegistry, modules, registry } from "../src/modules";
import type { Module } from "../src/modules/types";
import { toolsFor } from "../src/tools";
import type { ToolContext } from "../src/tools";
import { localTime, sections } from "../src/prompt";

function openStore(reg = registry) {
  const db = new DatabaseSync(":memory:");
  const sql: SQL = {
    exec(query, ...bindings) {
      let rows: Array<any> = [];
      for (const statement of query.split(";").filter((p) => p.trim())) {
        const prepared = db.prepare(statement);
        rows = prepared.columns().length
          ? prepared.all(...bindings).map((row) => ({ ...row }))
          : (prepared.run(...bindings), []);
      }
      return {
        [Symbol.iterator]: () => rows.values(),
        toArray: () => rows,
      } as any;
    },
  };
  return new Store(sql, (fn) => fn(), reg);
}
const context = (
  reg: ToolContext["registry"] = registry,
  store = openStore(reg),
): ToolContext => ({
  store,
  registry: reg,
  currentSource: async () => undefined,
  afterWrite: async () => {},
});
const module = (id: string, types: Module["types"]): Module => ({
  id,
  title: null,
  types,
  instructions: "",
  index: () => null,
});
const plain = {
  props: z.object({}),
  statuses: ["open"] as const,
  links: {},
  describe: "A thing.",
};

it("refuses duplicate type names and links to unknown types", () => {
  expect(() =>
    createRegistry([
      module("a", { thing: plain }),
      module("b", { thing: plain }),
    ]),
  ).toThrow(/defined twice/);
  expect(() =>
    createRegistry([
      module("a", {
        thing: { ...plain, links: { owner: { to: ["ghost"], many: false } } },
      }),
    ]),
  ).toThrow(/unknown type "ghost"/);
});

it("generates the expected tools and schemas", () => {
  const tools = toolsFor(context());
  expect(tools.map((t) => t.name)).toEqual([
    "search",
    "get",
    "list",
    "add_entry",
    "update_entry",
    "merge",
    "create_note",
    "update_note",
    "update_profile",
    "create_task",
    "update_task",
    "create_area",
    "update_area",
    "create_person",
    "update_person",
    "create_group",
    "update_group",
    "create_followup",
    "update_followup",
  ]);
  // Schema changes should show up in review.
  expect(
    Object.fromEntries(tools.map((t) => [t.name, t.parameters])),
  ).toMatchSnapshot();
});

it("lets the model clear nullable fields and has Pi reject wrong types", () => {
  const reg = createRegistry([
    module("x", {
      reminder: {
        ...plain,
        props: z.object({
          due: z.iso.date().nullable().default(null),
          tags: z.array(z.string()).default([]),
        }),
        links: { about: { to: ["reminder"], many: true } },
      },
    }),
  ]);
  const tools = toolsFor(context(reg));
  const update = tools.find((t) => t.name === "update_reminder")!;
  const create = tools.find((t) => t.name === "create_reminder")!;
  const call = (args: object, tool = update) =>
    validateToolArguments(tool, {
      type: "toolCall",
      id: "c1",
      name: tool.name,
      arguments: args,
    } as any);
  expect(call({ id: "r1", version: 1, due: null })).toEqual({
    id: "r1",
    version: 1,
    due: null,
  });
  expect(
    call({ title: "Call the dentist", due: "2026-12-01" }, create),
  ).toMatchObject({
    due: "2026-12-01",
  });
  expect(() => call({ id: "r1", version: 1, tags: { a: 1 } })).toThrow(
    /Validation failed/,
  );
  expect(() => call({ version: 1 })).toThrow(/Validation failed/);
  expect(() =>
    call({ title: "x", links: { about: "r1-not-a-list" } }, create),
  ).toThrow(/Validation failed/);
  expect(() => call({ title: "x", status: "maybe" }, create)).toThrow(
    /Validation failed/,
  );
});

it("keeps the assembled prompt under 40,000 characters with 300 notes", async () => {
  const store = openStore();
  store.capture("m1", { text: "Renew passport", source: "chat", refs: [] });
  for (let i = 0; i < 300; i++) {
    store.saveNode({
      intent: "create",
      type: "note",
      patch: {
        title: `Note ${i}: where the spare keys and the garage code are kept`,
        body: "x".repeat(500),
      },
      expectedVersion: 0,
      sourceId: "m1",
      mutationId: `m-${i}`,
    });
  }
  const rendered = sections(store, modules, {
    TIMEZONE: "America/Chicago",
  }).map((s) => s.render());
  const text = rendered.join("\n");
  expect(text).toContain("Today: ");
  expect(text).toContain("(empty)");
  expect(text.length).toBeLessThan(40_000);
  // The note index is capped at 100 titles.
  expect(text.match(/garage code/g)).toHaveLength(100);
});

it("gives message times in the user's own timezone", () => {
  // 03:14 UTC on Nov 20 is still the evening of Nov 19 in Chicago.
  expect(localTime("2026-11-20T03:14:00.000Z", "America/Chicago")).toBe(
    "2026-11-19 21:14 (Thursday)",
  );
});
