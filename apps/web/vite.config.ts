import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// SURIA_API_TARGET lets e2e runs point the dev proxy at an isolated server.
const apiTarget = process.env.SURIA_API_TARGET ?? 'http://127.0.0.1:4200';

export default defineConfig({
  build: {
    manifest: true,
    rollupOptions: {
      output: {
        // v2.10.0: long-lived core vendor chunks; keep lazy-loaded deps (e.g. mermaid) code-split on demand.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('/uqr/')) return 'vendor';
          return undefined;
        },
      },
    },
  },
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.SURIA_WEB_PORT ?? 5173),
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/__prototype-assets': apiTarget,
      // Guest review links (/guest/<token>) are served by the API server.
      '/guest': apiTarget,
      '/project-assets': apiTarget,
      '/favicon.svg': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
});
