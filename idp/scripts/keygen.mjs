#!/usr/bin/env node
// Generate a private JWK for one of the IdP's signing keys.
//
//   pnpm -s run keygen                 ES256 key, for SIGNING_JWK
//   pnpm -s run keygen -- ML-DSA-44    ML-DSA-44 key, for SIGNING_JWK_MLDSA
//
// The private JWK goes to stdout as one line, ready to store as a secret. The
// public half goes to stderr for reference; it's published at
// /.well-known/jwks.json. The key ID (kid) is the key's RFC 7638 thumbprint.

import { generateKeyPairSync } from "node:crypto";
import { calculateJwkThumbprint } from "jose";

const alg = process.argv.slice(2).find((arg) => arg !== "--") ?? "ES256";

const { publicKey, privateKey } = generateKeyPair(alg);

// Node writes ML-DSA keys in the RFC 9964 shape: kty "AKP", alg, pub, and the
// 32-byte seed as priv.
const publicJwk = { ...publicKey.export({ format: "jwk" }), alg, use: "sig" };
const kid = await calculateJwkThumbprint(publicJwk);
const jwk = { ...privateKey.export({ format: "jwk" }), alg, use: "sig", kid };
publicJwk.kid = kid;

console.error("# Public JWK (for reference; published at /.well-known/jwks.json):");
console.error(JSON.stringify(publicJwk, null, 2));
console.error("");
console.error("# Private JWK, to store as a secret (see the README):");
process.stdout.write(JSON.stringify(jwk));

function generateKeyPair(alg) {
  if (alg === "ES256") {
    return generateKeyPairSync("ec", { namedCurve: "P-256" });
  }
  if (alg === "ML-DSA-44") {
    return generateKeyPairSync("ml-dsa-44");
  }
  console.error(`Unsupported algorithm "${alg}". Use ES256 or ML-DSA-44.`);
  process.exit(1);
}
