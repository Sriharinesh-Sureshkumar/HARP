import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // While developing, /api goes to the HARP API running on this computer.
  server: {
    fs: { allow: [".."] }, // the example maps are in ../examples
    port: 5173, strictPort: true, proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
