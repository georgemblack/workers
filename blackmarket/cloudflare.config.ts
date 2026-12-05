import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  accountId: "bc4564dd499c0a9b8a7bb79c9bd5ea6d",
  worker: {
    name: "blackmarket",
    compatibilityDate: "2026-11-01",
    compatibilityFlags: ["nodejs_compat", "temporal"],
    entrypoint: "src/index.ts",
    workersDev: true,
    previewUrls: false,
    observability: {
      enabled: true,
    },
    // The admin UI is a single-page app: any path that isn't a file gets
    // index.html, and the app's router takes it from there. API requests
    // always go to the worker.
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    // Every 15 minutes the worker checks whether the market should move or
    // payday has arrived. See src/scheduler.ts.
    triggers: [triggers.scheduled({ schedule: "*/15 * * * *" })],
    env: {
      DB: bindings.d1({
        name: "blackmarket",
        id: "e379887e-8af1-4654-81e3-c3f53085bec5",
      }),
      ASSETS: bindings.assets(),
      // The "Black Market" Access app's audience (AUD) tag. Not a secret.
      ACCESS_AUD: bindings.text("50309083b202c81e8d779d899dcfb78d4f8b7aeca911aa5292f03a11c4c11038"),
    },
  },
});
