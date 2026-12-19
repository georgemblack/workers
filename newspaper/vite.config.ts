import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: { ignorePatterns: [".cloudflare/**"] },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, ".cloudflare/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    // Worker code logs through the console, which Cloudflare collects as Workers Logs.
    overrides: [{ files: ["src/**"], rules: { "no-console": "off" } }],
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    passWithNoTests: true,
    // Tests run in Node, which doesn't have the Workers runtime's modules.
    alias: { "cloudflare:workers": new URL("src/test-workers.ts", import.meta.url).pathname },
  },
});
