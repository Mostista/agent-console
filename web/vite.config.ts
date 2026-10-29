import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const SERVER = 'http://127.0.0.1:4318';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: SERVER, changeOrigin: false },
      '/ws': { target: SERVER, ws: true, changeOrigin: false },
    },
  },
  test: { include: ['src/**/*.test.ts'] },
});
