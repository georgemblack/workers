import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";

// Thin wrappers around the worker's JSON API. All of the real security checks
// happen on the server; these only send requests and surface errors.

export interface AuthState {
  authenticated: boolean;
  has_credential: boolean;
}

export interface Client {
  client_id: string;
  name: string;
  redirect_uris: Array<string>;
  post_logout_redirect_uris: Array<string>;
  token_endpoint_auth_method: string;
  email: string | null;
  // The algorithm the client's tokens are signed with. Null means the default.
  signing_alg: string | null;
  created_at: string;
  has_secret: boolean;
}

// The parts of a client that can be changed after it's created. An empty
// email keeps an older client on the default email.
export interface ClientFields {
  name: string;
  email: string;
  redirect_uris: Array<string>;
  post_logout_redirect_uris: Array<string>;
  signing_alg: string | null;
}

interface NewClient extends ClientFields {
  token_endpoint_auth_method: string;
}

// The signing algorithms a client can be set to, and the one used when it isn't set.
export interface SigningOptions {
  algs: Array<string>;
  defaultAlg: string;
}

export interface CreatedClient {
  client_id: string;
  client_secret: string | null;
}

export interface Credential {
  credential_id: string;
  label: string | null;
  device_type: string;
  backed_up: boolean;
  created_at: string;
  last_used_at: string | null;
}

// One entry in the activity log. Matches AuditEvent in src/audit.ts.
export type ActivityEvent =
  | { event: "sign_in"; details: { passkey: string | null; credential_id: string } }
  | {
      event: "app_sign_in";
      details: { client_id: string; client_name: string | null; scope: string };
    }
  | { event: "sign_out"; details: { client_id: string | null } }
  | { event: "sign_out_everywhere"; details: { reason: "button" | "passkey_deleted" } }
  | { event: "passkey_added"; details: { passkey: string | null; credential_id: string } }
  | { event: "passkey_deleted"; details: { passkey: string | null; credential_id: string } }
  | { event: "client_created"; details: { client_id: string; name: string } }
  | {
      event: "client_updated";
      details: { client_id: string; name: string; changed: Array<string> };
    }
  | { event: "client_deleted"; details: { client_id: string; name: string } };

export type ActivityEntry = ActivityEvent & {
  id: number;
  // Unix seconds.
  created_at: number;
  // Where the request came from, according to Cloudflare. Any can be missing.
  ip: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  asn: number | null;
  as_org: string | null;
  user_agent: string | null;
  ray_id: string | null;
};

// Turns the API's error codes into something readable.
const ERROR_MESSAGES = new Map([
  [
    "registration_closed",
    "Passkey registration is closed. Run `pnpm run registration:open` and try again.",
  ],
  ["unauthorized", "You're signed out. Sign in and try again."],
  ["not_found", "That no longer exists. Reload the page."],
  ["bootstrap_required", "The bootstrap secret is missing or wrong."],
  ["no_credentials_registered", "No passkeys are registered yet."],
  ["cannot_delete_last_credential", "You can't delete your only passkey."],
  ["challenge_expired", "That took too long. Try again."],
  ["passkey_verification_failed", "That passkey couldn't be verified. Try again."],
  ["server_error", "Something went wrong. Try again."],
]);

// The message to show for a caught error.
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// An error from the API. `status` is the HTTP status, so callers can tell
// "signed out" (401) apart from other failures.
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = typeof body === "object" && body !== null && "error" in body ? body.error : null;
    const code = typeof error === "string" ? error : `HTTP ${response.status}`;
    throw new ApiError(ERROR_MESSAGES.get(code) ?? code, response.status);
  }
  // The API is this same worker, so a successful response has the shape the caller expects.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return body as T;
}

function postJson<T>(url: string, data?: unknown, headers: Record<string, string> = {}) {
  return request<T>(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

export const getAuthState = () => request<AuthState>("/api/auth/state");

export const listClients = () =>
  request<{
    clients: Array<Client>;
    default_email: string;
    signing_algs: Array<string>;
    default_signing_alg: string;
  }>("/api/admin/clients");

export const createClient = (client: NewClient) =>
  postJson<CreatedClient>("/api/admin/clients", client);

export const updateClient = (id: string, fields: ClientFields) =>
  request(`/api/admin/clients/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(fields),
  });

export const deleteClient = (id: string) =>
  request(`/api/admin/clients/${encodeURIComponent(id)}`, { method: "DELETE" });

export const signOutEverywhere = () => postJson("/api/admin/sign-out-everywhere");

// A page of the activity log, newest first. Pass the previous page's `next`
// as `before` to get the page after it; `next` is null on the last page.
export function listActivity({
  event,
  before,
}: {
  event: ActivityEvent["event"] | null;
  before: number | null;
}) {
  const params = new URLSearchParams();
  if (event) {
    params.set("event", event);
  }
  if (before !== null) {
    params.set("before", String(before));
  }
  return request<{ entries: Array<ActivityEntry>; next: number | null }>(
    `/api/admin/activity?${params.toString()}`,
  );
}

export const listCredentials = () =>
  request<{ credentials: Array<Credential> }>("/api/credentials");

export const deleteCredential = (id: string) =>
  request(`/api/credentials/${encodeURIComponent(id)}`, { method: "DELETE" });

interface Challenge<T> {
  options: T;
  challengeId: string;
}

export async function signInWithPasskey() {
  const { options, challengeId } =
    await postJson<Challenge<PublicKeyCredentialRequestOptionsJSON>>("/api/auth/login/options");
  const response = await startAuthentication({ optionsJSON: options });
  await postJson("/api/auth/login/verify", { challengeId, response });
}

export async function registerPasskey({
  label,
  bootstrapSecret,
}: {
  label?: string;
  bootstrapSecret?: string;
}) {
  // Only needed before the first passkey exists. See the README.
  const headers: Record<string, string> = bootstrapSecret
    ? { "x-bootstrap-secret": bootstrapSecret }
    : {};
  const { options, challengeId } = await postJson<
    Challenge<PublicKeyCredentialCreationOptionsJSON>
  >("/api/auth/register/options", undefined, headers);
  const response = await startRegistration({ optionsJSON: options });
  await postJson("/api/auth/register/verify", { challengeId, label, response }, headers);
}

// Where to go after signing in. Only same-site paths are allowed, so a link
// can't use the login page to send you to another site. "//evil.com" and
// "/\evil.com" are rejected because browsers treat them as other sites.
export function safeNext(raw: string | null, fallback = "/admin"): string {
  return raw && /^\/[^/\\]/.test(raw) ? raw : fallback;
}
