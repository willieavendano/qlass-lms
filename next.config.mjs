// Set NEXT_PUBLIC_DESIGN_EXPLORATION=1 before building or running `next dev` to
// compare visual directions. See docs/design-explorations.md.
const exploring = process.env.NEXT_PUBLIC_DESIGN_EXPLORATION === "1";

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**" },
    ],
  },
  // Always inline the flag, even when unset, so the bundler can drop the
  // exploration code from normal builds.
  env: { NEXT_PUBLIC_DESIGN_EXPLORATION: exploring ? "1" : "" },
};

if (exploring) {
  const has = [{ type: "query", key: "theme" }];
  nextConfig.redirects = async () => [
    { source: "/", has, destination: "/api/design/theme?next=/", permanent: false },
    {
      source: "/:path((?!api/|_next/).+)",
      has,
      destination: "/api/design/theme?next=/:path",
      permanent: false,
    },
  ];
}

export default nextConfig;
