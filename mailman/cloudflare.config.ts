import { bindings, defineConfig, triggers } from "cf/config";

/**
 * Secrets (set via `cf workers secrets update`). They must be declared in
 * `env` below, otherwise `cf deploy` removes them from the deployed worker:
 *  - FASTMAIL_API_KEY           Fastmail JMAP API token
 *  - NOTIFICATION_WEBHOOK_URL   Webhook URL for push notifications
 */
export default defineConfig({
  accountId: "bc4564dd499c0a9b8a7bb79c9bd5ea6d",
  worker: {
    name: "mailman",
    compatibilityDate: "2026-03-01",
    compatibilityFlags: ["temporal"],
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        invocationLogs: true,
      },
      issues: {
        enabled: true,
      },
    },
    domains: ["mailman.george.black"],
    // Every 10 minutes, sort new email.
    triggers: [triggers.scheduled({ schedule: "*/10 * * * *" })],
    env: {
      AI: bindings.ai(),
      STATE: bindings.kv({ id: "a134a310029e4f2aa01cdc9599a78dde" }),
      FASTMAIL_API_KEY: bindings.secret(),
      NOTIFICATION_WEBHOOK_URL: bindings.secret(),
      // Newsletters and articles go to the newspaper worker, for the Kindle.
      NEWSPAPER: bindings.worker({ worker: "newspaper", exportName: "NewspaperService" }),
    },
  },
});
