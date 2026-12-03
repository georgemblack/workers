import { bindings, defineConfig } from "cf/config";

/**
 * Secrets (set via `cf workers secrets update`). They must be declared in
 * `env` below, otherwise `cf deploy` removes them from the deployed worker:
 *  - SIGNING_JWK         JSON of the ES256 private key (JWK). The default signing key.
 *  - SIGNING_JWK_MLDSA   JSON of the ML-DSA-44 private key (JWK), for clients set to
 *                        post-quantum signing. Optional.
 *  - BOOTSTRAP_SECRET    Only needed to enroll the first passkey. It's normally not
 *                        set, so it's left out of `env`. See the README.
 *  - SESSION_SECRET      HMAC key for signing session cookies
 *  - USER_EMAIL          Email address returned in the `email` claim
 *  - BRRR_URL            Brrr webhook URL for sign-in push notifications
 */
export default defineConfig({
  accountId: "bc4564dd499c0a9b8a7bb79c9bd5ea6d",
  worker: {
    name: "idp",
    compatibilityDate: "2026-05-03",
    // webcrypto_modern_algorithms turns on ML-DSA in Web Crypto.
    compatibilityFlags: ["nodejs_compat", "webcrypto_modern_algorithms"],
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
    },
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
    },
    domains: ["idp.george.black"],
    env: {
      DB: bindings.d1({
        name: "idp",
        id: "8bd2f6a9-bf22-4d19-aba5-a387aa9d3407",
      }),
      ASSETS: bindings.assets(),
      SIGNING_JWK: bindings.secret(),
      SIGNING_JWK_MLDSA: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      USER_EMAIL: bindings.secret(),
      BRRR_URL: bindings.secret(),
    },
  },
});
