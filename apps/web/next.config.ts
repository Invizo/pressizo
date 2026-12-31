import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  transpilePackages: ["@studio/api", "@studio/core", "@studio/ui", "@studio/networks", "@studio/github"],
  poweredByHeader: false,
  // Next.js sends the title after the page to every browser that is not on this list, and again after each refresh. A
  // busy server then shows a tab without a title, which a screen reader reads out as such. Our titles cost no time.
  htmlLimitedBots: /.*/,
  productionBrowserSourceMaps: false,
  // `pnpm typecheck` covers this. Only compose.yaml sets it, to keep a rebuild on a busy laptop short.
  typescript: { ignoreBuildErrors: process.env.SKIP_BUILD_TYPECHECK === "1" },
  // The build starts one worker per processor to prepare pages, each with the whole app in memory. Three static pages
  // do not need seven of them, and on a small server or a 4 GB Docker they end in swap.
  experimental: { cpus: 2 },
  // Roles moved into Team, and API & MCP became two pages. Old links and bookmarks keep working.
  redirects: async () => [
    { source: "/roles", destination: "/team/roles", permanent: true },
    { source: "/api-and-mcp", destination: "/developers/mcp", permanent: true },
    { source: "/api-and-mcp/website", destination: "/developers/api", permanent: true },
  ],
  // These answer programs only and do not pass proxy.ts, which says why.
  headers: async () =>
    ["/api/media", "/api/v1/media", "/api/backup/import/file"].map((source) => ({
      source,
      headers: [
        { key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
      ],
    })),
};

export default config;
