import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The RAG package is TypeScript source inside the monorepo.
  transpilePackages: ["@chairside/rag", "@chairside/brand", "@chairside/media"],
  // Parsers that read files from node_modules at runtime stay external to the server bundle.
  serverExternalPackages: ["unpdf", "mammoth", "jszip", "sharp"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
