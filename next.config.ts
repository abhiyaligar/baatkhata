import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Owner desk browser checks use 127.0.0.1; Next 16 blocks that origin in dev by default.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
