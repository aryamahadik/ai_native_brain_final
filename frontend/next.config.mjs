/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Root tracing at this app dir (a stray lockfile in $HOME otherwise misleads Next)
  outputFileTracingRoot: import.meta.dirname,
};

export default nextConfig;
