import { AUDIT_LOG_RETENTION_SECONDS } from "./constants";
import { base64urlEncode, parseOwnJson, sha256 } from "./util";

export interface Client {
  client_id: string;
  client_secret_hash: string | null;
  name: string;
  redirect_uris: Array<string>;
  post_logout_redirect_uris: Array<string>;
  token_endpoint_auth_method: "client_secret_basic" | "client_secret_post" | "none";
  // Null for clients created before emails were stored per client.
  email: string | null;
  // The algorithm this client's tokens are signed with. Null means the default.
  signing_alg: string | null;
  created_at: string;
}

interface ClientRow {
  client_id: string;
  client_secret_hash: string | null;
  name: string;
  redirect_uris: string;
  post_logout_redirect_uris: string;
  token_endpoint_auth_method: Client["token_endpoint_auth_method"];
  email: string | null;
  signing_alg: string | null;
  created_at: string;
}

function rowToClient(row: ClientRow): Client {
  return {
    client_id: row.client_id,
    client_secret_hash: row.client_secret_hash,
    name: row.name,
    redirect_uris: parseOwnJson<Array<string>>(row.redirect_uris),
    post_logout_redirect_uris: parseOwnJson<Array<string>>(row.post_logout_redirect_uris),
    token_endpoint_auth_method: row.token_endpoint_auth_method,
    email: row.email,
    signing_alg: row.signing_alg,
    created_at: row.created_at,
  };
}

export async function getClient(db: D1Database, clientId: string): Promise<Client | null> {
  const row = await db
    .prepare("SELECT * FROM clients WHERE client_id = ?")
    .bind(clientId)
    .first<ClientRow>();
  return row ? rowToClient(row) : null;
}

export async function listClients(db: D1Database): Promise<Array<Client>> {
  const { results } = await db
    .prepare("SELECT * FROM clients ORDER BY created_at DESC")
    .all<ClientRow>();
  return results.map(rowToClient);
}

export async function createClient(
  db: D1Database,
  input: {
    client_id: string;
    client_secret_hash: string | null;
    name: string;
    redirect_uris: Array<string>;
    post_logout_redirect_uris: Array<string>;
    token_endpoint_auth_method: Client["token_endpoint_auth_method"];
    email: string;
    signing_alg: string | null;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO clients (client_id, client_secret_hash, name, redirect_uris, post_logout_redirect_uris, token_endpoint_auth_method, email, signing_alg)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.client_id,
      input.client_secret_hash,
      input.name,
      JSON.stringify(input.redirect_uris),
      JSON.stringify(input.post_logout_redirect_uris),
      input.token_endpoint_auth_method,
      input.email,
      input.signing_alg,
    )
    .run();
}

// The parts of a client that can be changed after it's created. The ID,
// secret and auth method stay as they were.
export interface ClientChanges {
  name: string;
  redirect_uris: Array<string>;
  post_logout_redirect_uris: Array<string>;
  // Null keeps using the default email.
  email: string | null;
  signing_alg: string | null;
}

export async function updateClient(
  db: D1Database,
  clientId: string,
  changes: ClientChanges,
): Promise<void> {
  await db
    .prepare(
      `UPDATE clients
        SET name = ?, redirect_uris = ?, post_logout_redirect_uris = ?, email = ?, signing_alg = ?
        WHERE client_id = ?`,
    )
    .bind(
      changes.name,
      JSON.stringify(changes.redirect_uris),
      JSON.stringify(changes.post_logout_redirect_uris),
      changes.email,
      changes.signing_alg,
      clientId,
    )
    .run();
}

export async function deleteClient(db: D1Database, clientId: string): Promise<void> {
  await db.prepare("DELETE FROM clients WHERE client_id = ?").bind(clientId).run();
}

export async function hashSecret(secret: string): Promise<string> {
  return base64urlEncode(await sha256(secret));
}

// The ways a browser can reach a passkey, as WebAuthn names them.
export type AuthenticatorTransportFuture =
  | "ble"
  | "cable"
  | "hybrid"
  | "internal"
  | "nfc"
  | "smart-card"
  | "usb";

