import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function resolveBackendPort(): number {
  const fromEnv = (process.env.PERSIM_PORT ?? '').trim();
  if (fromEnv) {
    const n = Number(fromEnv);
    if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
  }
  try {
    const rootEnvPath = resolve(import.meta.dirname, '../../.env');
    if (existsSync(rootEnvPath)) {
      const content = readFileSync(rootEnvPath, 'utf8');
      const match = content.match(/^\s*PERSIM_PORT\s*=\s*['"]?(\d+)['"]?\s*$/m);
      if (match) {
        const n = Number(match[1]);
        if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
      }
    }
  } catch {
    // fallback to default
  }
  return 4200;
}

// SURIA_API_TARGET lets e2e runs point the dev proxy at an isolated server.
const apiTarget = process.env.SURIA_API_TARGET ?? `http://127.0.0.1:${resolveBackendPort()}`;

export default defineConfig({
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      react: resolve(import.meta.dirname, '../../node_modules/react'),
      'react-dom': resolve(import.meta.dirname, '../../node_modules/react-dom'),
    },
  },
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
