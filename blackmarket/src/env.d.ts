declare namespace Cloudflare {
  interface Env {
    // "true" only in .dev.vars when running locally: skips the Access check.
    // Never set it on the deployed worker.
    LOCAL_DEV?: string;
  }
}
