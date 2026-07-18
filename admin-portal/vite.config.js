import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Local development is deliberately same-origin: the browser talks to localhost:5174 and Vite
// proxies /api to the loopback FastAPI server. This makes `npm run dev` work without CORS/cookie
// surprises, while a deployment can set VITE_ADMIN_API to an explicit HTTPS API origin.
// The admin panel lives on 5174 — 5173 is owned by the Vernais marketing site.
export default defineConfig(({ command }) => ({
  // Production build is served under /admin/ (vernais.com/admin) so assets resolve there.
  // Dev stays at / (localhost:5174) so `npm run dev` is unaffected.
  base: command === 'build' ? '/admin/' : '/',
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.VITE_ADMIN_API || 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
}))