export interface CredentialRecord {
  credential_id: string;
  public_key: Uint8Array<ArrayBuffer>;
  counter: number;
  transports: Array<AuthenticatorTransportFuture>;
  device_type: string;
  backed_up: boolean;
  label: string | null;
  created_at: string;
  last_used_at: string | null;
}

interface CredentialRow {
  credential_id: string;
  public_key: ArrayBuffer | Uint8Array;
  counter: number;
  transports: string;
  device_type: string;
  backed_up: number;
  label: string | null;
  created_at: string;
  last_used_at: string | null;
}

function rowToCredential(row: CredentialRow): CredentialRecord {
  return {
    credential_id: row.credential_id,
    public_key: new Uint8Array(row.public_key),
    counter: row.counter,
    transports: parseOwnJson<Array<AuthenticatorTransportFuture>>(row.transports),
    device_type: row.device_type,
    backed_up: row.backed_up === 1,
    label: row.label,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
  };
}

export async function listCredentials(db: D1Database): Promise<Array<CredentialRecord>> {
  const { results } = await db
    .prepare("SELECT * FROM credentials ORDER BY created_at DESC")
    .all<CredentialRow>();
  return results.map(rowToCredential);
}

export async function getCredential(
  db: D1Database,
  credentialId: string,
): Promise<CredentialRecord | null> {
  const row = await db
    .prepare("SELECT * FROM credentials WHERE credential_id = ?")
    .bind(credentialId)
    .first<CredentialRow>();
  return row ? rowToCredential(row) : null;
}

export async function countCredentials(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS c FROM credentials").first<{ c: number }>();
  return row?.c ?? 0;
}

export async function insertCredential(
  db: D1Database,
  input: Omit<CredentialRecord, "created_at" | "last_used_at">,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO credentials (credential_id, public_key, counter, transports, device_type, backed_up, label)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.credential_id,
      input.public_key,
      input.counter,
      JSON.stringify(input.transports),
      input.device_type,
      input.backed_up ? 1 : 0,
      input.label,
    )
    .run();
}

export async function updateCredentialCounter(
  db: D1Database,
  credentialId: string,
  counter: number,
): Promise<void> {
  await db
    .prepare(
      "UPDATE credentials SET counter = ?, last_used_at = datetime('now') WHERE credential_id = ?",
    )
    .bind(counter, credentialId)
    .run();
}

export async function deleteCredential(db: D1Database, credentialId: string): Promise<void> {
  await db.prepare("DELETE FROM credentials WHERE credential_id = ?").bind(credentialId).run();
}

export interface AuthCodeRecord {
  client_id: string;
  redirect_uri: string;
  scope: string;
  nonce?: string;
  code_challenge: string;
  code_challenge_method: "S256";
  sub: string;
  auth_time: number;
}

export async function putAuthCode(
  db: D1Database,
  code: string,
  data: AuthCodeRecord,
  ttl: number,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  // Codes an app never exchanged would otherwise stay forever, so clear out
  // expired ones whenever a new one is added.
  await db.batch([
    db.prepare("DELETE FROM auth_codes WHERE expires_at <= ?").bind(now),
    db
      .prepare("INSERT INTO auth_codes (code, payload, expires_at) VALUES (?, ?, ?)")
      .bind(code, JSON.stringify(data), now + ttl),
  ]);
}

export async function consumeAuthCode(
  db: D1Database,
  code: string,
): Promise<AuthCodeRecord | null> {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare("DELETE FROM auth_codes WHERE code = ? AND expires_at > ? RETURNING payload")
    .bind(code, now)
    .first<{ payload: string }>();
  if (!row) {
    return null;
  }
  return parseOwnJson<AuthCodeRecord>(row.payload);
}

export interface RefreshTokenRecord {
  client_id: string;
  scope: string;
  sub: string;
  auth_time: number;
  nonce?: string;
}

export async function putRefreshToken(
  db: D1Database,
  token: string,
  data: RefreshTokenRecord,
  ttl: number,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  // Tokens from apps that stopped refreshing would otherwise stay forever, so
  // clear out expired ones whenever a new one is added.
  await db.batch([
    db.prepare("DELETE FROM refresh_tokens WHERE expires_at <= ?").bind(now),
    db
      .prepare("INSERT INTO refresh_tokens (token, payload, expires_at) VALUES (?, ?, ?)")
      .bind(token, JSON.stringify(data), now + ttl),
  ]);
}

