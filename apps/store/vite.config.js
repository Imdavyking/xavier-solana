import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { fileURLToPath } from "node:url";

const netShim = fileURLToPath(new URL("./src/shims/net.js", import.meta.url));
export default defineConfig({
  plugins: [
    react(),
    nodePolyfills({
      include: [
        "events",
        "buffer",
        "process",
        "util",
        "stream",
        "crypto",
        "zlib",
      ],
      globals: { Buffer: true, process: true, global: true },
      overrides: { net: netShim },
    }),
  ],
  optimizeDeps: {
    esbuildOptions: { define: { global: "globalThis" } },
  },
});
