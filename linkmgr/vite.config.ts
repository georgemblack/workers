import cloudflareLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins } from "vite-plus";

const config = defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  fmt: {
    ignorePatterns: [".cloudflare/**", "src/routeTree.gen.ts"],
  },
  lint: {
    extends: [cloudflareLint],
    env: cloudflareLint.env,
    ignorePatterns: [...cloudflareLint.ignorePatterns, ".cloudflare/**", "src/routeTree.gen.ts"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    overrides: [
      {
        // Server code logs through the console, which Cloudflare collects as Workers Logs.
        files: ["src/data/**"],
        rules: { "no-console": "off" },
      },
      {
        // TanStack Start turns a thrown Response into the HTTP reply.
        files: ["src/**"],
        rules: { "typescript/only-throw-error": ["error", { allow: ["Response"] }] },
      },
    ],
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    passWithNoTests: true,
  },
  plugins: lazyPlugins(() => {
    if (process.env.VITEST) {
      return [];
    }

    return [
      devtools(),
      cloudflare({
        viteEnvironment: { name: "ssr" },
        // Types come from `pnpm run typegen`, so skip auto-generating them here.
        types: { generate: false },
      }),
      tailwindcss(),
      tanstackStart(),
      viteReact(),
    ];
  }),
});

export default config;
