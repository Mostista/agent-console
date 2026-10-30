import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// CONSOLE_PORT / CONSOLE_WEB_PORT let a second instance (verification runs) coexist with the user's dev server.
const SERVER = `http://127.0.0.1:${process.env.CONSOLE_PORT ?? 4318}`;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.CONSOLE_WEB_PORT ?? 5173),
    strictPort: true,
    proxy: {
      '/api': { target: SERVER, changeOrigin: false },
      '/ws': { target: SERVER, ws: true, changeOrigin: false },
    },
  },
  test: { include: ['src/**/*.test.ts'] },
});
