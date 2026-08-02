/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  // Served from the domain root. Change to '/subpath/' for a subdirectory deploy.
  base: '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // One instance on a known port. A second `npm run dev` now fails loudly ("port in use") instead of
    // silently spawning a duplicate on 5174 — the port the admin panel owns.
    strictPort: true,
    open: true,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
  },
  build: {
    // Hidden sourcemaps: emitted for error-tracker symbolication but not
    // referenced from the shipped JS, so they aren't exposed to visitors.
    sourcemap: 'hidden',
    // The manifest maps each page module to the CSS chunk vite split out for it. The prerenderer
    // reads it to put that <link> in the page's own <head> — without it the markup arrives styled
    // only by the 1.8 KB shared sheet and the page's real CSS turns up later with the JS, which is
    // the unstyled flash. Emitting it costs one small JSON file that is never served.
    manifest: true,
    rollupOptions: {
      output: {
        // Keep React (incl. react-dom + scheduler) and the router in their own
        // stable vendor chunk. They rarely change, so returning visitors don't
        // re-download ~140KB every time the app shell's hash changes. Matched by
        // path so react-dom's internals and scheduler land here too, not just
        // the bare package entries.
        manualChunks(id) {
          if (
            /node_modules[/\\](react|react-dom|scheduler|react-router|react-router-dom)[/\\]/.test(
              id,
            )
          ) {
            return 'react-vendor';
          }
        },
      },
    },
  },
});
