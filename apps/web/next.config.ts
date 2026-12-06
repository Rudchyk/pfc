import type { NextConfig } from 'next';
import { resolve } from 'node:path';
import process from 'node:process';

const nextConfig: NextConfig = {
  output: 'standalone',
  // Resolve metadata before streaming HTML for public pages and non-JS crawlers alike.
  htmlLimitedBots: /.*/,
  async redirects() {
    return [{ source: '/about-pfc', destination: '/about', permanent: true }];
  },
  async headers() {
    return [
      ...['/', '/demo/:path*', '/api/:path*', '/pwa/offline.html'].map((source) => ({
        source,
        headers: [{ key: 'X-Robots-Tag', value: 'noindex' }],
      })),
      {
        source: '/sw.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
      },
    ];
  },
  transpilePackages: ['@pfc/db'],
  serverExternalPackages: ['sequelize', 'pg', 'pg-hstore'],
  // The workspace scripts execute from the application directory.
  outputFileTracingRoot: resolve(process.cwd(), '../..'),
};

export default nextConfig;
