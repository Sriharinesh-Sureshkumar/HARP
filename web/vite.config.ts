import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Without it the online website would look for the planning server at its own address, and only fail once it is opened.
if (process.env.VERCEL && !process.env.VITE_API_URL?.startsWith("https://"))
  throw new Error("Set VITE_API_URL to the planning server's https:// address, in the project's environment variables on Vercel.");

export default defineConfig({
  plugins: [react()],
  // While developing, /api goes to the HARP API running on this computer.
  server: {
    fs: { allow: [".."] }, // the example maps are in ../examples
    port: 5173, strictPort: true, proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
