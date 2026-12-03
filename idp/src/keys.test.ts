import { generateKeyPairSync } from "node:crypto";
import { decodeProtectedHeader } from "jose";
import type { JWK } from "jose";
import { describe, expect, it } from "vite-plus/test";
import { Keyring, loadKeyring } from "./keys";
import type { KeyStatus } from "./keys";

// A fresh private JWK, shaped like the ones scripts/keygen.mjs writes.
function privateJwk(alg: "ES256" | "ML-DSA-44", kid?: string): JWK {
  const { privateKey } =
    alg === "ES256"
      ? generateKeyPairSync("ec", { namedCurve: "P-256" })
      : generateKeyPairSync("ml-dsa-44");
  return { ...privateKey.export({ format: "jwk" }), alg, use: "sig", kid };
}

function load(...keys: Array<JWK | [JWK, KeyStatus]>) {
  return Keyring.load(
    keys.map((key) =>
      Array.isArray(key) ? { jwk: key[0], status: key[1] } : { jwk: key, status: "active" },
    ),
  );
}

function env(values: { SIGNING_JWK?: string; SIGNING_JWK_MLDSA?: string }): Cloudflare.Env {
  // Only the signing secrets are read.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return values as Cloudflare.Env;
}

const payload = { iss: "https://idp.test", sub: "george", aud: "client" };

describe("Keyring", () => {
  it("signs with the active key for each algorithm and verifies both", async () => {
    const keyring = await load(privateJwk("ES256", "ec"), privateJwk("ML-DSA-44", "pq"));
    expect(keyring.signingAlgs()).toEqual(["ES256", "ML-DSA-44"]);

    for (const [alg, kid] of [
      ["ES256", "ec"],
      ["ML-DSA-44", "pq"],
    ] as const) {
      const token = await keyring.sign(payload, 60, alg);
      expect(decodeProtectedHeader(token)).toEqual({ alg, kid, typ: "JWT" });
      const { payload: claims } = await keyring.verify(token, { issuer: "https://idp.test" });
      expect(claims.sub).toBe("george");
    }
  });

  it("publishes only public fields, in a fixed order", async () => {
    const keyring = await load(privateJwk("ML-DSA-44", "pq"), privateJwk("ES256", "ec"));
    const [ec, pq] = keyring.publicJwks().keys;
    expect(Object.keys(ec).toSorted()).toEqual(["alg", "crv", "kid", "kty", "use", "x", "y"]);
    expect(Object.keys(pq).toSorted()).toEqual(["alg", "kid", "kty", "pub", "use"]);
    expect(pq).toMatchObject({ kty: "AKP", alg: "ML-DSA-44", kid: "pq", use: "sig" });
  });

  it("gives keys without a kid their RFC 7638 thumbprint", async () => {
    const keyring = await load(privateJwk("ES256"), privateJwk("ML-DSA-44"));
    for (const key of keyring.publicJwks().keys) {
      expect(key.kid).toMatch(/^[\w-]{43}$/);
    }
  });

  it("rejects tokens from a key it doesn't hold", async () => {
    const keyring = await load(privateJwk("ES256", "ec"));
    const other = await load(privateJwk("ES256", "other"));
    const token = await other.sign(payload, 60, "ES256");
    await expect(keyring.verify(token, {})).rejects.toThrow();
  });

  it("rejects a token whose header claims another key's algorithm", async () => {
    const keyring = await load(privateJwk("ES256", "ec"), privateJwk("ML-DSA-44", "pq"));
    const token = await keyring.sign(payload, 60, "ES256");
    // Same signature, but the header now says it's the ML-DSA key.
    const header = Buffer.from(JSON.stringify({ alg: "ML-DSA-44", kid: "pq", typ: "JWT" }));
    const forged = [header.toString("base64url"), ...token.split(".").slice(1)].join(".");
    await expect(keyring.verify(forged, {})).rejects.toThrow();
  });

  it("keeps verifying with retired keys, but never signs with them", async () => {
    const oldKey = privateJwk("ML-DSA-44", "old");
    const before = await load(privateJwk("ES256", "ec"), oldKey);
    const token = await before.sign(payload, 60, "ML-DSA-44");

    const after = await load(privateJwk("ES256", "ec"), [oldKey, "retired"]);
    expect(after.signingAlgs()).toEqual(["ES256"]);
    expect(() => after.signer("ML-DSA-44")).toThrow("no active ML-DSA-44 signing key");
    await expect(after.verify(token, {})).resolves.toBeTruthy();
  });

  it("rotates: a new active key signs while the retired one still verifies", async () => {
    const oldKey = privateJwk("ES256", "old");
    const keyring = await load([oldKey, "retired"], privateJwk("ES256", "new"));
    expect(keyring.signer("ES256").kid).toBe("new");
    expect(keyring.publicJwks().keys.map((k) => k.kid)).toEqual(["old", "new"]);
  });

  describe("refuses to load", () => {
    it("without an active default (ES256) key", async () => {
      await expect(load(privateJwk("ML-DSA-44"))).rejects.toThrow("no active ES256");
    });

    it("two active keys for one algorithm", async () => {
      await expect(load(privateJwk("ES256", "a"), privateJwk("ES256", "b"))).rejects.toThrow(
        "more than one active ES256",
      );
    });

    it("two keys with the same kid", async () => {
      await expect(load(privateJwk("ES256", "a"), privateJwk("ML-DSA-44", "a"))).rejects.toThrow(
        'share the kid "a"',
      );
    });

    it("an algorithm it doesn't support", async () => {
      const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const rsa = { ...privateKey.export({ format: "jwk" }), alg: "RS256" };
      await expect(load(privateJwk("ES256"), rsa)).rejects.toThrow("unsupported alg: RS256");
    });

    it("a key whose kty doesn't fit its alg", async () => {
      const wrong = { ...privateJwk("ES256"), alg: "ML-DSA-44" };
      await expect(load(privateJwk("ES256"), wrong)).rejects.toThrow("must have kty AKP");
    });

    it("a public key with no private half", async () => {
      const { d: _d, ...publicOnly } = privateJwk("ES256");
      await expect(load(publicOnly)).rejects.toThrow("must be a private key");
    });

    it("an ML-DSA key stored as more than the 32-byte seed", async () => {
      const key = privateJwk("ML-DSA-44");
      const longPriv = Buffer.alloc(64, 1).toString("base64url");
      await expect(load(privateJwk("ES256"), { ...key, priv: longPriv })).rejects.toThrow(
        "32-byte seed",
      );
    });

    it("a key whose public half belongs to another key", async () => {
      const key = privateJwk("ML-DSA-44");
      const mismatched = { ...key, pub: privateJwk("ML-DSA-44").pub };
      await expect(load(privateJwk("ES256"), mismatched)).rejects.toThrow();
    });

    it("a key marked for something other than signing", async () => {
      await expect(load({ ...privateJwk("ES256"), use: "enc" })).rejects.toThrow('not "sig"');
    });
  });
});

