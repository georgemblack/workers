import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { encodeSigned } from "../session";
import { admin } from "./admin";

function privateJwk(alg: "ES256" | "ML-DSA-44") {
  const { privateKey } =
    alg === "ES256"
      ? generateKeyPairSync("ec", { namedCurve: "P-256" })
      : generateKeyPairSync("ml-dsa-44");
  return JSON.stringify({ ...privateKey.export({ format: "jwk" }), alg, use: "sig" });
}

const SIGNING_JWK = privateJwk("ES256");
const SIGNING_JWK_MLDSA = privateJwk("ML-DSA-44");
const SESSION_SECRET = "test-session-secret";

interface Row {
  client_id: string;
  name: string;
  email: string | null;
  redirect_uris: string;
  post_logout_redirect_uris: string;
  signing_alg: string | null;
}

// Just enough of D1 for the client admin routes: one client, which can be
// read and updated, plus the activity log and the "signed out everywhere" time.
function fakeDb(row: Row) {
  const db = {
    row: { ...row },
    updates: 0,
    audit: [] as Array<{ event: string; details: string }>,
  };
  const statement = (sql: string, args: Array<unknown> = []) => ({
    bind: (...next: Array<unknown>) => statement(sql, next),
    first: () => {
      if (sql.startsWith("SELECT * FROM clients")) {
        return Promise.resolve(args[0] === db.row.client_id ? clientRow() : null);
      }
      if (sql.startsWith("SELECT value FROM settings")) {
        return Promise.resolve(null);
      }
      return Promise.reject(new Error(`unexpected query: ${sql}`));
    },
    all: () => {
      if (sql.startsWith("SELECT * FROM clients ORDER BY")) {
        return Promise.resolve({ results: [clientRow()] });
      }
      return Promise.reject(new Error(`unexpected query: ${sql}`));
    },
    run: () => {
      if (sql.trim().startsWith("UPDATE clients")) {
        const [name, redirect_uris, post_logout_redirect_uris, email, signing_alg] = args;
        db.row = {
          ...db.row,
          name: String(name),
          redirect_uris: String(redirect_uris),
          post_logout_redirect_uris: String(post_logout_redirect_uris),
          email: email === null ? null : String(email),
          signing_alg: signing_alg === null ? null : String(signing_alg),
        };
        db.updates++;
        return Promise.resolve({});
      }
      return Promise.reject(new Error(`unexpected query: ${sql}`));
    },
    args,
    sql,
  });
  const clientRow = () => ({
    ...db.row,
    client_secret_hash: null,
    token_endpoint_auth_method: "none",
    created_at: "2026-12-01 00:00:00",
  });
  const binding = {
    prepare: (sql: string) => statement(sql),
    batch: (statements: Array<ReturnType<typeof statement>>) => {
      for (const s of statements) {
        if (s.sql.includes("INSERT INTO audit_log")) {
          db.audit.push({ event: String(s.args[1]), details: String(s.args[10]) });
        }
      }
      return Promise.resolve([]);
    },
  };
  return { db, binding };
}

const existing: Row = {
  client_id: "app",
  name: "My app",
  email: null,
  redirect_uris: JSON.stringify(["https://app.example.com/cb"]),
  post_logout_redirect_uris: "[]",
  signing_alg: null,
};

