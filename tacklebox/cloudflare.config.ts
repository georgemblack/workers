import { defineConfig } from "cf/config";

// tacklebox is in its own account, apart from the other workers.
export default defineConfig({
  accountId: "d2c79054532b29379a02972214ef7e67",
  worker: {
    name: "tacklebox",
    compatibilityDate: "2026-05-03",
    observability: {
      enabled: true,
    },
    // Static assets only. `pnpm run deploy` uploads ./public with `cf deploy ./public`.
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "single-page-application",
    },
    domains: ["tackleboxapp.net"],
  },
});
