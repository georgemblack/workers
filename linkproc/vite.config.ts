import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare as cloudflarePlugin } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // Builds the worker from cloudflare.config.ts.
  plugins: [cloudflarePlugin()],
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, ".cloudflare/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    // Workers log through the console, which Cloudflare collects as Workers Logs.
    overrides: [{ files: ["src/**"], rules: { "no-console": "off" } }],
    options: { typeAware: true, typeCheck: true },
  },
  fmt: {
    ignorePatterns: ["*.gen.ts", ".cloudflare/**"],
  },
  test: {
    passWithNoTests: true,
  },
});
