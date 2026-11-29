import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, "worker-configuration.d.ts"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    // Workers log through the console, which Cloudflare collects as Workers Logs.
    overrides: [{ files: ["src/**"], rules: { "no-console": "off" } }],
    options: { typeAware: true, typeCheck: true },
  },
  fmt: {
    ignorePatterns: ["*.gen.ts", "worker-configuration.d.ts"],
  },
  test: {
    passWithNoTests: true,
  },
});
