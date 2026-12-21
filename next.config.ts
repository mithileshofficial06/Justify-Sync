import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The built-in demo database loads its WebAssembly files from its own package folder
  serverExternalPackages: ["@electric-sql/pglite", "pglite-prisma-adapter"],
  outputFileTracingIncludes: {
    "/**": ["./node_modules/@electric-sql/pglite/dist/*.{js,cjs,wasm,data}", "./.demo/**"],
  },
};

export default nextConfig;
