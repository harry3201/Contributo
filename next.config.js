/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  swcMinify: true,

  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: "http://localhost:8000/api/:path*", // proxy to FastAPI
      },
      {
        source: "/ws/:path*",
        destination: "http://localhost:8000/ws/:path*", // proxy WebSocket
      },
    ];
  },

  webpack: (config) => {
    // Prevent errors from server-side modules (like `fs`) leaking into client bundles
    config.resolve.fallback = { fs: false };
    return config;
  },
};

module.exports = nextConfig;




// /** @type {import('next').NextConfig} */
// const nextConfig = {
//   async rewrites() {
//     return [
//       {
//         source: '/api/:path*',
//         destination: 'http://localhost:8000/api/:path*',
//       },
//       {
//         source: '/ws/:path*',
//         destination: 'http://localhost:8000/ws/:path*',
//       },
//     ];
//   },
//   webpack: (config) => {
//     config.resolve.fallback = { fs: false };
//     return config;
//   },
// };

// module.exports = nextConfig;