import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  accountId: "bc4564dd499c0a9b8a7bb79c9bd5ea6d",
  worker: {
    name: "tbdev",
    compatibilityDate: "2026-07-03",
    // Lets the cron job call this worker's own workers.dev URL over the public internet.
    compatibilityFlags: ["global_fetch_strictly_public"],
    entrypoint: "src/index.ts",
    workersDev: true,
    previewUrls: true,
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 0.1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
      },
      issues: {
        enabled: true,
      },
    },
    // Static assets from ./public, which is Vite's public folder.
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
      runWorkerFirst: true,
    },
    triggers: [triggers.scheduled({ schedule: "*/2 * * * *" })],
    env: {
      ASSETS: bindings.assets(),
      TBDEV_ENV: bindings.text("test"),
      AI: bindings.ai(),
      BROWSER: bindings.browser(),
      ANALYTICS: bindings.analyticsEngineDataset({ name: "tbdev_analytics" }),
      VERSION_METADATA: bindings.versionMetadata(),
      RATE_LIMITER: bindings.rateLimit({
        namespace: "1001",
        simple: { limit: 100, period: 60 },
      }),
      KV: bindings.kv({ id: "4e4803a65cd9417ea08920d8b7cca69b" }),
      DB: bindings.d1({
        name: "tbdev",
        id: "69975128-9bf7-4bc3-a9e7-acb8b40f05f7",
        dev: { remote: true },
      }),
      BUCKET: bindings.r2({ name: "tbdev-bucket" }),
      VECTORIZE: bindings.vectorize({ name: "tbdev-vectorize" }),
      QUEUE: bindings.queue({ name: "tbdev-queue" }),
      MTLS_CERT: bindings.mtlsCertificate({ id: "7cfe856b-1421-451b-a85e-651947fa2155" }),
      SEND_EMAIL: bindings.sendEmail(),
    },
  },
});
