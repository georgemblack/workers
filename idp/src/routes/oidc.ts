import { Hono } from "hono";
import type { Context } from "hono";
import type { JWTPayload, errors } from "jose";
import { logEvent } from "../audit";
import {
  consumeAuthCode,
  consumeRefreshToken,
  getClient,
  hashSecret,
  putAuthCode,
  putRefreshToken,
} from "../storage";
import type { AuthCodeRecord, Client } from "../storage";
import { DEFAULT_SIGNING_ALG, FULL_JWKS_PATH, JWKS_PATH, isSigningAlg, loadKeyring } from "../keys";
import type { SigningAlg } from "../keys";
import {
  clearTxCookie,
  destroySession,
  getSession,
  PENDING_AUTH_COOKIE,
  readTxCookie,
  setTxCookie,
} from "../session";
import type { PendingAuth } from "../session";
import { constantTimeEqual, nowSeconds, randomToken, sha256Base64url } from "../util";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTH_CODE_TTL_SECONDS,
  ID_TOKEN_TTL_SECONDS,
  ISSUER,
  REFRESH_TOKEN_TTL_SECONDS,
  USER_DISPLAY_NAME,
  USER_FAMILY_NAME,
  USER_GIVEN_NAME,
  USER_GROUPS,
  USER_LOCALE,
  USER_MIDDLE_NAME,
  USER_NAME,
  USER_WEBSITE,
  USER_ZONEINFO,
} from "../constants";

type Ctx = Context<{ Bindings: Cloudflare.Env }>;

export const oidc = new Hono<{ Bindings: Cloudflare.Env }>();

