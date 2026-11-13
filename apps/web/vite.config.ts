import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The dev port is FIXED (strictPort): the API's CORS setting allows exactly http://localhost:5173,
// so if Vite silently moved to 5174 every API call would be blocked by the browser.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true },
});