async function setup({ mldsa = true } = {}) {
  const { db, binding } = fakeDb(existing);
  // Only the database and these secrets are used by the client admin routes.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions
  const env = {
    DB: binding,
    SIGNING_JWK,
    SIGNING_JWK_MLDSA: mldsa ? SIGNING_JWK_MLDSA : undefined,
    SESSION_SECRET,
    USER_EMAIL: "me@example.com",
  } as unknown as Cloudflare.Env;
  const now = Math.floor(Date.now() / 1000);
  const session = await encodeSigned(SESSION_SECRET, { sub: "george", iat: now, exp: now + 60 });
  const call = (method: string, path: string, body?: unknown) =>
    admin.request(
      path,
      {
        method,
        headers: { cookie: `__Host-idp_session=${session}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
  return { db, call };
}

const edit = {
  name: "My app",
  email: "",
  redirect_uris: ["https://app.example.com/cb"],
  post_logout_redirect_uris: [],
  signing_alg: "ML-DSA-44",
};

describe("client admin API", () => {
  it("lists each client's signing algorithm and the algorithms on offer", async () => {
    const { call } = await setup();
    const response = await call("GET", "/api/admin/clients");
    expect(await response.json()).toMatchObject({
      clients: [{ client_id: "app", signing_alg: null }],
      signing_algs: ["ES256", "ML-DSA-44"],
      default_signing_alg: "ES256",
    });
  });

  it("switches a client to ML-DSA-44 and logs which fields changed", async () => {
    const { db, call } = await setup();
    const response = await call("PATCH", "/api/admin/clients/app", { ...edit, name: "Renamed" });
    expect(response.status).toBe(200);
    expect(db.row).toMatchObject({ name: "Renamed", signing_alg: "ML-DSA-44", email: null });
    expect(db.audit).toEqual([
      {
        event: "client_updated",
        details: JSON.stringify({
          client_id: "app",
          name: "Renamed",
          changed: ["name", "signing_alg"],
        }),
      },
    ]);
  });

  it("switches a client back to the default with null", async () => {
    const { db, call } = await setup();
    await call("PATCH", "/api/admin/clients/app", edit);
    await call("PATCH", "/api/admin/clients/app", { ...edit, signing_alg: null });
    expect(db.row.signing_alg).toBeNull();
  });

  it("doesn't write or log anything when nothing changed", async () => {
    const { db, call } = await setup();
    const response = await call("PATCH", "/api/admin/clients/app", { ...edit, signing_alg: null });
    expect(response.status).toBe(200);
    expect(db.updates).toBe(0);
    expect(db.audit).toEqual([]);
  });

  it("refuses an algorithm the idp can't sign with", async () => {
    const { db, call } = await setup({ mldsa: false });
    const response = await call("PATCH", "/api/admin/clients/app", edit);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "unsupported signing_alg: ML-DSA-44" });

    const rs256 = await (
      await setup()
    ).call("PATCH", "/api/admin/clients/app", {
      ...edit,
      signing_alg: "RS256",
    });
    expect(rs256.status).toBe(400);
    expect(db.updates).toBe(0);
  });

  it("checks the other fields the same way as creating a client", async () => {
    const { call } = await setup();
    for (const body of [
      { ...edit, name: " " },
      { ...edit, redirect_uris: [] },
      { ...edit, redirect_uris: ["not a url"] },
      { ...edit, post_logout_redirect_uris: ["nope"] },
      { ...edit, email: "not-an-email" },
    ]) {
      expect((await call("PATCH", "/api/admin/clients/app", body)).status).toBe(400);
    }
  });

  it("only lets clients without their own email leave it empty", async () => {
    const { db, call } = await setup();
    await call("PATCH", "/api/admin/clients/app", { ...edit, email: "app@example.com" });
    expect(db.row.email).toBe("app@example.com");
    const response = await call("PATCH", "/api/admin/clients/app", { ...edit, email: "" });
    expect(response.status).toBe(400);
  });

  it("404s for a client that doesn't exist", async () => {
    const { call } = await setup();
    expect((await call("PATCH", "/api/admin/clients/nope", edit)).status).toBe(404);
  });

  it("needs a signed-in session", async () => {
    const { db } = await setup();
    const response = await admin.request(
      "/api/admin/clients/app",
      { method: "PATCH", body: JSON.stringify(edit) },
      { DB: fakeDb(existing).binding, SESSION_SECRET },
    );
    expect(response.status).toBe(401);
    expect(db.updates).toBe(0);
  });
});
