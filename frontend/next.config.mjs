import path from "node:path";
import { fileURLToPath } from "node:url";

const frontendRoot = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Electron opens the dev UI at 127.0.0.1 while Next's dev server defaults to localhost.
  // Next 16 blocks dev assets from other hostnames unless explicitly allowed.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  output: "standalone",
  outputFileTracingRoot: frontendRoot,
  turbopack: { root: frontendRoot },
  experimental: {
    // Next's rewrite proxy aborts upstream requests after 30s by default, which
    // surfaces as "socket hang up"/ECONNRESET while the backend is still warming
    // its YouTube Music caches. Give legitimately slow calls room to finish.
    proxyTimeout: 120_000,
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `http://127.0.0.1:${process.env.MOOSIK_PORT || "8000"}/api/:path*` }];
  },
};

export default nextConfig;
