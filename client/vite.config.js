import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

// Read only the API port from the repository-root .env, without loading the whole
// file into the build (which would leak NODE_ENV=development into the bundle).
function readApiProxyTarget() {
  if (process.env.NODE_TEST_CONTEXT) return null;
  if (process.env.VITE_API_PROXY_TARGET) return process.env.VITE_API_PROXY_TARGET;
  try {
    const envPath = path.join(rootDir, '.env');
    if (!fs.existsSync(envPath)) return null;
    for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!value) continue;
      if (key === 'VITE_API_PROXY_TARGET') return value;
      if (key === 'PORT') return `http://127.0.0.1:${value}`;
    }
  } catch { /* ignore */ }
  return null;
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: readApiProxyTarget() || 'http://127.0.0.1:5050',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
