import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  accountId: "bc4564dd499c0a9b8a7bb79c9bd5ea6d",
  worker: {
    name: "goblin",
    compatibilityDate: "2026-03-17",
    entrypoint: "src/index.ts",
    // Queue consumer only: there's nothing to visit over HTTP.
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
    },
    // Process one gringotts transaction at a time.
    triggers: [
      triggers.queue({
        name: "gringotts-queue",
        maxBatchSize: 1,
        maxConcurrency: 1,
        retryDelay: 10,
      }),
    ],
    env: {
      // The gringotts database, shared with the gringotts worker.
      DB: bindings.d1({
        name: "gringotts",
        id: "7eb6e3a4-cad9-4fc9-b0e6-216555e33bbd",
      }),
      AI: bindings.ai(),
    },
  },
});
