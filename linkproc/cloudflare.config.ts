import { bindings, defineConfig, triggers } from "cf/config";

/**
 * Secrets (set via `cf workers secrets update`). They must be declared in
 * `env` below, otherwise `cf deploy` removes them from the deployed worker:
 *  - CF_API_TOKEN   API token for the Browser Rendering API
 */
export default defineConfig({
  accountId: "bc4564dd499c0a9b8a7bb79c9bd5ea6d",
  worker: {
    name: "linkproc",
    compatibilityDate: "2025-09-02",
    entrypoint: "src/index.ts",
    // Queue consumer only: there's nothing to visit over HTTP.
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
    },
    triggers: [triggers.queue({ name: "linkmgr-queue" })],
    env: {
      // The linkmgr database, shared with the linkmgr worker.
      DB: bindings.d1({
        name: "linkmgr",
        id: "11314889-4638-4543-a04e-2c5adf94c613",
      }),
      CF_ACCOUNT_ID: bindings.text("bc4564dd499c0a9b8a7bb79c9bd5ea6d"),
      CF_API_TOKEN: bindings.secret(),
    },
  },
});
