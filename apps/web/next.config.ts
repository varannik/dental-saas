import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

/**
 * Content security policies (spec section L; ADR 0009). The app talks only to itself and to
 * the API, and never runs eval in production; the development server needs eval for fast
 * refresh. The assistant frame is the one page allowed the eval Spline's player needs, and it
 * too may contact no other server.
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
  'frame-src': ["'self'"],
  'frame-ancestors': ["'none'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
});

const assistantFrame = policy({
  'default-src': ["'self'"],
  'script-src': ["'self'", "'unsafe-eval'", "'wasm-unsafe-eval'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'", 'data:', 'blob:'],
  'worker-src': ["'self'", 'blob:'],
  'frame-ancestors': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The container image copies only the files the server needs (infra/docker/node.Dockerfile).
  ...(process.env.NEXT_STANDALONE === 'true' && {
    output: 'standalone' as const,
    outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  }),
  // Lumina sits in the bottom-left corner; keep Next's development badge out of her way.
  devIndicators: { position: 'bottom-right' },
  async headers() {
    return [
      {
        source: '/((?!assistant/).*)',
        headers: [{ key: 'Content-Security-Policy', value: app }],
      },
      {
        source: '/assistant/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: assistantFrame },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ];
  },
};

export default nextConfig;
