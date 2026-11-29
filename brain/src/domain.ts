import { z } from "zod";

export const status = z.enum(["open", "waiting", "someday", "done", "dropped"]);
export const itemInput = z.object({
  title: z.string().trim().min(1).max(300),
  notes: z.string().max(12_000).default(""),
  status: status.default("open"),
  priority: z.enum(["high", "normal", "low"]).default("normal"),
  parent_id: z.string().nullable().default(null),
  area_id: z.string().nullable().default(null),
  due_date: z.iso.date().nullable().default(null),
  target: z.string().trim().max(80).default(""),
  context_ids: z.array(z.string()).max(30).default([]),
});
export const captureInput = z.object({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,100}$/)
    .optional(),
  text: z.string().trim().min(1).max(16_000),
  source: z.enum(["chat", "apple-shortcuts", "api"]).default("apple-shortcuts"),
});
export const contextInput = z.object({
  core: z.boolean().default(false),
  title: z.string().trim().min(1).max(300),
  body: z.string().min(1).max(12_000),
  evidence: z.string().min(1).max(6000),
});
export type ItemInput = z.infer<typeof itemInput>;
export type ContextInput = z.infer<typeof contextInput>;
// What the store keeps alongside every record's own fields.
type RecordMetadata = {
  id: string;
  version: number;
  updated_at: string;
  source_id: string;
};
export type Item = ItemInput & RecordMetadata;
export type ContextRecord = ContextInput & RecordMetadata;
// A record as the store returns it.
export type StoredRecord =
  (Item & { kind: "item" }) | (ContextRecord & { kind: "context" });

// Parses JSON that this worker wrote itself, such as stored records. The
// caller names the shape it expects, and it isn't checked.
export function parseOwnJson<T>(json: string): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return JSON.parse(json) as T;
}
export function ftsQuery(query: string) {
  return (query.match(/[\p{L}\p{N}]+/gu) ?? [])
    .slice(0, 20)
    .map((word) => `"${word}"`)
    .join(" OR ");
}
