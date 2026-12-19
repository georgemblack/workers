import { bindings, defineConfig, triggers } from "cf/config";

/**
 * Secrets (set via `cf workers secrets update`). They must be declared in
 * `env` below, otherwise `cf deploy` removes them from the deployed worker:
 *  - KINDLE_EMAIL   The Kindle's "Send to Kindle" email address
 */
export default defineConfig({
  accountId: "bc4564dd499c0a9b8a7bb79c9bd5ea6d",
  worker: {
    name: "newspaper",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/index.ts",
    workersDev: true,
    previewUrls: false,
    observability: {
      enabled: true,
    },
    // The UI is a single-page app. API requests always go to the worker.
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    // 5 PM in Chicago is 22:00 UTC in summer and 23:00 UTC in winter. The
    // worker runs at both times and sends only once. See src/index.ts.
    triggers: [triggers.scheduled({ schedule: "0 22,23 * * *" })],
    env: {
      DB: bindings.d1({
        name: "newspaper",
        id: "102a9675-31a8-4900-859e-e72565143e63",
      }),
      ASSETS: bindings.assets(),
      // The "Newspaper" Access app's audience (AUD) tag. Not a secret.
      ACCESS_AUD: bindings.text("0311ed1cdeabf5884659e99aae6bf9584cc97c6904805ec4d4f652ce72b4e441"),
      // Can send only from the newspaper's own address.
      EMAIL: bindings.sendEmail({ allowedSenderAddresses: ["automations@georgeblack.dev"] }),
      // The address the newspaper comes from. It must be on a domain onboarded
      // to Email Sending, and on the Kindle's approved sender list.
      SENDER_EMAIL: bindings.text("automations@georgeblack.dev"),
      // "true" sends the email. Any other value only builds the EPUB and logs
      // what it would send.
      SEND_ENABLED: bindings.text("true"),
      KINDLE_EMAIL: bindings.secret(),
    },
  },
});
