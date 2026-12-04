// vite.config.ts
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "file:///home/kangpcode/wwwsite/maleocloud-main/node_modules/vite/dist/node/index.js";
import vue from "file:///home/kangpcode/wwwsite/maleocloud-main/node_modules/@vitejs/plugin-vue/dist/index.mjs";
var __vite_injected_original_import_meta_url = "file:///home/kangpcode/wwwsite/maleocloud-main/apps/panel/vite.config.ts";
var vite_config_default = defineConfig({
  base: "/app/",
  plugins: [vue()],
  // Pre-bundle the core singletons so HMR never produces duplicate instances.
  optimizeDeps: { include: ["vue", "vue-router", "pinia"] },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", __vite_injected_original_import_meta_url)),
      "@maleo/ui": fileURLToPath(new URL("../../packages/ui-liquid-glass/src", __vite_injected_original_import_meta_url))
    }
  },
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    // HMR is reached through the local gateway on :3000 (see apps/gateway).
    hmr: { clientPort: 3e3 },
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/preview": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/healthz": { target: "http://127.0.0.1:8787", changeOrigin: false }
    }
  },
  build: {
    outDir: "dist",
    sourcemap: false
  }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcudHMiXSwKICAic291cmNlc0NvbnRlbnQiOiBbImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvaG9tZS9rYW5ncGNvZGUvd3d3c2l0ZS9tYWxlb2Nsb3VkLW1haW4vYXBwcy9wYW5lbFwiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiL2hvbWUva2FuZ3Bjb2RlL3d3d3NpdGUvbWFsZW9jbG91ZC1tYWluL2FwcHMvcGFuZWwvdml0ZS5jb25maWcudHNcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfaW1wb3J0X21ldGFfdXJsID0gXCJmaWxlOi8vL2hvbWUva2FuZ3Bjb2RlL3d3d3NpdGUvbWFsZW9jbG91ZC1tYWluL2FwcHMvcGFuZWwvdml0ZS5jb25maWcudHNcIjtpbXBvcnQgeyBmaWxlVVJMVG9QYXRoLCBVUkwgfSBmcm9tICdub2RlOnVybCdcbmltcG9ydCB7IGRlZmluZUNvbmZpZyB9IGZyb20gJ3ZpdGUnXG5pbXBvcnQgdnVlIGZyb20gJ0B2aXRlanMvcGx1Z2luLXZ1ZSdcblxuZXhwb3J0IGRlZmF1bHQgZGVmaW5lQ29uZmlnKHtcbiAgYmFzZTogJy9hcHAvJyxcbiAgcGx1Z2luczogW3Z1ZSgpXSxcbiAgLy8gUHJlLWJ1bmRsZSB0aGUgY29yZSBzaW5nbGV0b25zIHNvIEhNUiBuZXZlciBwcm9kdWNlcyBkdXBsaWNhdGUgaW5zdGFuY2VzLlxuICBvcHRpbWl6ZURlcHM6IHsgaW5jbHVkZTogWyd2dWUnLCAndnVlLXJvdXRlcicsICdwaW5pYSddIH0sXG4gIHJlc29sdmU6IHtcbiAgICBhbGlhczoge1xuICAgICAgJ0AnOiBmaWxlVVJMVG9QYXRoKG5ldyBVUkwoJy4vc3JjJywgaW1wb3J0Lm1ldGEudXJsKSksXG4gICAgICAnQG1hbGVvL3VpJzogZmlsZVVSTFRvUGF0aChuZXcgVVJMKCcuLi8uLi9wYWNrYWdlcy91aS1saXF1aWQtZ2xhc3Mvc3JjJywgaW1wb3J0Lm1ldGEudXJsKSksXG4gICAgfSxcbiAgfSxcbiAgc2VydmVyOiB7XG4gICAgcG9ydDogNTE3MyxcbiAgICBzdHJpY3RQb3J0OiB0cnVlLFxuICAgIGFsbG93ZWRIb3N0czogdHJ1ZSxcbiAgICAvLyBITVIgaXMgcmVhY2hlZCB0aHJvdWdoIHRoZSBsb2NhbCBnYXRld2F5IG9uIDozMDAwIChzZWUgYXBwcy9nYXRld2F5KS5cbiAgICBobXI6IHsgY2xpZW50UG9ydDogMzAwMCB9LFxuICAgIHByb3h5OiB7XG4gICAgICAnL2FwaSc6IHsgdGFyZ2V0OiAnaHR0cDovLzEyNy4wLjAuMTo4Nzg3JywgY2hhbmdlT3JpZ2luOiBmYWxzZSB9LFxuICAgICAgJy9wcmV2aWV3JzogeyB0YXJnZXQ6ICdodHRwOi8vMTI3LjAuMC4xOjg3ODcnLCBjaGFuZ2VPcmlnaW46IGZhbHNlIH0sXG4gICAgICAnL2hlYWx0aHonOiB7IHRhcmdldDogJ2h0dHA6Ly8xMjcuMC4wLjE6ODc4NycsIGNoYW5nZU9yaWdpbjogZmFsc2UgfSxcbiAgICB9LFxuICB9LFxuICBidWlsZDoge1xuICAgIG91dERpcjogJ2Rpc3QnLFxuICAgIHNvdXJjZW1hcDogZmFsc2UsXG4gIH0sXG59KVxuIl0sCiAgIm1hcHBpbmdzIjogIjtBQUF3VSxTQUFTLGVBQWUsV0FBVztBQUMzVyxTQUFTLG9CQUFvQjtBQUM3QixPQUFPLFNBQVM7QUFGNEwsSUFBTSwyQ0FBMkM7QUFJN1AsSUFBTyxzQkFBUSxhQUFhO0FBQUEsRUFDMUIsTUFBTTtBQUFBLEVBQ04sU0FBUyxDQUFDLElBQUksQ0FBQztBQUFBO0FBQUEsRUFFZixjQUFjLEVBQUUsU0FBUyxDQUFDLE9BQU8sY0FBYyxPQUFPLEVBQUU7QUFBQSxFQUN4RCxTQUFTO0FBQUEsSUFDUCxPQUFPO0FBQUEsTUFDTCxLQUFLLGNBQWMsSUFBSSxJQUFJLFNBQVMsd0NBQWUsQ0FBQztBQUFBLE1BQ3BELGFBQWEsY0FBYyxJQUFJLElBQUksc0NBQXNDLHdDQUFlLENBQUM7QUFBQSxJQUMzRjtBQUFBLEVBQ0Y7QUFBQSxFQUNBLFFBQVE7QUFBQSxJQUNOLE1BQU07QUFBQSxJQUNOLFlBQVk7QUFBQSxJQUNaLGNBQWM7QUFBQTtBQUFBLElBRWQsS0FBSyxFQUFFLFlBQVksSUFBSztBQUFBLElBQ3hCLE9BQU87QUFBQSxNQUNMLFFBQVEsRUFBRSxRQUFRLHlCQUF5QixjQUFjLE1BQU07QUFBQSxNQUMvRCxZQUFZLEVBQUUsUUFBUSx5QkFBeUIsY0FBYyxNQUFNO0FBQUEsTUFDbkUsWUFBWSxFQUFFLFFBQVEseUJBQXlCLGNBQWMsTUFBTTtBQUFBLElBQ3JFO0FBQUEsRUFDRjtBQUFBLEVBQ0EsT0FBTztBQUFBLElBQ0wsUUFBUTtBQUFBLElBQ1IsV0FBVztBQUFBLEVBQ2I7QUFDRixDQUFDOyIsCiAgIm5hbWVzIjogW10KfQo=