export async function consumeRefreshToken(
  db: D1Database,
  token: string,
): Promise<RefreshTokenRecord | null> {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare("DELETE FROM refresh_tokens WHERE token = ? AND expires_at > ? RETURNING payload")
    .bind(token, now)
    .first<{ payload: string }>();
  if (!row) {
    return null;
  }
  return parseOwnJson<RefreshTokenRecord>(row.payload);
}

export async function putWebauthnChallenge(
  db: D1Database,
  id: string,
  challenge: string,
  ttl = 300,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  // Challenges from abandoned sign-in attempts are never consumed, so clear out
  // any expired ones whenever a new one is added.
  await db.batch([
    db.prepare("DELETE FROM webauthn_challenges WHERE expires_at <= ?").bind(now),
    db
      .prepare("INSERT INTO webauthn_challenges (id, challenge, expires_at) VALUES (?, ?, ?)")
      .bind(id, challenge, now + ttl),
  ]);
}

export async function consumeWebauthnChallenge(db: D1Database, id: string): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare("DELETE FROM webauthn_challenges WHERE id = ? AND expires_at > ? RETURNING challenge")
    .bind(id, now)
    .first<{ challenge: string }>();
  return row?.challenge ?? null;
}

// Browser sessions created before this time are treated as signed out.
export async function getSessionsValidAfter(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = 'sessions_valid_after'")
    .first<{ value: number }>();
  return row?.value ?? 0;
}

// Signs out every device: ends all browser sessions created up to now, and
// deletes every refresh token so apps can't get new tokens without you
// signing in again.
export async function endAllSessions(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('sessions_valid_after', unixepoch())",
    ),
    db.prepare("DELETE FROM refresh_tokens"),
  ]);
}

// Registration is only allowed until the time stored in `registration_open_until`.
// It's changed by hand with `pnpm run registration:open` / `registration:close`.
export async function isRegistrationOpen(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = 'registration_open_until'")
    .first<{ value: number }>();
  return !!row && row.value > Math.floor(Date.now() / 1000);
}

// One row of the activity log. `details` is the event-specific JSON, already
// parsed. See src/audit.ts for the events and their details.
export interface AuditEntry {
  id: number;
  created_at: number;
  event: string;
  ip: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  asn: number | null;
  as_org: string | null;
  user_agent: string | null;
  ray_id: string | null;
  details: unknown;
}

export async function insertAuditEntry(
  db: D1Database,
  entry: Omit<AuditEntry, "id" | "created_at">,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  // Old entries are cleared out whenever a new one is added.
  await db.batch([
    db
      .prepare("DELETE FROM audit_log WHERE created_at < ?")
      .bind(now - AUDIT_LOG_RETENTION_SECONDS),
    db
      .prepare(
        `INSERT INTO audit_log
          (created_at, event, ip, country, region, city, asn, as_org, user_agent, ray_id, details)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        now,
        entry.event,
        entry.ip,
        entry.country,
        entry.region,
        entry.city,
        entry.asn,
        entry.as_org,
        entry.user_agent,
        entry.ray_id,
        JSON.stringify(entry.details),
      ),
  ]);
}

// Newest first. `event` limits it to one kind of event, and `before` (an entry
// id) fetches the page after one already shown.
export async function listAuditEntries(
  db: D1Database,
  { event, before, limit }: { event: string | null; before: number | null; limit: number },
): Promise<Array<AuditEntry>> {
  const { results } = await db
    .prepare(
      `SELECT * FROM audit_log
        WHERE (?1 IS NULL OR event = ?1) AND (?2 IS NULL OR id < ?2)
        ORDER BY id DESC LIMIT ?3`,
    )
    .bind(event, before, limit)
    .all<Omit<AuditEntry, "details"> & { details: string }>();
  return results.map((row) => ({ ...row, details: JSON.parse(row.details) as unknown }));
}
