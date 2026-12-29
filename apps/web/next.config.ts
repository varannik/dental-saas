import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

/**
 * The content security policy (spec section L). The app talks only to itself and to
 * the API, and never runs eval in production; the development server needs eval for fast
 * refresh.
 */

const api = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const apiSocket = api.replace(/^http/, 'ws');
const development = process.env.NODE_ENV !== 'production';

const policy = (directives: Record<string, string[]>) =>
  Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');

const app = policy({
  'default-src': ["'self'"],
  'script-src': ["'self'", "'unsafe-inline'", ...(development ? ["'unsafe-eval'"] : [])],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'", api, apiSocket],
  'media-src': ["'self'", 'blob:'],
  'worker-src': ["'self'", 'blob:'],
  'frame-src': ["'none'"],
  'frame-ancestors': ["'none'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The container image copies only the files the server needs (infra/docker/node.Dockerfile).
  ...(process.env.NEXT_STANDALONE === 'true' && {
    output: 'standalone' as const,
    outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  }),
  // The menu and the voice bar fill the corners.
  devIndicators: false,
  async headers() {
    return [{ source: '/:path*', headers: [{ key: 'Content-Security-Policy', value: app }] }];
  },
};

export default nextConfig;
