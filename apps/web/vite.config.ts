import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In dev the site runs on :5173 and proxies the dashboard API so the session cookie stays same-origin.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://localhost:8787" } },
});
