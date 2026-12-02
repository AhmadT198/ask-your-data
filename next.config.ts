import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // gzip in the Node server holds back streamed answers; Vercel compresses at the edge anyway.
  compress: false,
  // Parsers and the database driver load native/WASM code; keep them out of the bundle.
  serverExternalPackages: ["pg", "libpg-query", "pgsql-parser"],
  // Recorded answers are read from disk at runtime.
  outputFileTracingIncludes: { "/**": ["./evals/recordings/**"] },
};
export default nextConfig;
