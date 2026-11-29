/** @type {import('next').NextConfig} */
const config = {
  output: 'export',
  distDir: 'out-next',
  trailingSlash: false,
  poweredByHeader: false,
  images: { unoptimized: true },
};

export default config;
