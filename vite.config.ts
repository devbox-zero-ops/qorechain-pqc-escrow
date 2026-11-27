import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/qorechain-pqc-escrow/",
  plugins: [react()],
  server: {
    port: 5174,
  },
});