describe("loadKeyring", () => {
  it("only offers ES256 when the ML-DSA secret isn't set", async () => {
    const keyring = await loadKeyring(env({ SIGNING_JWK: JSON.stringify(privateJwk("ES256")) }));
    expect(keyring.signingAlgs()).toEqual(["ES256"]);
  });

  it("loads both secrets, and reuses the keyring until they change", async () => {
    const values = {
      SIGNING_JWK: JSON.stringify(privateJwk("ES256")),
      SIGNING_JWK_MLDSA: JSON.stringify(privateJwk("ML-DSA-44")),
    };
    const first = await loadKeyring(env(values));
    expect(first.signingAlgs()).toEqual(["ES256", "ML-DSA-44"]);
    expect(await loadKeyring(env({ ...values }))).toBe(first);
    expect(await loadKeyring(env({ SIGNING_JWK: values.SIGNING_JWK }))).not.toBe(first);
  });

  it("fails without SIGNING_JWK", async () => {
    await expect(loadKeyring(env({}))).rejects.toThrow("SIGNING_JWK secret not configured");
  });

  it("tries again after a failure instead of remembering it", async () => {
    const good = JSON.stringify(privateJwk("ES256"));
    const broken = JSON.stringify({ ...privateJwk("ML-DSA-44"), priv: "AAAA" });
    await expect(
      loadKeyring(env({ SIGNING_JWK: good, SIGNING_JWK_MLDSA: broken })),
    ).rejects.toThrow();
    await expect(loadKeyring(env({ SIGNING_JWK: good }))).resolves.toBeTruthy();
  });
});
