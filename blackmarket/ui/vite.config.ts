import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

// Builds the admin UI into dist/client, which the worker serves as static
// files. See `assetsDirectory` in wrangler.config.ts.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "../dist/client",
    emptyOutDir: true,
  },
});
