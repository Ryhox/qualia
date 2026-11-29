import { defineConfig } from 'vite';

// Pure static build -> deployable to Vercel as-is (set the project root to /web).
export default defineConfig({
  base: './',
  server: { port: 5173, strictPort: false },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});
