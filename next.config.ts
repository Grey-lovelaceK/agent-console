import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Apagado a propósito: todo se lee de Postgres en cada request (ejecuciones,
  // aprobaciones pendientes) y un panel de operación que cachea miente. Además
  // es incompatible con `export const runtime`.
  cacheComponents: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
