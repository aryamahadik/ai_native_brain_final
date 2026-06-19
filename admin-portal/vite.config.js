import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The admin portal is a standalone SPA. It calls the existing FastAPI backend (default :8000)
// directly with credentials (the session cookie); CORS for :5173 is allowlisted in server.py.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
  },
})
