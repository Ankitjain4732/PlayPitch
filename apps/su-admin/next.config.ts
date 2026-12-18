import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['@node-rs/argon2', 'pg'],
  poweredByHeader: false,
  outputFileTracingRoot: new URL('.', import.meta.url).pathname,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
      ],
    }];
  },
};
export default config;
