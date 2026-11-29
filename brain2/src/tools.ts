import { z } from "zod";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import type { Store } from "./store";
import type { NodeType, TypeRegistry } from "./modules/types";
import type { LinkedNode, NodeRecord } from "./shared/contracts";
import type { NodePatch } from "./store";

export type ToolContext = {
  store: Store;
  registry: TypeRegistry & { names: Array<string> };
  /** ID of the message whose run made this call, if any. */
  currentSource(): Promise<string | undefined>;
  /** Called after every successful write. */
  afterWrite(): Promise<void>;
};
/** JSON Schema for a tool's parameters, in the form Pi validates against. */
export function toSchema(schema: z.ZodType) {
  const json = z.toJSONSchema(schema, { io: "input" });
  delete json.$schema;
  return json;
}

/** Zod enums need at least one value. */
function nonEmpty(values: ReadonlyArray<string>): [string, ...Array<string>] {
  const [first, ...rest] = values;
  if (first === undefined) {
    throw new Error("Expected at least one value");
  }
  return [first, ...rest];
}

const output = (value: unknown) => ({
  output: [{ type: "text" as const, text: JSON.stringify(value) }],
});
// Tool errors go back to the model as data so it can correct itself.
const failure = (error: unknown) =>
  output({ error: error instanceof Error ? error.message : "Request failed" });

function tool<Parameters extends z.ZodObject>(
  name: string,
  description: string,
  parameters: Parameters,
  run: (
    args: z.input<Parameters>,
    mutationId: string,
  ) => Promise<object> | object,
  write: boolean,
): ToolRegistration {
  const registration: ToolRegistration = {
    name,
    description,
    parameters: toSchema(parameters),
    replay: "safe",
    execute: async (args, api) => {
      try {
        // Pi checks the arguments against the parameters' JSON Schema before calling this.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        const input = args as z.input<Parameters>;
        // Stable across reruns of the same call, so a replay is recognized.
        return output(await run(input, `${api.conversationId}:${api.callId}`));
      } catch (error) {
        return failure(error);
      }
    },
  };
  return write
    ? { ...registration, executionMode: "sequential" }
    : registration;
}

const id = z
  .string()
  .describe("A record ID from an index, search, get or list");
const ids = z.array(z.string()).describe("Record IDs");
const date = z.iso.date().describe("YYYY-MM-DD");

export function linked(
  store: Store,
  rel: string,
  nodeId: string,
): LinkedNode | null {
  const node = store.getNode(nodeId);
  return node
    ? {
        rel,
        id: node.id,
        type: node.type,
        title: node.title,
        status: node.status,
      }
    : null;
}

/** A node with its links in both directions and its entries. */
export function nodeDetail(store: Store, nodeId: string, timelineLimit = 100) {
  const node = store.getNode(nodeId);
  if (!node) {
    return null;
  }
  // Entries on groups the node belongs to (such as a household) show too.
  const groups = node.links.member_of ?? [];
  const { facts, timeline } = store.entriesFor([node.id, ...groups], {
    limit: timelineLimit,
  });
  return {
    node,
    linked: Object.entries(node.links)
      .flatMap(([rel, targets]) => targets.map((t) => linked(store, rel, t)))
      .filter((link): link is LinkedNode => !!link),
    backlinks: store.backlinks(node.id).map(({ rel, node: from }) => ({
      rel,
      id: from.id,
      type: from.type,
      title: from.title,
      status: from.status,
    })),
    facts,
    timeline,
  };
}

/** The tools every module shares: reading, entries and merging. */
function sharedTools(ctx: ToolContext): Array<ToolRegistration> {
  const { store, registry } = ctx;
  const typeName = z.enum(nonEmpty(registry.names));
  const write = async <T>(fn: (source: string | undefined) => T) => {
    const result = fn(await ctx.currentSource());
    await ctx.afterWrite();
    return result;
  };
  return [
    tool(
      "search",
      "Keyword search across records, timeline entries and past messages. Matches any of the words; try several wordings and likely misspellings. Returns up to 20 of each kind.",
      z.object({
        query: z.string().max(2000),
        types: z
          .array(typeName)
          .optional()
          .describe("Only return records of these types"),
      }),
      (a) => store.search(a.query, { types: a.types }),
      false,
    ),
    tool(
      "get",
      "Read one record in full: its links in both directions, standing facts, the newest 20 timeline entries and its 5 most recent changes.",
      z.object({ id }),
      (a) => {
        const detail = nodeDetail(store, a.id, 20);
        if (!detail) {
          throw new Error(`No record with ID ${a.id}`);
        }
        return { ...detail, changes: store.changesFor(a.id, 5) };
      },
      false,
    ),
    tool(
      "list",
      "List every record of one type, newest change first. Without status, closed records are left out. Use for exhaustive questions.",
      z.object({
        type: typeName,
        status: z.array(z.string()).optional(),
        linked_to: id.optional().describe("Only records that link to this ID"),
      }),
      (a) => {
        const type = requireType(registry, a.type);
        const closed = type.closed ?? [];
        return store.listNodes({
          type: a.type,
          status:
            a.status ??
            type.statuses.filter((status) => !closed.includes(status)),
          linkedTo: a.linked_to,
        });
      },
      false,
    ),
    tool(
      "add_entry",
      "Attach a short piece of text to one or more records. With occurred_on it is a dated timeline event; without it, a standing fact.",
      z.object({
        node_ids: ids.min(1),
        text: z.string().min(1).max(2000),
        occurred_on: date.nullable().optional(),
      }),
      (a, mutationId) =>
        write((sourceId) =>
          store.saveEntry({
            intent: "create",
            nodeIds: a.node_ids,
            text: a.text,
            occurredOn: a.occurred_on,
            expectedVersion: 0,
            sourceId,
            mutationId,
          }),
        ),
      true,
    ),
    tool(
      "update_entry",
      "Change or delete an entry. Pass the version you last saw. Omitted fields are kept; occurred_on null makes it a standing fact.",
      z.object({
        id,
        version: z.number().int(),
        text: z.string().min(1).max(2000).optional(),
        occurred_on: date.nullable().optional(),
        node_ids: ids.min(1).optional(),
        delete: z.boolean().optional(),
      }),
      (a, mutationId) =>
        write((sourceId) =>
          store.saveEntry({
            intent: "update",
            id: a.id,
            text: a.text,
            occurredOn: a.occurred_on,
            nodeIds: a.node_ids,
            delete: a.delete,
            expectedVersion: a.version,
            sourceId,
            mutationId,
          }),
        ),
      true,
    ),
    tool(
      "merge",
      "Fold a duplicate record into another of the same type. Links and entries move to the kept record and the removed title becomes an alias where the type has aliases.",
      z.object({ keep_id: id, remove_id: id }),
      (a, mutationId) =>
        write((sourceId) =>
          store.mergeNodes({
            keepId: a.keep_id,
            removeId: a.remove_id,
            sourceId,
            mutationId,
          }),
        ),
      true,
    ),
  ];
}

