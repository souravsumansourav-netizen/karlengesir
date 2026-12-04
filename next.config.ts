import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
};

export default nextConfig;

// Set SKIP_CF_DEV=1 to run `next dev` without the local Cloudflare runtime
// (workerd needs macOS 13.5+).
if (process.env.NODE_ENV === "development" && !process.env.SKIP_CF_DEV) {
  import("@opennextjs/cloudflare").then((m) => m.initOpenNextCloudflareForDev());
}

