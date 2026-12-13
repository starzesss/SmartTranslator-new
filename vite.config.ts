import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// Use the repository path on GitHub Pages and the root path locally.
export default defineConfig(() => ({
  base: process.env.GITHUB_ACTIONS === "true"
    ? "/SmartTranslator-new/"
    : "/",
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
