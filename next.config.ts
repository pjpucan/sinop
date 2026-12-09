import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite ships WASM + data files that must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pdfjs-dist"],
  // Statement PDFs can be a few MB.
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
};

export default nextConfig;
