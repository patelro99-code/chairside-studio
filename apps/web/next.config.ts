import type { NextConfig } from "next";
import { assertPreviewIsNotLive } from "./preview-guard";

assertPreviewIsNotLive(process.env);

const nextConfig: NextConfig = {
  // The RAG package is TypeScript source inside the monorepo.
  transpilePackages: ["@chairside/rag", "@chairside/brand", "@chairside/media", "@chairside/content"],
  // Parsers that read files from node_modules at runtime stay external to the server bundle.
  serverExternalPackages: ["unpdf", "mammoth", "jszip", "sharp"],
  poweredByHeader: false,
  // Designs edited in Adobe Express come back as images through a server action.
  experimental: { serverActions: { bodySizeLimit: "25mb" } },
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
      // Arc shows a leaflet or newsletter inside its own page. Only Arc may: other sites still can't frame it.
      { source: "/app/:practiceId/content/:itemId/download/:kind", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
    ];
  },
};

export default nextConfig;