/** The record IDs each link relation points at. */
type LinkTargets = Record<string, Array<string>>;

/** Checks that `links` maps each relation to a list of record IDs. */
function linkTargets(links: unknown) {
  if (typeof links !== "object" || links === null) {
    throw new Error("links must be an object");
  }
  const targets: LinkTargets = {};
  for (const [rel, ids] of Object.entries(links)) {
    if (
      !Array.isArray(ids) ||
      !ids.every((value) => typeof value === "string")
    ) {
      throw new Error(`links.${rel} must be a list of IDs`);
    }
    targets[rel] = ids;
  }
  return targets;
}

function requireType(registry: TypeRegistry, name: string): NodeType {
  const type = registry.type(name);
  if (!type) {
    throw new Error(`Unknown record type: ${name}`);
  }
  return type;
}

/** Tool text explaining each link relation a type allows. */
function linkHelp(type: NodeType) {
  return Object.entries(type.links).map(
    ([rel, rule]) =>
      `links.${rel}: ${rule.many ? "IDs" : "the ID (at most one)"} of ${rule.to.join(" or ")} records. Replaces this relation; [] clears it.`,
  );
}

/** create_<type> and update_<type>, with typed parameters from the type's schema. */
function typeTools(ctx: ToolContext, name: string, type: NodeType) {
  const { store } = ctx;
  const linkShape = Object.fromEntries(
    Object.keys(type.links).map((rel) => [rel, z.array(z.string())]),
  );
  // Only types with link relations take a `links` parameter.
  const linksField = z.object(linkShape).partial().optional();
  type LinkFields = { links?: typeof linksField };
  const linkFields: LinkFields = {};
  if (Object.keys(linkShape).length > 0) {
    linkFields.links = linksField;
  }
  const fields = {
    title: z.string().min(1).max(300),
    body: z.string().max(12_000).optional(),
    status: z.enum(type.statuses).optional(),
    ...type.props.shape,
    ...linkFields,
  };
  const createParameters = z.object(fields);
  const updateParameters = z
    .object({ id, version: z.number().int(), ...fields })
    .partial()
    .required({
      id: true,
      version: true,
    });
  // Both tools share one implementation; create calls have no id or version.
  type ToolArgs = Partial<z.input<typeof createParameters>> & {
    id?: string;
    version?: number;
  };
  const run =
    (intent: "create" | "update") =>
    async (a: ToolArgs, mutationId: string) => {
      const { id, version, title, body, status, links, ...props } = a;
      // Only fields the model passed go in the patch; the rest keep their values.
      const patch: NodePatch = {};
      if (title !== undefined) {
        patch.title = title;
      }
      if (body !== undefined) {
        patch.body = body;
      }
      if (status !== undefined) {
        patch.status = status;
      }
      patch.props = props;
      const record: NodeRecord = store.saveNode({
        intent,
        id,
        type: name,
        patch,
        links: links === undefined ? undefined : linkTargets(links),
        expectedVersion: intent === "create" ? 0 : (version ?? 0),
        sourceId: await ctx.currentSource(),
        mutationId,
      });
      await ctx.afterWrite();
      return record;
    };
  const help = [type.describe, ...linkHelp(type)].join("\n");
  const tools: Array<ToolRegistration> = [];
  if (name !== "profile") {
    tools.push(
      tool(
        `create_${name}`,
        `Create a new ${name}. ${help}`,
        createParameters,
        run("create"),
        true,
      ),
    );
  }
  tools.push(
    tool(
      `update_${name}`,
      `Update a ${name}. Pass the version you last saw. Omitted fields are kept; null clears a field that allows it. ${help}`,
      updateParameters,
      run("update"),
      true,
    ),
  );
  return tools;
}

/** All tools offered to the model. */
export function toolsFor(ctx: ToolContext): Array<ToolRegistration> {
  return [
    ...sharedTools(ctx),
    ...ctx.registry.names.flatMap((name) =>
      typeTools(ctx, name, requireType(ctx.registry, name)),
    ),
  ];
}
