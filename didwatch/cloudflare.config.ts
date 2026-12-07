import { bindings, defineConfig, triggers } from "cf/config";

/**
 * Secrets (set via `cf workers secrets update`). They must be declared in
 * `env` below, otherwise `cf deploy` removes them from the deployed worker:
 *  - BRRR_URL   Brrr webhook URL for change alerts
 */
export default defineConfig({
  accountId: "bc4564dd499c0a9b8a7bb79c9bd5ea6d",
  worker: {
    name: "didwatch",
    compatibilityDate: "2026-11-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/index.ts",
    // Cron only: there's nothing to visit over HTTP.
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
    },
    // Every 6 hours, check whether the DID document has changed.
    triggers: [triggers.scheduled({ schedule: "0 */6 * * *" })],
    env: {
      // Holds the last copy of the DID document we saw.
      KV: bindings.kv({ id: "14f62d541f0543b4ad7739ec05febdda" }),
      // The DID to watch (george.black). Not a secret.
      DID: bindings.text("did:plc:n26uge5dhwhq7lskqadwx7vx"),
      BRRR_URL: bindings.secret(),
    },
  },
});
