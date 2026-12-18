import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['@node-rs/argon2', 'pg', 'sharp'],
  poweredByHeader: false,
  outputFileTracingRoot: new URL('.', import.meta.url).pathname,
  // The homepage is plain HTML in public/, so it loads fast and can be hosted anywhere.
  async rewrites() { return { beforeFiles: [{ source: '/', destination: '/index.html' }], afterFiles: [], fallback: [] }; },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
};
export default config;
