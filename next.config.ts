import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // W14: the PNG rasterizer is a native module; keep it out of the bundle and ship its fonts with the chart route.
  serverExternalPackages: ["@resvg/resvg-js"],
  outputFileTracingIncludes: { "/api/v1/charts/render": ["./lib/chart-svg/fonts/**"] },
};

export default nextConfig;
