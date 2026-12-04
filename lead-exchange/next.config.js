/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Must stay in sync with BASE_PATH in lib/basePath.ts -- see that file for why it's duplicated
  // rather than imported.
  basePath: '/leads-exchange',
  // Loads instrumentation.ts at server start, which makes every database request uncached
  // (lib/dbNoStore.ts). Stable in Next 15; an opt-in flag in Next 14.
  experimental: { instrumentationHook: true },
};

module.exports = nextConfig;
