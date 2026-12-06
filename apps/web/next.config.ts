import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The RAG package is TypeScript source inside the monorepo.
  transpilePackages: ["@chairside/rag", "@chairside/brand", "@chairside/media", "@chairside/content"],
  // Parsers that read files from node_modules at runtime stay external to the server bundle.
  serverExternalPackages: ["unpdf", "mammoth", "jszip", "sharp"],
  poweredByHeader: false,
  // Fonts for server-side SVG → PNG rendering travel with the content download route.
  outputFileTracingIncludes: {
    "/app/[practiceId]/content/[itemId]/download/[kind]": ["./fonts/**/*"],
    "/app/[practiceId]/content/[itemId]": ["./fonts/**/*"],
    "/api/inngest": ["./fonts/**/*"],
    "/app/[practiceId]": ["./fonts/**/*"],
    "/app/[practiceId]/setup": ["./fonts/**/*"],
    "/app/[practiceId]/designs": ["./fonts/**/*"],
  },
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
