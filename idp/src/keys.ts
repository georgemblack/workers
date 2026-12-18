import {
  CompactSign,
  SignJWT,
  calculateJwkThumbprint,
  compactVerify,
  createLocalJWKSet,
  importJWK,
  jwtVerify,
} from "jose";
import type { JSONWebKeySet, JWK, JWTPayload, JWTVerifyOptions, JWTVerifyResult } from "jose";
import { base64urlDecode, parseOwnJson } from "./util";

// The algorithms tokens can be signed with. Each client can pick one; clients
// that haven't picked one get the default. ML-DSA-44 is post-quantum (RFC 9964).
export const SIGNING_ALGS = ["ES256", "ML-DSA-44"] as const;
export type SigningAlg = (typeof SIGNING_ALGS)[number];
export const DEFAULT_SIGNING_ALG: SigningAlg = "ES256";

// Algorithms with a key type that some clients can't read, such as ML-DSA's
// "AKP". Some clients (like Tailscale) reject the whole JWKS when it has a key
// type they don't know. So the default JWKS and the discovery document leave
// these out, and only the full JWKS has them. A client set to one of these
// algorithms must use the full JWKS URL.
const NEW_KEY_ALGS: ReadonlySet<SigningAlg> = new Set(["ML-DSA-44"]);

// Where the two key sets are published, relative to the issuer.
export const JWKS_PATH = "/.well-known/jwks.json";
export const FULL_JWKS_PATH = "/.well-known/jwks-all.json";

export function isSigningAlg(value: unknown): value is SigningAlg {
  return SIGNING_ALGS.some((alg) => alg === value);
}

// Active keys sign new tokens. Retired keys sign nothing, but stay published so
// tokens they signed earlier can still be checked until they expire.
export type KeyStatus = "active" | "retired";

export interface SigningKey {
  kid: string;
  alg: SigningAlg;
  status: KeyStatus;
  privateKey: CryptoKey;
  // What's published in the JWKS. Never has private fields.
  publicJwk: JWK;
}

// Every key the idp holds. It picks the key to sign with by algorithm, and
// checks tokens by the key ID (`kid`) in their header.
export class Keyring {
  readonly #keys: Array<SigningKey>;
  readonly #jwks: ReturnType<typeof createLocalJWKSet>;

  private constructor(keys: Array<SigningKey>) {
    this.#keys = keys;
    this.#jwks = createLocalJWKSet(this.publicJwks());
  }

  // Builds a keyring from private JWKs. Throws if any key is malformed, or if
  // the keys together don't make sense (see the checks below).
  static async load(entries: Array<{ jwk: JWK; status: KeyStatus }>): Promise<Keyring> {
    const keys = await Promise.all(entries.map(({ jwk, status }) => importSigningKey(jwk, status)));

    const kids = new Set<string>();
    const activeAlgs = new Set<SigningAlg>();
    for (const key of keys) {
      if (kids.has(key.kid)) {
        throw new Error(`two signing keys share the kid "${key.kid}"`);
      }
      kids.add(key.kid);
      if (key.status === "active") {
        if (activeAlgs.has(key.alg)) {
          throw new Error(`more than one active ${key.alg} signing key`);
        }
        activeAlgs.add(key.alg);
      }
    }
    if (!activeAlgs.has(DEFAULT_SIGNING_ALG)) {
      throw new Error(`no active ${DEFAULT_SIGNING_ALG} signing key (the default)`);
    }

    // Keep a fixed order, so the JWKS doesn't shuffle between deploys.
    keys.sort((a, b) => SIGNING_ALGS.indexOf(a.alg) - SIGNING_ALGS.indexOf(b.alg));
    return new Keyring(keys);
  }

  // The algorithms that have an active key, so new tokens can be signed with them.
  signingAlgs(): Array<SigningAlg> {
    return SIGNING_ALGS.filter((alg) =>
      this.#keys.some((k) => k.alg === alg && k.status === "active"),
    );
  }

