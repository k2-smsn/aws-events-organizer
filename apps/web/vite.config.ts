import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// The dev server sends every /api call on to the API Gateway address in VITE_API_URL (apps/web/.env.local or the
// environment), without the /api prefix, the same way CloudFront does on the live site. The browser only ever talks to
// localhost:5173, so the API needs no CORS setting. changeOrigin gives API Gateway its own host name. The port is fixed
// (strictPort) so Playwright and the README can rely on it.
export default defineConfig(({ mode }) => {
  const apiTarget = loadEnv(mode, process.cwd(), "VITE_").VITE_API_URL?.trim();
  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      strictPort: true,
      ...(apiTarget && {
        proxy: { "/api": { target: apiTarget, changeOrigin: true, rewrite: (path: string) => path.replace(/^\/api/, "") } },
      }),
    },
  };
});
