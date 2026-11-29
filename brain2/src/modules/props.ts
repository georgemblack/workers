import type { NodeRecord } from "../shared/contracts";

// Each node type checks its own props when a record is saved, so these only
// read a field back with the type it's known to have.

/** A text field, or undefined when it's missing or empty-valued. */
export function stringProp(node: NodeRecord, key: string): string | undefined {
  const value = node.props[key];
  return typeof value === "string" ? value : undefined;
}

/** A list-of-text field, or undefined when it's missing. */
export function stringListProp(
  node: NodeRecord,
  key: string,
): Array<string> | undefined {
  const value = node.props[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : undefined;
}