  // All public keys. Published at FULL_JWKS_PATH.
  publicJwks(): JSONWebKeySet {
    return { keys: this.#keys.map((key) => key.publicJwk) };
  }

  // The public keys that all clients can read, without NEW_KEY_ALGS.
  // Published at JWKS_PATH, which the discovery document points to.
  compatibleJwks(): JSONWebKeySet {
    return {
      keys: this.#keys.filter((key) => !NEW_KEY_ALGS.has(key.alg)).map((key) => key.publicJwk),
    };
  }

  // The signing algorithms for the discovery document, without NEW_KEY_ALGS.
  compatibleSigningAlgs(): Array<SigningAlg> {
    return this.signingAlgs().filter((alg) => !NEW_KEY_ALGS.has(alg));
  }

  signer(alg: SigningAlg): SigningKey {
    const key = this.#keys.find((k) => k.alg === alg && k.status === "active");
    if (!key) {
      throw new Error(`no active ${alg} signing key`);
    }
    return key;
  }

  async sign(payload: JWTPayload, ttlSeconds: number, alg: SigningAlg): Promise<string> {
    const key = this.signer(alg);
    const now = Math.floor(Date.now() / 1000);
    return await new SignJWT(payload)
      .setProtectedHeader({ alg: key.alg, kid: key.kid, typ: "JWT" })
      .setIssuedAt(now)
      .setExpirationTime(now + ttlSeconds)
      .sign(key.privateKey);
  }

  // Checks a token this idp signed, with any published key (active or retired).
  async verify(token: string, options: JWTVerifyOptions): Promise<JWTVerifyResult> {
    const algorithms = [...new Set(this.#keys.map((key) => key.alg))];
    return await jwtVerify(token, this.#jwks, { ...options, algorithms });
  }
}

// The secrets that each hold one private signing key as a JWK. Each key says
// which algorithm it's for, so the secret's name doesn't matter. Only
// SIGNING_JWK (the default ES256 key) is required.
const KEY_SECRETS = ["SIGNING_JWK", "SIGNING_JWK_MLDSA"] as const;

let cached: { source: string; keyring: Promise<Keyring> } | null = null;

// The keyring built from the worker's secrets. It's built once and reused,
// unless the secrets change.
export function loadKeyring(env: Cloudflare.Env): Promise<Keyring> {
  if (!env.SIGNING_JWK) {
    return Promise.reject(new Error("SIGNING_JWK secret not configured"));
  }
  const values = KEY_SECRETS.flatMap((name) => {
    const value = env[name];
    return value ? [value] : [];
  });
  const source = values.join("\n");
  if (cached?.source === source) {
    return cached.keyring;
  }

  const keyring = Keyring.load(
    values.map((value) => ({ jwk: parseOwnJson<JWK>(value), status: "active" })),
  );
  cached = { source, keyring };
  // Don't hold on to a failure, so the next request tries again.
  keyring.catch(() => {
    if (cached?.keyring === keyring) {
      cached = null;
    }
  });
  return keyring;
}

async function importSigningKey(jwk: JWK, status: KeyStatus): Promise<SigningKey> {
  const alg = jwk.alg;
  if (!isSigningAlg(alg)) {
    throw new Error(`signing key has an unsupported alg: ${String(alg)}`);
  }
  if (jwk.use !== undefined && jwk.use !== "sig") {
    throw new Error(`signing key ${jwk.kid ?? ""} has use "${jwk.use}", not "sig"`);
  }

  const publicJwk = publicPart(jwk, alg);
  // Keys without an ID get their RFC 7638 thumbprint, which is unique to the key.
  const kid = jwk.kid ?? (await calculateJwkThumbprint(publicJwk));
  publicJwk.kid = kid;
  publicJwk.use = "sig";

  const privateKey = await importJWK(jwk, alg);
  const publicKey = await importJWK(publicJwk, alg);
  // importJWK only returns raw bytes for symmetric keys, which never get this far.
  if (ArrayBuffer.isView(privateKey) || ArrayBuffer.isView(publicKey)) {
    throw new Error(`signing key ${kid} isn't an asymmetric key`);
  }

  // Sign something and check it, to catch a public key that doesn't belong to
  // the private key. Otherwise every token would fail to verify.
  const test = await new CompactSign(new TextEncoder().encode("keyring self-test"))
    .setProtectedHeader({ alg })
    .sign(privateKey);
  try {
    await compactVerify(test, publicKey);
  } catch {
    throw new Error(`signing key ${kid}: the public key doesn't match the private key`);
  }

  return { kid, alg, status, privateKey, publicJwk };
}

// The public half of a private JWK, copying only the fields that are safe to
// publish. Also checks the key has the shape its algorithm needs.
function publicPart(jwk: JWK, alg: SigningAlg): JWK {
  switch (alg) {
    case "ES256": {
      if (jwk.kty !== "EC" || jwk.crv !== "P-256") {
        throw new Error("an ES256 signing key must be an EC P-256 key");
      }
      if (!jwk.x || !jwk.y || !jwk.d) {
        throw new Error("an ES256 signing key must be a private key with x, y and d");
      }
      return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, alg };
    }
    case "ML-DSA-44": {
      if (jwk.kty !== "AKP") {
        throw new Error("an ML-DSA signing key must have kty AKP");
      }
      if (!jwk.pub || !jwk.priv) {
        throw new Error("an ML-DSA signing key must be a private key with pub and priv");
      }
      // RFC 9964 stores only the 32-byte seed the full private key is made from.
      if (base64urlDecode(jwk.priv).length !== 32) {
        throw new Error("an ML-DSA signing key's priv must be the 32-byte seed");
      }
      return { kty: "AKP", alg, pub: jwk.pub };
    }
  }
}
