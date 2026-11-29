import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...cloudflare.ignorePatterns,
    ".cloudflare/**",
    ".wrangler/**",
    "coverage/**",
  ],
  overrides: [
    {
      // The Worker logs through the console, which Cloudflare collects as Workers Logs,
      // and the scripts print their results to the terminal.
      files: ["src/**", "scripts/**"],
      rules: { "no-console": "off" },
    },
    {
      // Tests build stand-ins for bindings, stores and SQL cursors, which need type
      // assertions, and keep small helpers next to the tests that use them. This
      // extends the rules the preset already relaxes for *.test.ts files to all of
      // tests/, including shared helpers.
      files: ["tests/**"],
      rules: {
        "quality/no-chained-type-assertions": "off",
        "quality/no-conditional-empty-object-spread": "off",
        "quality/no-known-value-widening": "off",
        "quality/no-object-parameters": "off",
        "quality/no-unknown-returns": "off",
        "quality/no-unsafe-dictionary-type": "off",
        "typescript/no-explicit-any": "off",
        "typescript/no-non-null-assertion": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "unicorn/consistent-function-scoping": "off",
      },
    },
    {
      // Wraps the Workers AI binding in a Proxy that forwards calls it doesn't change,
      // so it works with untyped arguments and values by nature.
      files: ["src/ai.ts"],
      rules: {
        "@nkzw/no-instanceof": "off",
        "quality/no-reflect-apply": "off",
        "quality/no-reflect-get": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/unbound-method": "off",
      },
    },
  ],
  options: { typeAware: true },
});
