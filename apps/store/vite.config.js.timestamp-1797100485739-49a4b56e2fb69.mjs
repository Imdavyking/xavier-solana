// vite.config.js
import { defineConfig } from "file:///C:/Users/MY%20PC/Downloads/xavier-solana/node_modules/vite/dist/node/index.js";
import react from "file:///C:/Users/MY%20PC/Downloads/xavier-solana/node_modules/@vitejs/plugin-react/dist/index.js";
import { nodePolyfills } from "file:///C:/Users/MY%20PC/Downloads/xavier-solana/node_modules/vite-plugin-node-polyfills/dist/index.js";
import { fileURLToPath } from "node:url";
var __vite_injected_original_import_meta_url = "file:///C:/Users/MY%20PC/Downloads/xavier-solana/apps/store/vite.config.js";
var netShim = fileURLToPath(new URL("./src/shims/net.js", __vite_injected_original_import_meta_url));
var vite_config_default = defineConfig({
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
        "zlib"
      ],
      globals: { Buffer: true, process: true, global: true },
      overrides: { net: netShim }
    })
  ],
  optimizeDeps: {
    esbuildOptions: { define: { global: "globalThis" } }
  }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcuanMiXSwKICAic291cmNlc0NvbnRlbnQiOiBbImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCJDOlxcXFxVc2Vyc1xcXFxNWSBQQ1xcXFxEb3dubG9hZHNcXFxceGF2aWVyLXNvbGFuYVxcXFxhcHBzXFxcXHN0b3JlXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCJDOlxcXFxVc2Vyc1xcXFxNWSBQQ1xcXFxEb3dubG9hZHNcXFxceGF2aWVyLXNvbGFuYVxcXFxhcHBzXFxcXHN0b3JlXFxcXHZpdGUuY29uZmlnLmpzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9DOi9Vc2Vycy9NWSUyMFBDL0Rvd25sb2Fkcy94YXZpZXItc29sYW5hL2FwcHMvc3RvcmUvdml0ZS5jb25maWcuanNcIjtpbXBvcnQgeyBkZWZpbmVDb25maWcgfSBmcm9tIFwidml0ZVwiO1xuaW1wb3J0IHJlYWN0IGZyb20gXCJAdml0ZWpzL3BsdWdpbi1yZWFjdFwiO1xuaW1wb3J0IHsgbm9kZVBvbHlmaWxscyB9IGZyb20gXCJ2aXRlLXBsdWdpbi1ub2RlLXBvbHlmaWxsc1wiO1xuaW1wb3J0IHsgZmlsZVVSTFRvUGF0aCB9IGZyb20gXCJub2RlOnVybFwiO1xuXG5jb25zdCBuZXRTaGltID0gZmlsZVVSTFRvUGF0aChuZXcgVVJMKFwiLi9zcmMvc2hpbXMvbmV0LmpzXCIsIGltcG9ydC5tZXRhLnVybCkpO1xuZXhwb3J0IGRlZmF1bHQgZGVmaW5lQ29uZmlnKHtcbiAgcGx1Z2luczogW1xuICAgIHJlYWN0KCksXG4gICAgbm9kZVBvbHlmaWxscyh7XG4gICAgICBpbmNsdWRlOiBbXG4gICAgICAgIFwiZXZlbnRzXCIsXG4gICAgICAgIFwiYnVmZmVyXCIsXG4gICAgICAgIFwicHJvY2Vzc1wiLFxuICAgICAgICBcInV0aWxcIixcbiAgICAgICAgXCJzdHJlYW1cIixcbiAgICAgICAgXCJjcnlwdG9cIixcbiAgICAgICAgXCJ6bGliXCIsXG4gICAgICBdLFxuICAgICAgZ2xvYmFsczogeyBCdWZmZXI6IHRydWUsIHByb2Nlc3M6IHRydWUsIGdsb2JhbDogdHJ1ZSB9LFxuICAgICAgb3ZlcnJpZGVzOiB7IG5ldDogbmV0U2hpbSB9LFxuICAgIH0pLFxuICBdLFxuICBvcHRpbWl6ZURlcHM6IHtcbiAgICBlc2J1aWxkT3B0aW9uczogeyBkZWZpbmU6IHsgZ2xvYmFsOiBcImdsb2JhbFRoaXNcIiB9IH0sXG4gIH0sXG59KTtcbiJdLAogICJtYXBwaW5ncyI6ICI7QUFBcVYsU0FBUyxvQkFBb0I7QUFDbFgsT0FBTyxXQUFXO0FBQ2xCLFNBQVMscUJBQXFCO0FBQzlCLFNBQVMscUJBQXFCO0FBSHlMLElBQU0sMkNBQTJDO0FBS3hRLElBQU0sVUFBVSxjQUFjLElBQUksSUFBSSxzQkFBc0Isd0NBQWUsQ0FBQztBQUM1RSxJQUFPLHNCQUFRLGFBQWE7QUFBQSxFQUMxQixTQUFTO0FBQUEsSUFDUCxNQUFNO0FBQUEsSUFDTixjQUFjO0FBQUEsTUFDWixTQUFTO0FBQUEsUUFDUDtBQUFBLFFBQ0E7QUFBQSxRQUNBO0FBQUEsUUFDQTtBQUFBLFFBQ0E7QUFBQSxRQUNBO0FBQUEsUUFDQTtBQUFBLE1BQ0Y7QUFBQSxNQUNBLFNBQVMsRUFBRSxRQUFRLE1BQU0sU0FBUyxNQUFNLFFBQVEsS0FBSztBQUFBLE1BQ3JELFdBQVcsRUFBRSxLQUFLLFFBQVE7QUFBQSxJQUM1QixDQUFDO0FBQUEsRUFDSDtBQUFBLEVBQ0EsY0FBYztBQUFBLElBQ1osZ0JBQWdCLEVBQUUsUUFBUSxFQUFFLFFBQVEsYUFBYSxFQUFFO0FBQUEsRUFDckQ7QUFDRixDQUFDOyIsCiAgIm5hbWVzIjogW10KfQo=
