/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  experimental: {
    // Keep the Postgres driver out of the webpack bundle (used by the serverless worker route).
    serverComponentsExternalPackages: ["pg"],
  },
};
module.exports = nextConfig;
