import { generateKeyPairSync } from "node:crypto";
import { decodeProtectedHeader } from "jose";
import { describe, expect, it } from "vite-plus/test";
import { oidc } from "./oidc";

function privateJwk(alg: "ES256" | "ML-DSA-44") {
  const { privateKey } =
    alg === "ES256"
      ? generateKeyPairSync("ec", { namedCurve: "P-256" })
      : generateKeyPairSync("ml-dsa-44");
  return JSON.stringify({ ...privateKey.export({ format: "jwk" }), alg, use: "sig" });
}

const SIGNING_JWK = privateJwk("ES256");
const SIGNING_JWK_MLDSA = privateJwk("ML-DSA-44");

// Just enough of D1 for a public client to swap a refresh token for new
// tokens: looking up the client and using up the refresh token.
function fakeDb(client: { client_id: string; signing_alg: string | null }) {
  const clientRow = {
    ...client,
    client_secret_hash: null,
    name: "Test app",
    redirect_uris: "[]",
    post_logout_redirect_uris: "[]",
    token_endpoint_auth_method: "none",
    email: null,
    created_at: "2026-12-01 00:00:00",
  };
  const refreshToken = {
    client_id: client.client_id,
    scope: "openid profile",
    sub: "george",
    auth_time: 1,
  };
  const statement = (sql: string) => ({
    bind: () => statement(sql),
    first: () => {
      if (sql.startsWith("SELECT * FROM clients")) {
        return Promise.resolve(clientRow);
      }
      if (sql.startsWith("DELETE FROM refresh_tokens")) {
        return Promise.resolve({ payload: JSON.stringify(refreshToken) });
      }
      return Promise.reject(new Error(`unexpected query: ${sql}`));
    },
  });
  return { prepare: statement, batch: () => Promise.resolve([]) };
}

function env(client = { client_id: "app", signing_alg: null as string | null }): Cloudflare.Env {
  // Only the database and the signing and email secrets are used here, and the
  // fake database only has the methods these routes call.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions
  return {
    DB: fakeDb(client),
    SIGNING_JWK,
    SIGNING_JWK_MLDSA,
    USER_EMAIL: "me@example.com",
  } as unknown as Cloudflare.Env;
}

async function refresh(e: Cloudflare.Env) {
  const response = await oidc.request(
    "/token",
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: "app",
        refresh_token: "r",
      }),
    },
    e,
  );
  expect(response.status).toBe(200);
  return await response.json<{ access_token: string; id_token: string }>();
}

describe("OIDC endpoints", () => {
  it("leaves ML-DSA out of the default JWKS and discovery document", async () => {
    const jwksResponse = await oidc.request("/.well-known/jwks.json", {}, env());
    const jwks = await jwksResponse.json<{
      keys: Array<{ kty: string; alg: string; d?: string; priv?: string }>;
    }>();
    expect(jwks.keys.map((k) => [k.kty, k.alg])).toEqual([["EC", "ES256"]]);
    expect(jwks.keys.some((k) => k.d || k.priv)).toBe(false);

    const discoveryResponse = await oidc.request("/.well-known/openid-configuration", {}, env());
    const discovery = await discoveryResponse.json<{
      id_token_signing_alg_values_supported: Array<string>;
    }>();
    expect(discovery.id_token_signing_alg_values_supported).toEqual(["ES256"]);
  });

  it("publishes all keys, also ML-DSA, at the full JWKS URL", async () => {
    const response = await oidc.request("/.well-known/jwks-all.json", {}, env());
    expect(response.status).toBe(200);
    const jwks = await response.json<{
      keys: Array<{ kty: string; alg: string; d?: string; priv?: string }>;
    }>();
    expect(jwks.keys.map((k) => [k.kty, k.alg])).toEqual([
      ["EC", "ES256"],
      ["AKP", "ML-DSA-44"],
    ]);
    expect(jwks.keys.some((k) => k.d || k.priv)).toBe(false);
  });

  for (const [signing_alg, expected] of [
    [null, "ES256"],
    ["ES256", "ES256"],
    ["ML-DSA-44", "ML-DSA-44"],
  ] as const) {
    it(`signs tokens with ${expected} for a client set to ${signing_alg ?? "the default"}`, async () => {
      const e = env({ client_id: "app", signing_alg });
      const tokens = await refresh(e);
      expect(decodeProtectedHeader(tokens.id_token).alg).toBe(expected);
      expect(decodeProtectedHeader(tokens.access_token).alg).toBe(expected);

      // The idp's own /userinfo accepts the access token, whichever key signed it.
      const userinfo = await oidc.request(
        "/userinfo",
        { headers: { authorization: `Bearer ${tokens.access_token}` } },
        e,
      );
      expect(userinfo.status).toBe(200);
      expect(await userinfo.json()).toMatchObject({ sub: "george", name: "George Black" });
    });
  }

  it("refuses to sign for a client set to an algorithm it doesn't know", async () => {
    const response = await oidc.request(
      "/token",
      {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: "app",
          refresh_token: "r",
        }),
      },
      env({ client_id: "app", signing_alg: "RS256" }),
    );
    expect(response.status).toBe(500);
  });
});
