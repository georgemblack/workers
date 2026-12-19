// Small wrappers around the worker's JSON API.

import type { Feed, PendingEmail } from "../../src/shared/api";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, data?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: data === undefined ? {} : { "content-type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: "manual",
  });
  // When the Access sign-in expires, Access redirects API calls to its login
  // page. Reloading the page goes through that sign-in, then comes back here.
  if (response.type === "opaqueredirect") {
    window.location.reload();
    throw new ApiError("Signing in again…", 401);
  }
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = typeof body === "object" && body !== null && "error" in body ? body.error : null;
    throw new ApiError(
      typeof error === "string" ? error : `HTTP ${response.status}`,
      response.status,
    );
  }
  // The API is this same worker, so a successful response has the shape the caller expects.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return body as T;
}

export const api = {
  feeds: () => request<{ feeds: Array<Feed> }>("GET", "/api/feeds"),
  addFeed: (url: string) => request<{ feed: Feed }>("POST", "/api/feeds", { url }),
  publish: () => request<{ articles: number; sent: boolean }>("POST", "/api/publish"),
  renameFeed: (id: number, title: string) =>
    request<{ feed: Feed }>("PATCH", `/api/feeds/${id}`, { title }),
  deleteFeed: (id: number) => request<{ ok: true }>("DELETE", `/api/feeds/${id}`),
  emails: () => request<{ emails: Array<PendingEmail> }>("GET", "/api/emails"),
  deleteEmail: (id: string) =>
    request<{ ok: true }>("DELETE", `/api/emails/${encodeURIComponent(id)}`),
};

export const keys = {
  feeds: ["feeds"],
  emails: ["emails"],
};
