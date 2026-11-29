/** JSON request to the Worker; throws with the server's message on failure. */
export async function api<T>(path: string, body?: unknown): Promise<T | null> {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) {
    return null;
  }
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error =
      typeof data === "object" && data !== null && "error" in data
        ? data.error
        : null;
    throw new Error(
      (typeof error === "string" && error) ||
        `Request failed (${response.status})`,
    );
  }
  // The API is this same Worker, so a successful response has the shape the caller expects.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return data as T;
}

/** The message to show for a caught error. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** localStorage that never throws (private windows can block it). */
export const saved = {
  get(key: string) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, value);
      }
    } catch {
      // Storage is blocked, so there's nowhere to save it.
    }
  },
};
