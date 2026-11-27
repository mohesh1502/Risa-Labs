/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // node:sqlite is a Node built-in; keep server-only modules out of the client bundle.
  serverExternalPackages: ['exceljs'],
  eslint: { ignoreDuringBuilds: true },
};
export default nextConfig;
