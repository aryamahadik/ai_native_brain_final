import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Local development is deliberately same-origin: the browser talks to localhost:5173 and Vite
// proxies /api to the loopback FastAPI server. This makes `npm run dev` work without CORS/cookie
// surprises, while a deployment can set VITE_ADMIN_API to an explicit HTTPS API origin.
export default defineConfig({
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.VITE_ADMIN_API || 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
})