oidc.get("/.well-known/openid-configuration", async (c) => {
  const keyring = await loadKeyring(c.env);
  return c.json({
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/authorize`,
    token_endpoint: `${ISSUER}/token`,
    userinfo_endpoint: `${ISSUER}/userinfo`,
    jwks_uri: `${ISSUER}${JWKS_PATH}`,
    end_session_endpoint: `${ISSUER}/logout`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: keyring.compatibleSigningAlgs(),
    scopes_supported: ["openid", "profile", "email", "groups", "offline_access"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    claims_supported: [
      "sub",
      "iss",
      "aud",
      "exp",
      "iat",
      "auth_time",
      "nonce",
      "name",
      "given_name",
      "middle_name",
      "family_name",
      "preferred_username",
      "locale",
      "zoneinfo",
      "website",
      "email",
      "email_verified",
      "groups",
    ],
  });
});

// The keys that all clients can read. The discovery document points here.
oidc.get(JWKS_PATH, async (c) => {
  const keyring = await loadKeyring(c.env);
  return c.json(keyring.compatibleJwks());
});

// All keys, also ML-DSA. Give this URL to clients set to ML-DSA-44.
oidc.get(FULL_JWKS_PATH, async (c) => {
  const keyring = await loadKeyring(c.env);
  return c.json(keyring.publicJwks());
});

oidc.get("/authorize", async (c) => {
  const url = new URL(c.req.url);
  const params = url.searchParams;
  const client_id = params.get("client_id") ?? "";
  const redirect_uri = params.get("redirect_uri") ?? "";
  const response_type = params.get("response_type") ?? "";
  const scope = params.get("scope") ?? "";
  const state = params.get("state") ?? undefined;
  const nonce = params.get("nonce") ?? undefined;
  const code_challenge = params.get("code_challenge") ?? "";
  const code_challenge_method = params.get("code_challenge_method") ?? "";
  const prompt = params.get("prompt") ?? undefined;
  const max_age = params.get("max_age");

  const client = await getClient(c.env.DB, client_id);
  if (!client) {
    return c.text("invalid_client: unknown client_id", 400);
  }
  if (!client.redirect_uris.includes(redirect_uri)) {
    return c.text("invalid_request: redirect_uri not registered", 400);
  }
  if (response_type !== "code") {
    return errorRedirect(c, redirect_uri, "unsupported_response_type", state);
  }
  if (!scope.split(" ").includes("openid")) {
    return errorRedirect(c, redirect_uri, "invalid_scope", state);
  }
  if (!code_challenge || code_challenge_method !== "S256") {
    return errorRedirect(c, redirect_uri, "invalid_request", state, "PKCE S256 required");
  }

  const pending: PendingAuth = {
    client_id,
    redirect_uri,
    response_type,
    scope,
    state,
    nonce,
    code_challenge,
    code_challenge_method,
  };

  const session = await getSession(c);
  const sessionAge = session ? nowSeconds() - session.iat : Infinity;
  const needsLogin =
    !session ||
    prompt === "login" ||
    (max_age !== null && sessionAge > Number.parseInt(max_age, 10));

  if (needsLogin) {
    await setTxCookie(c, PENDING_AUTH_COOKIE, pending, 600);
    return c.redirect("/login?next=/authorize/continue");
  }

  return await issueCodeAndRedirect(c, pending, session.sub, session.iat);
});

oidc.get("/authorize/continue", async (c) => {
  const session = await getSession(c);
  if (!session) {
    return c.redirect("/login");
  }
  const pending = await readTxCookie<PendingAuth>(c, PENDING_AUTH_COOKIE);
  if (!pending) {
    return c.text("No pending authorization", 400);
  }
  clearTxCookie(c, PENDING_AUTH_COOKIE);
  return await issueCodeAndRedirect(c, pending, session.sub, session.iat);
});

async function issueCodeAndRedirect(
  c: Ctx,
  pending: PendingAuth,
  sub: string,
  authTime: number,
): Promise<Response> {
  const code = randomToken(32);
  const record: AuthCodeRecord = {
    client_id: pending.client_id,
    redirect_uri: pending.redirect_uri,
    scope: pending.scope,
    nonce: pending.nonce,
    code_challenge: pending.code_challenge,
    code_challenge_method: "S256",
    sub,
    auth_time: authTime,
  };
  await putAuthCode(c.env.DB, code, record, AUTH_CODE_TTL_SECONDS);
  const client = await getClient(c.env.DB, pending.client_id);
  await logEvent(c, {
    event: "app_sign_in",
    details: {
      client_id: pending.client_id,
      client_name: client?.name ?? null,
      scope: pending.scope,
    },
  });

  const url = new URL(pending.redirect_uri);
  url.searchParams.set("code", code);
  url.searchParams.set("iss", ISSUER);
  if (pending.state) {
    url.searchParams.set("state", pending.state);
  }
  return c.redirect(url.toString());
}

function errorRedirect(
  c: Ctx,
  redirect_uri: string,
  error: string,
  state?: string,
  description?: string,
): Response {
  const url = new URL(redirect_uri);
  url.searchParams.set("error", error);
  if (description) {
    url.searchParams.set("error_description", description);
  }
  url.searchParams.set("iss", ISSUER);
  if (state) {
    url.searchParams.set("state", state);
  }
  return Response.redirect(url.toString(), 302);
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

oidc.post("/token", async (c) => {
  const body = await c.req.parseBody();
  const grant_type = stringValue(body.grant_type);

  const auth = await authenticateClient(c, body);
  if (!auth.ok) {
    return c.json({ error: "invalid_client", error_description: auth.error }, 401);
  }
  const client = auth.client;

  if (grant_type === "authorization_code") {
    const code = stringValue(body.code);
    const redirect_uri = stringValue(body.redirect_uri);
    const code_verifier = stringValue(body.code_verifier);

    const record = await consumeAuthCode(c.env.DB, code);
    if (!record) {
      return c.json(
        {
          error: "invalid_grant",
          error_description: "code invalid or expired",
        },
        400,
      );
    }
    if (record.client_id !== client.client_id) {
      return c.json({ error: "invalid_grant", error_description: "client mismatch" }, 400);
    }
    if (record.redirect_uri !== redirect_uri) {
      return c.json({ error: "invalid_grant", error_description: "redirect_uri mismatch" }, 400);
    }
    const challenge = await sha256Base64url(code_verifier);
    if (!constantTimeEqual(challenge, record.code_challenge)) {
      return c.json({ error: "invalid_grant", error_description: "PKCE failed" }, 400);
    }

    return await issueTokens(c, {
      client,
      sub: record.sub,
      scope: record.scope,
      auth_time: record.auth_time,
      nonce: record.nonce,
    });
  }

  if (grant_type === "refresh_token") {
    const refresh_token = stringValue(body.refresh_token);
    const record = await consumeRefreshToken(c.env.DB, refresh_token);
    if (!record) {
      return c.json({ error: "invalid_grant" }, 400);
    }
    if (record.client_id !== client.client_id) {
      return c.json({ error: "invalid_grant" }, 400);
    }
    const requestedScope = stringValue(body.scope) || record.scope;
    const allowed = record.scope.split(" ");
    for (const s of requestedScope.split(" ")) {
      if (!allowed.includes(s)) {
        return c.json({ error: "invalid_scope" }, 400);
      }
    }
    return await issueTokens(c, {
      client,
      sub: record.sub,
      scope: requestedScope,
      auth_time: record.auth_time,
      nonce: record.nonce,
    });
  }

  return c.json({ error: "unsupported_grant_type" }, 400);
});

async function authenticateClient(
  c: Ctx,
  body: Record<string, string | File>,
): Promise<
  | { ok: true; client: NonNullable<Awaited<ReturnType<typeof getClient>>> }
  | { ok: false; error: string }
> {
  const authHeader = c.req.header("authorization");
  let client_id: string | undefined;
  let client_secret: string | undefined;

  if (authHeader?.toLowerCase().startsWith("basic ")) {
    try {
      const decoded = atob(authHeader.slice(6));
      const [id, ...rest] = decoded.split(":");
      client_id = id;
      client_secret = rest.join(":");
    } catch {
      return { ok: false, error: "malformed Authorization header" };
    }
  } else {
    client_id = stringValue(body.client_id) || undefined;
    client_secret = stringValue(body.client_secret) || undefined;
  }

  if (!client_id) {
    return { ok: false, error: "missing client_id" };
  }
  const client = await getClient(c.env.DB, client_id);
  if (!client) {
    return { ok: false, error: "unknown client" };
  }

  if (client.token_endpoint_auth_method === "none") {
    return { ok: true, client };
  }
  if (!client_secret) {
    return { ok: false, error: "missing client_secret" };
  }
  const provided = await hashSecret(client_secret);
  if (!client.client_secret_hash || !constantTimeEqual(provided, client.client_secret_hash)) {
    return { ok: false, error: "invalid client_secret" };
  }
  return { ok: true, client };
}

async function issueTokens(
  c: Ctx,
  args: {
    client: Client;
    sub: string;
    scope: string;
    auth_time: number;
    nonce?: string;
  },
): Promise<Response> {
  const keyring = await loadKeyring(c.env);
  const alg = signingAlgFor(args.client);
  const access_token = await keyring.sign(
    {
      iss: ISSUER,
      sub: args.sub,
      aud: args.client.client_id,
      scope: args.scope,
      token_use: "access",
    },
    ACCESS_TOKEN_TTL_SECONDS,
    alg,
  );

  const id_token_payload: IdTokenPayload = {
    iss: ISSUER,
    sub: args.sub,
    aud: args.client.client_id,
    auth_time: args.auth_time,
  };
  if (args.nonce) {
    id_token_payload.nonce = args.nonce;
  }
  Object.assign(id_token_payload, claimsForScope(c.env, args.scope, args.client));
  const id_token = await keyring.sign(id_token_payload, ID_TOKEN_TTL_SECONDS, alg);

  let refresh_token: string | undefined;
  if (args.scope.split(" ").includes("offline_access")) {
    refresh_token = randomToken(48);
    await putRefreshToken(
      c.env.DB,
      refresh_token,
      {
        client_id: args.client.client_id,
        scope: args.scope,
        sub: args.sub,
        auth_time: args.auth_time,
        nonce: args.nonce,
      },
      REFRESH_TOKEN_TTL_SECONDS,
    );
  }

  // `refresh_token` is left out of the JSON when there isn't one.
  const response = {
    access_token,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    id_token,
    scope: args.scope,
    refresh_token,
  };

  return new Response(JSON.stringify(response), {
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      pragma: "no-cache",
    },
  });
}

// The algorithm to sign a client's tokens with. A client set to an algorithm
// the idp doesn't know is a mistake in the database, so it's an error rather
// than quietly falling back to the default.
function signingAlgFor(client: Client): SigningAlg {
  const alg = client.signing_alg ?? DEFAULT_SIGNING_ALG;
  if (!isSigningAlg(alg)) {
    throw new Error(`client ${client.client_id} has an unknown signing_alg: ${alg}`);
  }
  return alg;
}

// The claims about the user that the requested scopes grant.
type Claims = {
  name?: string;
  given_name?: string;
  middle_name?: string;
  family_name?: string;
  preferred_username?: string;
  locale?: string;
  zoneinfo?: string;
  website?: string;
  email?: string;
  email_verified?: boolean;
  groups?: Array<string>;
};

type IdTokenPayload = Claims & {
  iss: string;
  sub: string;
  aud: string;
  auth_time: number;
  nonce?: string;
};

function claimsForScope(env: Cloudflare.Env, scope: string, client: Client): Claims {
  const scopes = new Set(scope.split(" "));
  const claims: Claims = {};
  if (scopes.has("profile")) {
    claims.name = USER_DISPLAY_NAME;
    claims.given_name = USER_GIVEN_NAME;
    claims.middle_name = USER_MIDDLE_NAME;
    claims.family_name = USER_FAMILY_NAME;
    claims.preferred_username = USER_NAME;
    claims.locale = USER_LOCALE;
    claims.zoneinfo = USER_ZONEINFO;
    claims.website = USER_WEBSITE;
  }
  if (scopes.has("email")) {
    // Older clients have no email of their own and get the default one.
    claims.email = client.email ?? env.USER_EMAIL;
    claims.email_verified = true;
  }
  if (scopes.has("groups")) {
    claims.groups = USER_GROUPS;
  }
  return claims;
}

oidc.get("/userinfo", (c) => userinfo(c));
oidc.post("/userinfo", (c) => userinfo(c));

async function userinfo(c: Ctx): Promise<Response> {
  const auth = c.req.header("authorization");
  if (!auth?.toLowerCase().startsWith("bearer ")) {
    return invalidToken("missing bearer token");
  }
  const token = auth.slice(7);
  let payload: JWTPayload;
  const keyring = await loadKeyring(c.env);
  try {
    ({ payload } = await keyring.verify(token, { issuer: ISSUER }));
  } catch {
    return invalidToken("token verification failed");
  }

  if (payload.token_use !== "access") {
    return invalidToken("not an access token");
  }
  const aud = typeof payload.aud === "string" ? payload.aud : null;
  const client = aud ? await getClient(c.env.DB, aud) : null;
  if (!client) {
    return invalidToken("unknown audience");
  }

  const sub = stringValue(payload.sub);
  const scope = stringValue(payload.scope);
  return c.json({
    sub,
    ...claimsForScope(c.env, scope, client),
  });
}

function invalidToken(description: string): Response {
  return new Response("", {
    status: 401,
    headers: {
      "www-authenticate": `Bearer error="invalid_token", error_description="${description}"`,
    },
  });
}

// Sign-out, following OpenID Connect RP-Initiated Logout. Apps send you here
// (by GET or POST) to sign out, and can ask to be sent back afterwards.
oidc.on(["GET", "POST"], "/logout", async (c) => {
  const params =
    c.req.method === "POST"
      ? new URLSearchParams(await c.req.parseBody<Record<string, string>>())
      : new URL(c.req.url).searchParams;

  const hint = await checkIdTokenHint(c.env, params.get("id_token_hint"));
  const validHint = hint === "invalid" ? null : hint;
  const clientIdParam = params.get("client_id");
  // A bad hint, or a client_id that doesn't match the hint, means we can't
  // trust where the request came from, so we won't redirect anywhere.
  const trusted =
    hint !== "invalid" && !(validHint && clientIdParam && clientIdParam !== validHint.aud);
  const clientId = validHint?.aud ?? clientIdParam;

  // Without a valid hint for the signed-in user, anyone could link here, so
  // ask first. The confirmation page posts back here with confirm=1, which is
  // only accepted from this site's own pages.
  const session = await getSession(c);
  const hintMatchesSession = trusted && validHint !== null && validHint.sub === session?.sub;
  const confirmed =
    c.req.method === "POST" &&
    params.get("confirm") === "1" &&
    c.req.header("origin") === new URL(c.req.url).origin;
  if (session && !hintMatchesSession && !confirmed) {
    params.delete("confirm");
    return c.redirect(`/signout?${params.toString()}`, 303);
  }

  destroySession(c);
  if (session) {
    await logEvent(c, { event: "sign_out", details: { client_id: trusted ? clientId : null } });
  }

  const redirectUri = params.get("post_logout_redirect_uri");
  if (trusted && clientId && redirectUri) {
    const client = await getClient(c.env.DB, clientId);
    if (client?.post_logout_redirect_uris.includes(redirectUri)) {
      const url = new URL(redirectUri);
      const state = params.get("state");
      if (state) {
        url.searchParams.set("state", state);
      }
      return c.redirect(url.toString(), 303);
    }
  }
  return c.redirect("/signout?done=1", 303);
});

// Checks an ID token we issued earlier, passed as a hint about who is signing
// out. Expired tokens are fine, since apps often keep them long after.
async function checkIdTokenHint(
  env: Cloudflare.Env,
  token: string | null,
): Promise<{ sub: string; aud: string } | "invalid" | null> {
  if (!token) {
    return null;
  }
  const keyring = await loadKeyring(env);
  let claims: JWTPayload;
  try {
    ({ payload: claims } = await keyring.verify(token, { issuer: ISSUER }));
  } catch (error) {
    if (!isExpiredError(error)) {
      return "invalid";
    }
    claims = error.payload;
  }
  if (claims.iss !== ISSUER) {
    return "invalid";
  }
  const aud = Array.isArray(claims.aud) ? claims.aud[0] : claims.aud;
  if (typeof claims.sub !== "string" || typeof aud !== "string") {
    return "invalid";
  }
  return { sub: claims.sub, aud };
}

function isExpiredError(error: unknown): error is errors.JWTExpired {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ERR_JWT_EXPIRED"
  );
}
