import { defineConfig } from "vitest/config";

// The backend serves the bundle from the Python package. All URLs are relative
// so the app also works behind a path prefix such as Home Assistant ingress.
export default defineConfig({
  base: "./",
  build: {
    outDir: "../src/ha_workbench/static",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 3000,
  },
  server: {
    proxy: {
      "/api": { target: "http://127.0.0.1:3218", ws: true },
    },
  },
  test: { environment: "node" },
});
